import json
import secrets
from datetime import timedelta
from uuid import UUID, uuid4

import asyncpg
from fastapi import APIRouter, Request, Response

from .core import (
    ContractRoute, Problem, actor, check_interval, forbidden, invalid, keyed, missing, now,
    acquire_table_lock, page, publish, release_lock, representation, reservation_topics, scope,
    token_hash, unauthorized, verify_identity,
)
from .models import PHONE, Booking, Mood, ReservationStatus, ReservationUpdate, SessionProof, Timestamp

router = APIRouter(prefix="/v1", route_class=ContractRoute)
RESERVATIONS = """
SELECT r.id, t.branch_id, r.table_id, r.customer_phone, r.party_size,
       lower(r.slot) AS start_at, upper(r.slot) AS end_at,
       CASE WHEN r.status='pending' AND r.expires_at <= clock_timestamp()
            THEN 'expired' ELSE r.status::text END AS status,
       r.deposit_piastres, r.expires_at, r.created_at
FROM reservations r JOIN tables t ON t.id=r.table_id
"""
ACTIVE = "r.status IN ('pending','confirmed','seated')"


def reservation_json(row):
    result = representation(row, "start_at", "end_at")
    result["slot"] = {"startAt": row["start_at"], "endAt": row["end_at"]}
    return result


async def reservation(db, reservation_id, lock=False):
    if lock:
        await db.fetchval("SELECT id FROM reservations WHERE id=$1 FOR UPDATE", reservation_id)
    row = await db.fetchrow(RESERVATIONS + " WHERE r.id=$1", reservation_id)
    if row is None:
        missing()
    return row


def reservation_access(principal, row):
    if principal["phone"]:
        if principal["phone"] != row["customer_phone"]:
            missing()
    else:
        if principal["branch_id"] != row["branch_id"]:
            missing()
        if principal["role"] not in {"manager", "reception"}:
            forbidden()


def require_reception(principal):
    if principal["role"] not in {"manager", "reception"}:
        forbidden()


async def exists(db, kind, resource_id):
    if not await db.fetchval(f"SELECT EXISTS(SELECT 1 FROM {kind} WHERE id=$1)", resource_id):
        missing()


def hold_key(row):
    return f"dinehub:hold:{row['table_id']}:{row['start_at'].isoformat()}:{row['end_at'].isoformat()}"


async def clear_hold(redis, row):
    await release_lock(redis, hold_key(row), row["id"])


async def expire(db, *, phone=None, table=None, slot=None):
    rows = await db.fetch(
        """
        WITH due AS (
            SELECT id FROM reservations
            WHERE status='pending' AND expires_at <= clock_timestamp()
              AND ($1::text IS NULL OR customer_phone=$1
                   OR (table_id=$2 AND slot && $3::tstzrange))
            ORDER BY id LIMIT 100 FOR UPDATE SKIP LOCKED
        )
        UPDATE reservations r SET status='expired' FROM due WHERE r.id=due.id RETURNING r.id
        """, phone, table, slot,
    )
    return await retire_expired(db, [record["id"] for record in rows])


async def retire_expired(db, ids):
    if not ids:
        return []
    from .payments import cancel_payments

    for reservation_id in ids:
        await cancel_payments(db, reservation_id)
    return await db.fetch(RESERVATIONS + " WHERE r.id=ANY($1::uuid[])", ids)


async def changed_reservations(redis, rows):
    topics = []
    for row in rows:
        if row["status"] != "pending":
            await clear_hold(redis, row)
        topics.extend(reservation_topics(row))
    await publish(redis, topics)


@router.post("/sessions", status_code=201)
async def create_session(body: SessionProof, request: Request):
    claims = await verify_identity(request.app, body.identityToken)
    phone = staff_id = None
    async with request.app.state.db.acquire() as db:
        if body.branchId is None:
            phone = claims.get("phone_number")
            if claims.get("kind") != "customer" or claims.get("phone_number_verified") is not True:
                unauthorized()
            if not isinstance(phone, str) or not PHONE.fullmatch(phone):
                unauthorized()
            principal = {"type": "customer", "phone": phone}
        else:
            if claims.get("kind") != "staff":
                unauthorized()
            member = await db.fetchrow(
                "SELECT id, role FROM staff WHERE branch_id=$1 AND identity_subject=$2 AND enabled",
                body.branchId, claims["sub"],
            )
            if member is None:
                forbidden()
            staff_id = member["id"]
            principal = {"type": "staff", "staffId": staff_id, "branchId": body.branchId, "role": member["role"]}
        token = secrets.token_urlsafe(32)
        expires = await db.fetchval(
            """
            INSERT INTO sessions(token_hash,customer_phone,staff_id,expires_at)
            VALUES($1,$2,$3,clock_timestamp()+interval '8 hours') RETURNING expires_at
            """, token_hash(token), phone, staff_id,
        )
    return {"sessionToken": token, "expiresAt": expires, "principal": principal}


@router.delete("/sessions/current", status_code=204)
async def logout(request: Request):
    async with request.app.state.db.acquire() as db:
        principal = await actor(request, db)
        await db.execute("UPDATE sessions SET revoked_at=clock_timestamp() WHERE id=$1", principal["id"])


@router.get("/restaurants")
async def restaurants(request: Request):
    return await page(request.app.state.db, request, "SELECT id,name FROM restaurants")


@router.get("/restaurants/{restaurantId}/branches")
async def branches(restaurantId: UUID, request: Request):
    db = request.app.state.db
    await exists(db, "restaurants", restaurantId)
    return await page(db, request, "SELECT * FROM branches WHERE restaurant_id=$1", (restaurantId,))


@router.get("/branches/{branchId}/menu")
async def menu(branchId: UUID, request: Request):
    db = request.app.state.db
    await exists(db, "branches", branchId)
    return await page(db, request, "SELECT * FROM menu_items WHERE branch_id=$1 AND available", (branchId,))


@router.get("/branches/{branchId}/availability")
async def availability(branchId: UUID, request: Request, startAt: Timestamp, endAt: Timestamp, partySize: int, mood: Mood | None = None):
    check_interval(startAt, endAt)
    if not 1 <= partySize <= 32767:
        invalid("Party size must be from 1 to 32767.")
    db = request.app.state.db
    await exists(db, "branches", branchId)
    return await page(
        db, request,
        f"""
        SELECT t.* FROM tables t WHERE t.branch_id=$1 AND t.capacity >= $2
        AND ($3::text IS NULL OR t.mood::text=$3)
        AND NOT EXISTS (
            SELECT 1 FROM reservations r WHERE r.table_id=t.id AND {ACTIVE}
            AND (r.status <> 'pending' OR r.expires_at > clock_timestamp())
            AND r.slot && tstzrange($4,$5,'[)')
        )
        """, (branchId, partySize, mood, startAt, endAt),
    )


@router.post("/reservations", status_code=201)
async def book(body: Booking, request: Request, response: Response):
    redis = request.app.state.redis
    async with request.app.state.db.acquire() as db:
        held = None
        gate = f"dinehub:table-lock:{body.tableId}"
        owner = uuid4()
        gated = False
        try:
            async with db.transaction():
                principal = await actor(request, db)
                if not principal["phone"]:
                    forbidden()
                key, digest, existing = await keyed(db, request, principal, "reservations", body.model_dump())
                if existing:
                    response.status_code = 200
                    return reservation_json(await reservation(db, existing))
                start, end = body.slot.startAt, body.slot.endAt
                check_interval(start, end)
                slot = asyncpg.Range(start, end)
                await acquire_table_lock(redis, gate, owner)
                gated = True
                table = await db.fetchrow(
                    """SELECT t.capacity, b.deposit_piastres FROM tables t
                       JOIN branches b ON b.id=t.branch_id WHERE t.id=$1 FOR UPDATE OF t""",
                    body.tableId,
                )
                if table is None:
                    missing()
                if body.partySize > table["capacity"]:
                    invalid("Party size exceeds the table capacity.")
                await db.execute("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", principal["phone"])
                expired = await expire(db, phone=principal["phone"], table=body.tableId, slot=slot)
                reservation_id = uuid4()
                await db.execute(
                    """INSERT INTO reservations(id,table_id,customer_phone,party_size,slot,
                           idempotency_key,request_hash,deposit_piastres)
                       VALUES($1,$2,$3,$4,$5,$6,$7,$8)""",
                    reservation_id, body.tableId, principal["phone"], body.partySize, slot,
                    key, digest, table["deposit_piastres"],
                )
                if table["deposit_piastres"] == 0:
                    await db.execute("UPDATE reservations SET status='confirmed' WHERE id=$1", reservation_id)
                row = await reservation(db, reservation_id)
                if row["status"] == "pending":
                    # PostgreSQL enforces intersecting intervals while this Redis lock has its own TTL.
                    if not await redis.set(hold_key(row), str(reservation_id), nx=True, ex=600):
                        # A terminal predecessor may still have an advisory key after a crash.
                        await redis.set(hold_key(row), str(reservation_id), ex=600)
                    held = row
        except asyncpg.IntegrityConstraintViolationError as exc:
            if held:
                await clear_hold(redis, held)
            if exc.constraint_name in {"reservations_no_overlap", "reservations_unique_table_slot"}:
                raise Problem("SLOT_UNAVAILABLE", "The table is unavailable for this slot.") from exc
            if exc.constraint_name == "reservations_max_three_active":
                raise Problem("ACTIVE_RESERVATION_LIMIT", "You already have three active reservations.") from exc
            raise
        except BaseException:
            if held:
                await clear_hold(redis, held)
            raise
        finally:
            if gated:
                await release_lock(redis, gate, owner)
    await changed_reservations(redis, [*expired, row])
    return reservation_json(row)


@router.get("/reservations")
async def reservations(request: Request, status: ReservationStatus | None = None):
    async with request.app.state.db.acquire() as db:
        principal = await actor(request, db)
        if principal["phone"]:
            clause, owner = "customer_phone=$1", principal["phone"]
        else:
            require_reception(principal)
            clause, owner = "branch_id=$1", principal["branch_id"]
        return await page(
            db, request, f"SELECT * FROM ({RESERVATIONS}) AS r WHERE {clause} AND ($2::text IS NULL OR status=$2)",
            (owner, status), sort="created_at", descending=True, identity=scope(principal), render=reservation_json,
        )


@router.get("/reservations/{reservationId}")
async def get_reservation(reservationId: UUID, request: Request):
    async with request.app.state.db.acquire() as db:
        principal = await actor(request, db)
        row = await reservation(db, reservationId)
        reservation_access(principal, row)
        return reservation_json(row)


@router.patch("/reservations/{reservationId}")
async def update_reservation(reservationId: UUID, body: ReservationUpdate, request: Request):
    from .payments import cancel_payments, refund_credit, settlement

    unsettled = False
    async with request.app.state.db.acquire() as db, db.transaction():
        principal = await actor(request, db)
        row = await reservation(db, reservationId, lock=True)
        reservation_access(principal, row)
        target = body.status
        if target != "cancelled":
            require_reception(principal)
        if row["status"] == target:
            return reservation_json(row)
        if row["status"] == "expired":
            raise Problem("HOLD_EXPIRED", "The reservation hold has expired.")
        allowed = {"cancelled": {"pending", "confirmed"}, "seated": {"confirmed"}, "completed": {"seated"}}
        if row["status"] not in allowed[target]:
            raise Problem("INVALID_STATE", "The reservation cannot transition to that status.")
        if target == "cancelled":
            if await db.fetchval(
                "SELECT EXISTS(SELECT 1 FROM orders WHERE reservation_id=$1 AND status IN ('preparing','ready','served'))",
                reservationId,
            ):
                raise Problem("INVALID_STATE", "An order has already progressed to the kitchen.")
            await db.execute("UPDATE orders SET status='cancelled' WHERE reservation_id=$1 AND status='placed'", reservationId)
            await cancel_payments(db, reservationId)
        if target == "completed":
            outstanding, credit = await settlement(db, reservationId)
            if outstanding:
                raise Problem("BALANCE_DUE", "The balance remains unsettled.")
            if credit:
                await refund_credit(db, reservationId, credit)
                _, credit = await settlement(db, reservationId)
                unsettled = bool(credit)
        if not unsettled:
            await db.execute("UPDATE reservations SET status=$2 WHERE id=$1", reservationId, target)
        row = await reservation(db, reservationId)
    redis = request.app.state.redis
    await changed_reservations(redis, [row])
    await publish(redis, [f"branch.{row['branch_id']}.kitchen"])
    if unsettled:
        raise Problem("BALANCE_DUE", "The credit refund remains unsettled.")
    return reservation_json(row)
