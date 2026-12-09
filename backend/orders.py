from uuid import UUID

from fastapi import APIRouter, Request, Response

from .core import ContractRoute, Problem, actor, forbidden, invalid, keyed, kitchen_topic, missing, now, page, publish, representation, scope
from .models import MAX_MONEY, OrderInput, OrderUpdate
from .reservations import reservation, reservation_access

router = APIRouter(prefix="/v1", route_class=ContractRoute)
ORDER_SQL = "SELECT id,reservation_id,status,total_piastres,release_at,created_at FROM orders"


async def order_json(db, row):
    result = representation(row)
    lines = await db.fetch(
        """SELECT menu_item_id,item_name AS name,quantity,unit_price_piastres,line_total_piastres
           FROM order_items WHERE order_id=$1 ORDER BY menu_item_id""", row["id"],
    )
    result["items"] = [representation(line) for line in lines]
    return result


async def order(db, order_id):
    row = await db.fetchrow(ORDER_SQL + " WHERE id=$1", order_id)
    if row is None:
        missing()
    return row


def order_access(principal, booking, row):
    if principal["role"] == "kitchen":
        if principal["branch_id"] != booking["branch_id"] or row["release_at"] > now():
            missing()
    else:
        reservation_access(principal, booking)


@router.post("/reservations/{reservationId}/orders", status_code=201)
async def create_order(reservationId: UUID, body: OrderInput, request: Request, response: Response):
    lines = sorted(body.items, key=lambda item: item.menuItemId)
    quantities = {line.menuItemId: line.quantity for line in lines}
    if len(quantities) != len(lines):
        invalid("Menu item IDs must be distinct.")
    async with request.app.state.db.acquire() as db, db.transaction():
        principal = await actor(request, db)
        if not principal["phone"]:
            forbidden()
        key, digest, existing = await keyed(db, request, principal, "orders", [line.model_dump() for line in lines])
        if existing:
            response.status_code = 200
            return await order_json(db, await order(db, existing))
        booking = await reservation(db, reservationId, lock=True)
        reservation_access(principal, booking)
        if booking["status"] not in {"confirmed", "seated"} or await db.fetchval(
            """SELECT EXISTS(SELECT 1 FROM payments WHERE reservation_id=$1
               AND purpose='balance' AND status IN ('pending','paid'))""", reservationId,
        ):
            raise Problem("INVALID_STATE", "This reservation cannot accept orders.")
        items = await db.fetch(
            """SELECT id,name,price_piastres FROM menu_items
               WHERE id=ANY($1::uuid[]) AND branch_id=$2 AND available ORDER BY id FOR SHARE""",
            list(quantities), booking["branch_id"],
        )
        if len(items) != len(lines):
            raise Problem("MENU_ITEM_UNAVAILABLE", "One or more menu items are unavailable.")
        total = sum(item["price_piastres"] * quantities[item["id"]] for item in items)
        if total > MAX_MONEY:
            invalid("The quoted order exceeds the supported amount.")
        order_id = await db.fetchval(
            """INSERT INTO orders(reservation_id,idempotency_key,request_hash,total_piastres,release_at)
               VALUES($1,$2,$3,$4,GREATEST(statement_timestamp(),$5::timestamptz-interval '15 minutes')) RETURNING id""",
            reservationId, key, digest, total, booking["start_at"],
        )
        await db.executemany(
            """INSERT INTO order_items(order_id,menu_item_id,item_name,quantity,unit_price_piastres)
               VALUES($1,$2,$3,$4,$5)""",
            [(order_id, item["id"], item["name"], quantities[item["id"]], item["price_piastres"]) for item in items],
        )
        row = await order(db, order_id)
        payload = await order_json(db, row)
    topics = [f"reservation.{reservationId}"]
    if row["release_at"] <= now():
        topics.append(kitchen_topic(booking))
    await publish(request.app.state.redis, topics)
    return payload


@router.get("/reservations/{reservationId}/orders")
async def reservation_orders(reservationId: UUID, request: Request):
    async with request.app.state.db.acquire() as db:
        principal = await actor(request, db)
        reservation_access(principal, await reservation(db, reservationId))
        return await page(
            db, request, ORDER_SQL + " WHERE reservation_id=$1", (reservationId,),
            sort="created_at", descending=True, identity=scope(principal), render=lambda row: order_json(db, row),
        )


@router.get("/orders/{orderId}")
async def get_order(orderId: UUID, request: Request):
    async with request.app.state.db.acquire() as db:
        principal = await actor(request, db)
        row = await order(db, orderId)
        order_access(principal, await reservation(db, row["reservation_id"]), row)
        return await order_json(db, row)


@router.get("/branches/{branchId}/kitchen/orders")
async def kitchen(branchId: UUID, request: Request):
    async with request.app.state.db.acquire() as db:
        principal = await actor(request, db)
        if principal["branch_id"] and principal["branch_id"] != branchId:
            missing()
        if principal["role"] not in {"kitchen", "manager"}:
            forbidden()
        return await page(
            db, request, ORDER_SQL + """
            WHERE release_at <= clock_timestamp() AND status IN ('placed','preparing','ready')
            AND reservation_id IN (SELECT r.id FROM reservations r JOIN tables t ON t.id=r.table_id WHERE t.branch_id=$1)
            """, (branchId,), sort="release_at", identity=scope(principal), render=lambda row: order_json(db, row),
        )


@router.patch("/orders/{orderId}")
async def update_order(orderId: UUID, body: OrderUpdate, request: Request):
    async with request.app.state.db.acquire() as db, db.transaction():
        principal = await actor(request, db)
        row = await order(db, orderId)
        booking = await reservation(db, row["reservation_id"], lock=True)
        row = await order(db, orderId)
        order_access(principal, booking, row)
        target, role = body.status, principal["role"]
        previous = {"cancelled": "placed", "preparing": "placed", "ready": "preparing", "served": "ready"}
        permissions = {
            "cancelled": {None, "reception", "manager"},
            "preparing": {"kitchen", "manager"}, "ready": {"kitchen", "manager"},
            "served": {"reception", "manager"},
        }
        if role not in permissions[target]:
            forbidden()
        if row["status"] == target:
            return await order_json(db, row)
        if (
            row["status"] != previous[target]
            or (target in {"preparing", "ready"} and row["release_at"] > now())
            or (target == "served" and booking["status"] != "seated")
        ):
            raise Problem("INVALID_STATE", "The order cannot transition to that status.")
        await db.execute("UPDATE orders SET status=$2 WHERE id=$1", orderId, target)
        payload = await order_json(db, await order(db, orderId))
    await publish(request.app.state.redis, [f"reservation.{booking['id']}", kitchen_topic(booking)])
    return payload
