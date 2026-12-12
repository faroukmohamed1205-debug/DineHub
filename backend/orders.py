from datetime import timedelta
from uuid import UUID

from fastapi import APIRouter, Request, Response

from .catalogue import quote
from .core import ContractRoute, Problem, actor, forbidden, invalid, keyed, kitchen_topic, missing, now, page, publish, representation, scope
from .models import MAX_MONEY, OrderInput, OrderItemUpdate, OrderUpdate
from .reservations import reservation, reservation_access

router = APIRouter(prefix="/v1", route_class=ContractRoute)
ORDER_SQL = "SELECT id,reservation_id,status,total_piastres,release_at,created_at FROM orders"


async def order_json(db, row):
    result = representation(row)
    lines = await db.fetch(
        """SELECT line_id,menu_item_id,item_name AS name,item_name_ar AS name_ar,quantity,unit_price_piastres,
                  selected_options,additional_piastres,notes,line_total_piastres,
                  status,prep_minutes,prep_started_at
           FROM order_items WHERE order_id=$1 ORDER BY menu_item_id,line_id""", row["id"],
    )
    result["items"] = [representation(line, "prep_started_at") for line in lines]
    current = now()
    result["preparationEtaAt"] = None
    if row["status"] in {"placed", "preparing"}:
        estimates = [
            max(current, (line["prep_started_at"] or max(current, row["release_at"]))
                + timedelta(minutes=line["prep_minutes"]))
            for line in lines if line["status"] != "ready"
        ]
        result["preparationEtaAt"] = max(estimates, default=None)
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
    def variant(line):
        return (line.menuItemId, tuple(sorted((key, tuple(sorted(ids))) for key, ids in line.selections.items()
                                             if ids)), line.notes or "")

    lines = sorted(body.items, key=variant)
    if len({variant(line) for line in lines}) != len(lines):
        invalid("Combine identical variants into one quantity.")
    item_ids = {line.menuItemId for line in lines}
    # Excluding default fields preserves existing request hashes for legacy clients.
    payload = [line.model_dump(exclude_defaults=True) for line in lines]
    for data in payload:
        if "selections" in data:
            data["selections"] = {key: sorted(ids) for key, ids in data["selections"].items()}
    async with request.state.repo.scoped() as db, db.transaction():
        principal = await actor(request, db)
        if not principal["phone"]:
            forbidden()
        key, digest, existing = await keyed(db, request, principal, "orders", payload)
        if existing:
            response.status_code = 200
            return await order_json(db, await order(db, existing))
        booking = await reservation(db, reservationId, lock=True)
        reservation_access(principal, booking)
        if booking["status"] not in {"confirmed", "seated"} or booking["released_at"] is not None or await db.fetchval(
            """SELECT EXISTS(SELECT 1 FROM payments WHERE reservation_id=$1
               AND purpose='balance' AND status IN ('pending','paid'))""", reservationId,
        ):
            raise Problem("INVALID_STATE", "This reservation cannot accept orders.")
        items = await db.fetch(
            """SELECT id,name,name_ar,price_piastres,prep_minutes,choice_groups FROM menu_items
               WHERE id=ANY($1::uuid[]) AND branch_id=$2 AND available
               AND (sold_out_until IS NULL OR sold_out_until<=now()) ORDER BY id FOR SHARE""",
            list(item_ids), booking["branch_id"],
        )
        if len(items) != len(item_ids):
            raise Problem("MENU_ITEM_UNAVAILABLE", "One or more menu items are unavailable.")
        catalogue = {item["id"]: item for item in items}
        quotes = [quote(catalogue[line.menuItemId], line) for line in lines]
        total = sum(quantity * unit for _, _, quantity, unit, *_ in quotes)
        if total > MAX_MONEY:
            invalid("The quoted order exceeds the supported amount.")
        order_id = await db.fetchval(
            """INSERT INTO orders(reservation_id,idempotency_key,request_hash,total_piastres,release_at)
               VALUES($1,$2,$3,$4,GREATEST(statement_timestamp(),$5::timestamptz-interval '15 minutes')) RETURNING id""",
            reservationId, key, digest, total, booking["start_at"],
        )
        await db.executemany(
            """INSERT INTO order_items(order_id,menu_item_id,item_name,quantity,unit_price_piastres,
                                       prep_minutes,item_name_ar,selected_options,additional_piastres,notes)
               VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)""",
            [(order_id, *line) for line in quotes],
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
    async with request.state.repo.scoped() as db:
        principal = await actor(request, db)
        reservation_access(principal, await reservation(db, reservationId))
        return await page(
            db, request, ORDER_SQL + " WHERE reservation_id=$1", (reservationId,),
            sort="created_at", descending=True, identity=scope(principal), render=lambda row: order_json(db, row),
        )


@router.get("/orders/{orderId}")
async def get_order(orderId: UUID, request: Request):
    async with request.state.repo.scoped() as db:
        principal = await actor(request, db)
        row = await order(db, orderId)
        order_access(principal, await reservation(db, row["reservation_id"]), row)
        return await order_json(db, row)


@router.get("/branches/{branchId}/kitchen/orders")
async def kitchen(branchId: UUID, request: Request):
    async with request.state.repo.scoped() as db:
        principal = await actor(request, db)
        if principal["branch_id"] and principal["branch_id"] != branchId:
            missing()
        if principal["role"] not in {"kitchen", "manager"}:
            forbidden()
        return await page(
            db, request, ORDER_SQL + """
            WHERE release_at <= clock_timestamp() AND status IN ('placed','preparing','ready')
            AND reservation_id IN (
                SELECT r.id FROM reservations r
                JOIN tables t ON t.tenant_id = r.tenant_id AND t.id = r.table_id
                WHERE t.branch_id=$1)
            """, (branchId,), sort="release_at", identity=scope(principal), render=lambda row: order_json(db, row),
        )


@router.patch("/orders/{orderId}")
async def update_order(orderId: UUID, body: OrderUpdate, request: Request):
    async with request.state.repo.scoped() as db, db.transaction():
        principal = await actor(request, db)
        row = await order(db, orderId)
        booking = await reservation(db, row["reservation_id"], lock=True)
        row = await order(db, orderId)
        order_access(principal, booking, row)
        target, role = body.status, principal["role"]
        previous = {"cancelled": "placed", "preparing": "placed", "ready": "preparing", "served": "ready"}
        permissions = {
            "cancelled": {None, "customer", "reception", "manager"},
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
        if target == "preparing":
            await db.execute(
                """UPDATE order_items SET status='preparing',prep_started_at=statement_timestamp()
                   WHERE order_id=$1 AND status='placed'""", orderId,
            )
        if target == "ready":
            await db.execute("UPDATE order_items SET status='ready' WHERE order_id=$1 AND status<>'ready'", orderId)
        await db.execute("UPDATE orders SET status=$2 WHERE id=$1", orderId, target)
        payload = await order_json(db, await order(db, orderId))
    await publish(request.app.state.redis, [f"reservation.{booking['id']}", kitchen_topic(booking)])
    return payload


@router.patch("/orders/{orderId}/items/{itemId}")
async def update_order_item(orderId: UUID, itemId: UUID, body: OrderItemUpdate, request: Request):
    async with request.state.repo.scoped() as db, db.transaction():
        principal = await actor(request, db)
        if principal["role"] not in {"kitchen", "manager"}:
            forbidden()
        row = await order(db, orderId)
        booking = await reservation(db, row["reservation_id"], lock=True)
        row = await order(db, orderId)
        order_access(principal, booking, row)
        if row["release_at"] > now():
            missing()
        matches = await db.fetch(
            """SELECT line_id,status FROM order_items WHERE order_id=$1 AND (line_id=$2 OR menu_item_id=$2)
               ORDER BY (line_id=$2) DESC""", orderId, itemId,
        )
        if not matches:
            missing()
        if len(matches) > 1 and matches[0]["line_id"] != itemId:
            raise Problem("AMBIGUOUS_LINE", "Use lineId for an item with multiple variants.")
        line_id, current = matches[0]
        target = body.status
        if current == target:
            return await order_json(db, row)
        previous = {"preparing": "placed", "ready": "preparing"}
        if row["status"] not in {"placed", "preparing"} or current != previous[target]:
            raise Problem("INVALID_STATE", "The order item cannot transition to that status.")
        await db.execute(
            """UPDATE order_items SET status=$3,prep_started_at=COALESCE(prep_started_at,statement_timestamp())
               WHERE order_id=$1 AND line_id=$2""", orderId, line_id, target,
        )
        await db.execute(
            """UPDATE orders SET status=CASE WHEN EXISTS(
                   SELECT 1 FROM order_items WHERE order_id=$1 AND status<>'ready'
               ) THEN 'preparing'::order_status ELSE 'ready'::order_status END WHERE id=$1""", orderId,
        )
        payload = await order_json(db, await order(db, orderId))
    await publish(request.app.state.redis, [f"reservation.{booking['id']}", kitchen_topic(booking)])
    return payload
