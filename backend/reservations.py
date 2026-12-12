import json
import os
import secrets
from contextlib import AsyncExitStack
from datetime import timedelta
from uuid import UUID, uuid4

import asyncpg
from fastapi import APIRouter, Request, Response

from . import customers
from .core import (
    ContractRoute, Problem, actor, check_interval, forbidden, invalid, keyed, missing, now,
    acquire_table_lock, kitchen_topic, page, publish, release_lock, representation, reservation_topics, scope,
    token_hash, unauthorized, verify_identity,
)
from .models import (
    DEFAULT_SITTING_MINUTES, PHONE, Booking, ExtendSitting, Mood, ReservationStatus, ReservationUpdate, ServiceHours, SessionProof, TableMove,
    Timestamp, WalkIn, timestamp,
)
from .service_hours import check_service_hours, schedule

router = APIRouter(prefix="/v1", route_class=ContractRoute)
# Every reservation read is tenant-scoped by the row level policy; the joins use the
# composite (tenant_id, id) key so a row can never reach another tenant's parent.
#
# The status a client sees is the state machine, not the stored column: a `held` row
# past its 15-minute hold, or an `awaiting_transfer` row past its transfer window, is
# reported as `expired` before the background sweep catches up. `awaiting_review` has
# no deadline at all, so a receptionist's screen never sees a row turn expired while
# it is open.
RESERVATIONS = """
SELECT r.id, t.branch_id, r.table_id, r.customer_id,
       CASE WHEN current_setting('app.pii_key', true) IS NULL THEN NULL
            ELSE decrypt_pii(c.phone_enc) END AS customer_phone,
       CASE WHEN current_setting('app.pii_key', true) IS NULL THEN NULL
            ELSE decrypt_pii(c.name_enc) END AS customer_name,
       r.party_size,
       lower(r.slot) AS start_at, upper(r.slot) AS end_at,
       r.extended_until, r.released_at,
       GREATEST(0,
           COALESCE((SELECT sum(total_piastres) FROM orders WHERE tenant_id=r.tenant_id
                     AND reservation_id=r.id AND status='served'), 0)
           - COALESCE((SELECT sum(amount_piastres-refunded_piastres) FROM payments WHERE tenant_id=r.tenant_id
                       AND reservation_id=r.id AND status='paid'), 0)
       )::bigint AS balance_due_piastres,
       CASE WHEN (r.status='held' AND r.expires_at <= clock_timestamp())
                 OR (r.status='awaiting_transfer' AND r.transfer_expires_at <= clock_timestamp())
            THEN 'expired' ELSE r.status::text END AS status,
       r.deposit_piastres, r.expires_at, r.transfer_expires_at, r.created_at, r.no_show,
       d.id AS transfer_id, d.status::text AS transfer_status, d.method::text AS transfer_method,
       decrypt_pii(d.transfer_reference_enc) AS transfer_reference, d.rejection_reason,
       decrypt_pii(d.receipt_url_enc) AS receipt_image_url,
       (d.receipt_image_enc IS NOT NULL) AS transfer_has_receipt_image
FROM reservations r
JOIN tables t ON t.tenant_id = r.tenant_id AND t.id = r.table_id
LEFT JOIN customers c ON c.tenant_id = r.tenant_id AND c.id = r.customer_id
LEFT JOIN deposit_transfers d ON d.tenant_id = r.tenant_id AND d.reservation_id = r.id
"""
# Every state from `held` through `seated` still occupies the table. A transfer that
# is waiting for the guest or for a receptionist therefore keeps its table, which is
# what the spec means by "the table stays held for the slot".
ACTIVE = "r.released_at IS NULL AND r.status IN ('held','awaiting_transfer','awaiting_review','confirmed','seated')"
# A row only blocks a slot while it is genuinely live: a `held` row past its hold, or
# an `awaiting_transfer` row past its transfer window, is already free for reuse even
# if the sweeper has not written `expired` yet.
LIVE = ("(r.status NOT IN ('held','awaiting_transfer')"
        " OR r.expires_at > clock_timestamp()"
        " OR COALESCE(r.transfer_expires_at > clock_timestamp(), false))")


def sitting_minutes():
    """How long the house holds a table for, in minutes (15..480)."""
    try:
        value = int(os.environ.get("DEFAULT_SITTING_MINUTES", DEFAULT_SITTING_MINUTES))
    except (TypeError, ValueError):
        value = DEFAULT_SITTING_MINUTES
    return min(max(value, 15), 480)


def reservation_json(row):
    result = representation(
        row, "start_at", "end_at", "customer_name", "transfer_id", "transfer_status", "transfer_method",
        "transfer_reference", "rejection_reason", "receipt_image_url", "transfer_has_receipt_image",
    )
    result["slot"] = {"startAt": row["start_at"], "endAt": row["end_at"]}
    result["durationMinutes"] = int((row["end_at"] - row["start_at"]).total_seconds() // 60)
    if row["transfer_id"]:
        result["depositTransfer"] = {
            "id": row["transfer_id"],
            "status": row["transfer_status"],
            "method": row["transfer_method"],
            "reference": row["transfer_reference"],
            "rejectionReason": row["rejection_reason"],
            "receiptImageUrl": row["receipt_image_url"] or (
                f"/v1/transfers/{row['transfer_id']}/receipt" if row["transfer_has_receipt_image"] else None
            ),
        }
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
        customer_id = principal.get("customer_id")
        if (customer_id != row["customer_id"] if customer_id else principal["phone"] != row["customer_phone"]):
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


async def expire(db, *, customer=None, table=None, slot=None):
    """Release every reservation whose window has run out.

    Two windows exist and only two: the search-step hold (`held`, 15 minutes) and
    the transfer window (`awaiting_transfer`, 30 minutes by default). Nothing selects
    `awaiting_review`, so a claim a receptionist is looking at cannot be swept away
    underneath them — reception decides that row, by confirming or rejecting it.
    """
    rows = await db.fetch(
        """
        WITH due AS (
            SELECT id FROM reservations
            WHERE ((status='held' AND expires_at <= clock_timestamp())
                   OR (status='awaiting_transfer' AND transfer_expires_at <= clock_timestamp()))
              AND (($1::uuid IS NULL AND $2::uuid IS NULL) OR customer_id=$1
                   OR (table_id=$2 AND slot && $3::tstzrange))
            ORDER BY id LIMIT 100 FOR UPDATE SKIP LOCKED
        )
        UPDATE reservations r SET status='expired' FROM due WHERE r.id=due.id RETURNING r.id
        """, customer, table, slot,
    )
    return await retire_expired(db, [record["id"] for record in rows])


async def retire_expired(db, ids):
    if not ids:
        return []
    from .payments import cancel_payments

    for reservation_id in ids:
        # An expired reservation releases the table, so any claim still waiting for a
        # receptionist can never be confirmed afterwards.
        await db.execute(
            "UPDATE deposit_transfers SET status='expired', receipt_closed_at=clock_timestamp() WHERE reservation_id=$1 AND status='awaiting_review'",
            reservation_id,
        )
        await cancel_payments(db, reservation_id)
    return await db.fetch(RESERVATIONS + " WHERE r.id=ANY($1::uuid[])", ids)


async def changed_reservations(redis, rows):
    topics = []
    for row in rows:
        if row["status"] != "held":
            await clear_hold(redis, row)
        topics.extend(reservation_topics(row))
    await publish(redis, topics)


@router.post("/sessions", status_code=201)
async def create_session(body: SessionProof, request: Request):
    claims = await verify_identity(request.app, body.identityToken)
    return await issue_session(request, claims, body.branchId, identity_verified=True)


async def issue_session(request, claims, branch_id, *, identity_verified=False):
    customer_id = staff_id = None
    repo = request.state.repo
    async with repo.scoped() as db:
        if branch_id is None:
            phone = claims.get("phone_number")
            if claims.get("kind") != "customer" or claims.get("phone_number_verified") is not True:
                unauthorized()
            if not isinstance(phone, str) or not PHONE.fullmatch(phone):
                unauthorized()
            from .accounts import enabled, link_verified
            customer_id = await customers.ensure(db, phone)
            if identity_verified and enabled():
                await link_verified(db, customer_id, phone)
            principal = {"type": "customer", "phone": phone}
        else:
            if claims.get("kind") != "staff":
                unauthorized()
            member = await db.fetchrow(
                "SELECT id, role FROM staff WHERE branch_id=$1 AND identity_subject=$2 AND enabled",
                branch_id, claims["sub"],
            )
            if member is None:
                forbidden()
            staff_id = member["id"]
            principal = {"type": "staff", "staffId": staff_id, "branchId": branch_id, "role": member["role"]}
        token = secrets.token_urlsafe(32)
        expires = await db.fetchval(
            """
            INSERT INTO sessions(token_hash,customer_id,staff_id,expires_at)
            VALUES($1,$2,$3,clock_timestamp()+interval '8 hours') RETURNING expires_at
            """, token_hash(token), customer_id, staff_id,
        )
        if customer_id and identity_verified and enabled():
            await db.execute("UPDATE sessions SET phone_verified_at=now() WHERE token_hash=$1", token_hash(token))
    return {"sessionToken": token, "expiresAt": expires, "principal": principal}


@router.delete("/sessions/current", status_code=204)
async def logout(request: Request):
    async with request.state.repo.scoped() as db:
        principal = await actor(request, db)
        if principal.get("id"):
            await db.execute("UPDATE sessions SET revoked_at=clock_timestamp() WHERE id=$1", principal["id"])


@router.get("/restaurants")
async def restaurants(request: Request):
    async with request.state.repo.scoped() as db:
        return await page(db, request, "SELECT id,name FROM restaurants")


@router.get("/restaurants/{restaurantId}/branches")
async def branches(restaurantId: UUID, request: Request):
    async with request.state.repo.scoped() as db:
        await exists(db, "restaurants", restaurantId)
        return await page(db, request, "SELECT b.*, coalesce(b.booking_minutes,$2::int) AS sitting_minutes FROM branches b WHERE restaurant_id=$1",
                          (restaurantId, sitting_minutes()), render=lambda row: representation(row, "service_hours", "closures"))


@router.get("/branches/{branchId}/menu")
async def menu(branchId: UUID, request: Request):
    async with request.state.repo.scoped() as db:
        await exists(db, "branches", branchId)
        return await page(db, request, "SELECT * FROM menu_items WHERE branch_id=$1 AND available AND (sold_out_until IS NULL OR sold_out_until<=now())", (branchId,))


@router.get("/branches/{branchId}/availability")
async def availability(branchId: UUID, request: Request, startAt: Timestamp, endAt: Timestamp,
                       partySize: int, mood: Mood | None = None, nowOnly: bool = False):
    # Availability is a search window, so it still takes both ends. The booking form
    # no longer asks for a duration; the client asks "what is free from 20:00 for 90
    # minutes" using the same default the server uses.
    if nowOnly:
        if endAt <= startAt:
            invalid("Choose an end after the start.")
        duration = endAt - startAt
        startAt = now()
        endAt = startAt + duration
    else:
        check_interval(startAt, endAt)
    if not 1 <= partySize <= 32767:
        invalid("Party size must be from 1 to 32767.")
    async with request.state.repo.scoped() as db:
        await require_open(db,branchId,startAt)
        branch = await service_branch(db, branchId)
        check_service_hours(branch, startAt, endAt)
        await check_admission(db, branchId, startAt, endAt, partySize)
        return await page(
            db, request,
            f"""
            SELECT t.* FROM tables t WHERE t.branch_id=$1 AND t.capacity >= $2
            AND ($3::text IS NULL OR t.mood::text=$3)
            AND NOT EXISTS (
                SELECT 1 FROM reservations r WHERE r.table_id=t.id AND {ACTIVE}
                AND {LIVE}
                AND (r.service_slot && tstzrange($4,$5,'[)') OR ($6 AND r.status='seated'))
            )
            """, (branchId, partySize, mood, startAt, endAt, nowOnly),
        )


@router.post("/reservations", status_code=201)
async def book(body: Booking, request: Request, response: Response):
    redis = request.app.state.redis
    async with request.state.repo.scoped() as db:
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
                # The sitting duration is a house default, not a customer choice.
                start = body.slot.startAt
                await acquire_table_lock(redis, gate, owner)
                gated = True
                table = await db.fetchrow(
                    """SELECT t.capacity, t.mood, t.branch_id, b.booking_minutes, b.deposit_piastres, b.time_zone, b.service_hours FROM tables t
                       JOIN branches b ON b.tenant_id=t.tenant_id AND b.id=t.branch_id
                       WHERE t.id=$1 FOR UPDATE OF t,b""",
                    body.tableId,
                )
                if table is None:
                    missing()
                end = start + timedelta(minutes=table["booking_minutes"] or sitting_minutes())
                check_interval(start, end)
                slot = asyncpg.Range(start, end)
                check_service_hours(table, start, end)
                await check_admission(db,table["branch_id"],start,end,body.partySize)
                if body.partySize > table["capacity"]:
                    invalid("Party size exceeds the table capacity.")
                if body.mood is not None and table["mood"] != body.mood:
                    invalid("The table does not suit the chosen mood.")
                await require_open(db, await db.fetchval("SELECT branch_id FROM tables WHERE id=$1",body.tableId),start)
                customer_id = await customers.ensure(db, principal["phone"])
                if principal.get("customer_id") and customer_id != principal["customer_id"]:
                    # Erasure may have committed after middleware authentication.
                    unauthorized()
                await db.execute("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", str(customer_id))
                expired = await expire(db, customer=customer_id, table=body.tableId, slot=slot)
                reservation_id = uuid4()
                await db.execute(
                    """INSERT INTO reservations(id,table_id,customer_id,party_size,slot,
                           idempotency_key,request_hash,deposit_piastres)
                       VALUES($1,$2,$3,$4,$5,$6,$7,$8)""",
                    reservation_id, body.tableId, customer_id, body.partySize, slot,
                    key, digest, table["deposit_piastres"],
                )
                if table["deposit_piastres"] == 0:
                    await db.execute("UPDATE reservations SET status='confirmed' WHERE id=$1", reservation_id)
                row = await reservation(db, reservation_id)
                if row["status"] == "held":
                    # PostgreSQL enforces intersecting intervals while this Redis lock has its own TTL.
                    if not await redis.set(hold_key(row), str(reservation_id), nx=True, ex=600):
                        # A terminal predecessor may still have an advisory key after a crash.
                        await redis.set(hold_key(row), str(reservation_id), ex=600)
                    held = row
        except asyncpg.IntegrityConstraintViolationError as exc:
            if held:
                await clear_hold(redis, held)
            if exc.constraint_name in {"reservations_no_overlap", "reservations_unique_table_slot", "reservations_one_occupant"}:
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
    async with request.state.repo.scoped() as db:
        principal = await actor(request, db)
        if principal.get("customer_id"):
            clause, owner = "customer_id=$1", principal["customer_id"]
        elif principal["phone"]:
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
    async with request.state.repo.scoped() as db:
        principal = await actor(request, db)
        row = await reservation(db, reservationId)
        reservation_access(principal, row)
        return reservation_json(row)


async def cancel_booking(db, reservationId):
    from .payments import cancel_payments

    if await db.fetchval(
        "SELECT EXISTS(SELECT 1 FROM orders WHERE reservation_id=$1 AND status IN ('preparing','ready','served'))",
        reservationId,
    ):
        raise Problem("INVALID_STATE", "An order has already progressed to the kitchen.")
    await db.execute("UPDATE orders SET status='cancelled' WHERE reservation_id=$1 AND status='placed'", reservationId)
    await db.execute(
        "UPDATE deposit_transfers SET status='expired', receipt_closed_at=clock_timestamp() WHERE reservation_id=$1 AND status='awaiting_review'",
        reservationId,
    )
    await cancel_payments(db, reservationId)


@router.patch("/reservations/{reservationId}")
async def update_reservation(reservationId: UUID, body: ReservationUpdate, request: Request):
    from .payments import refund_credit, settlement

    unsettled = False
    async with request.state.repo.scoped() as db:
        async with db.transaction():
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
            allowed = {
                "cancelled": {"held", "awaiting_transfer", "awaiting_review", "confirmed"},
                "seated": {"confirmed"},
                "completed": {"seated"},
            }
            if row["status"] not in allowed[target]:
                raise Problem("INVALID_STATE", "The reservation cannot transition to that status.")
            if target == "cancelled":
                if principal["phone"]:
                    notice = await db.fetchval("SELECT cancellation_notice_minutes FROM branches WHERE id=$1",row["branch_id"])
                    if notice and row["start_at"] < now()+timedelta(minutes=notice):
                        raise Problem("INVALID_STATE","Cancellation window closed.")
                await cancel_booking(db, reservationId)
            if target == "completed":
                outstanding, credit = await settlement(db, reservationId)
                if outstanding:
                    raise Problem("BALANCE_DUE", "The balance remains unsettled.")
                if credit:
                    await refund_credit(db, reservationId, credit)
                    _, credit = await settlement(db, reservationId)
                    unsettled = bool(credit)
            if not unsettled:
                try:
                    await db.execute("UPDATE reservations SET status=$2 WHERE id=$1", reservationId, target)
                except asyncpg.UniqueViolationError as exc:
                    if exc.constraint_name != "reservations_one_occupant":
                        raise
                    raise Problem("TABLE_OCCUPIED", "Another party is still seated at this table.") from exc
            row = await reservation(db, reservationId)
    redis = request.app.state.redis
    await changed_reservations(redis, [row])
    await publish(redis, [f"branch.{row['branch_id']}.kitchen"])
    if unsettled:
        raise Problem("BALANCE_DUE", "The credit refund remains unsettled.")
    return reservation_json(row)


async def lock_staff_tables(db, redis, locks, principal, *ids):
    owner = uuid4()
    for table_id in sorted(ids):
        gate = f"dinehub:table-lock:{table_id}"
        await acquire_table_lock(redis, gate, owner)
        locks.push_async_callback(release_lock, redis, gate, owner)
    tables = await db.fetch(
        "SELECT id,capacity FROM tables WHERE id=ANY($1::uuid[]) AND branch_id=$2 ORDER BY id FOR UPDATE",
        ids, principal["branch_id"],
    )
    if len(tables) != len(ids):
        missing()
    return {table["id"]: table["capacity"] for table in tables}


async def require_seating_slot(db, table_id, party_size, capacity, slot):
    if party_size > capacity:
        invalid("Party size exceeds the table capacity.")
    # The exclusion constraint covers overlapping slots. Also check physical
    # occupancy and any booking covering now when the party is outside its slot.
    if await db.fetchval(
        f"""SELECT EXISTS(SELECT 1 FROM reservations r WHERE r.table_id=$1 AND {ACTIVE}
            AND {LIVE}
            AND (r.status='seated' OR (NOT (r.service_slot && $2::tstzrange)
                 AND r.service_slot @> statement_timestamp())))""", table_id, slot,
    ):
        raise Problem("SLOT_UNAVAILABLE", "The table is occupied or currently reserved.")
    return await expire(db, table=table_id, slot=slot)


@router.post("/reservations/walk-in", status_code=201)
async def walk_in(body: WalkIn, request: Request, response: Response):
    redis = request.app.state.redis
    try:
        async with request.state.repo.scoped() as db, AsyncExitStack() as locks:
            async with db.transaction():
                principal = await actor(request, db)
                require_reception(principal)
                key, digest, existing = await keyed(db, request, principal, "reservations", body.model_dump())
                if existing:
                    response.status_code = 200
                    return reservation_json(await reservation(db, existing))
                capacities = await lock_staff_tables(db, redis, locks, principal, body.tableId)
                start = now()
                end = start + timedelta(minutes=body.durationMinutes)
                branch = await service_branch(db, principal["branch_id"], lock=True)
                check_service_hours(branch, start, end)
                await check_admission(db,principal["branch_id"],start,end,body.partySize)
                slot = asyncpg.Range(start, end)
                await require_open(db,principal["branch_id"],start)
                expired = await require_seating_slot(db, body.tableId, body.partySize, capacities[body.tableId], slot)
                reservation_id = await db.fetchval(
                    """INSERT INTO reservations(table_id,party_size,slot,status,idempotency_key,request_hash,deposit_piastres)
                       VALUES($1,$2,$3,'seated',$4,$5,0) RETURNING id""",
                    body.tableId, body.partySize, slot, key, digest,
                )
                row = await reservation(db, reservation_id)
    except (asyncpg.ExclusionViolationError, asyncpg.UniqueViolationError) as exc:
        if exc.constraint_name not in {"reservations_no_overlap", "reservations_unique_table_slot", "reservations_one_occupant"}:
            raise
        raise Problem("SLOT_UNAVAILABLE", "The table is unavailable for this slot.") from exc
    await changed_reservations(redis, [*expired, row])
    return reservation_json(row)


@router.post("/reservations/{reservationId}/no-show")
async def no_show(reservationId: UUID, request: Request):
    from .payments import cancel_payments

    async with request.state.repo.scoped() as db:
        async with db.transaction():
            principal = await actor(request, db)
            require_reception(principal)
            key, digest, existing = await keyed(db, request, principal, "reservation_staff_actions", None)
            row = await reservation(db, existing or reservationId, lock=not existing)
            reservation_access(principal, row)
            if existing:
                return reservation_json(row)
            if not row["no_show"]:
                if row["status"] != "confirmed" or row["start_at"] > now():
                    raise Problem("INVALID_STATE", "Only a confirmed reservation whose slot has started can be marked no-show.")
                await db.execute(
                    """UPDATE orders SET status='cancelled' WHERE reservation_id=$1
                       AND status IN ('placed','preparing','ready')""", reservationId,
                )
                await cancel_payments(db, reservationId)
                await db.execute("UPDATE reservations SET status='cancelled',no_show=true WHERE id=$1", reservationId)
                row = await reservation(db, reservationId)
            await db.execute("INSERT INTO reservation_staff_actions(id,idempotency_key,request_hash) VALUES($1,$2,$3)", reservationId, key, digest)
    redis = request.app.state.redis
    await changed_reservations(redis, [row])
    await publish(redis, [kitchen_topic(row)])
    return reservation_json(row)


@router.post("/tables/{tableId}/move")
async def move_party(tableId: UUID, body: TableMove, request: Request):
    redis = request.app.state.redis
    try:
        async with request.state.repo.scoped() as db, AsyncExitStack() as locks:
            async with db.transaction():
                principal = await actor(request, db)
                require_reception(principal)
                key, digest, existing = await keyed(db, request, principal, "reservation_staff_actions", body.model_dump())
                if existing:
                    row = await reservation(db, existing)
                    reservation_access(principal, row)
                    return reservation_json(row)
                if tableId == body.destinationTableId:
                    invalid("Choose a different destination table.")
                row = await reservation(db, body.reservationId, lock=True)
                reservation_access(principal, row)
                if row["table_id"] != tableId or row["status"] != "seated" or row["released_at"] is not None:
                    raise Problem("INVALID_STATE", "The party must be seated at the source table.")
                capacities = await lock_staff_tables(db, redis, locks, principal, tableId, body.destinationTableId)
                slot = asyncpg.Range(row["start_at"], row["extended_until"] or row["end_at"])
                expired = await require_seating_slot(
                    db, body.destinationTableId, row["party_size"], capacities[body.destinationTableId], slot,
                )
                await db.execute("UPDATE reservations SET table_id=$2 WHERE id=$1", body.reservationId, body.destinationTableId)
                await db.execute("INSERT INTO reservation_staff_actions(id,idempotency_key,request_hash) VALUES($1,$2,$3)", body.reservationId, key, digest)
                row = await reservation(db, body.reservationId)
    except (asyncpg.ExclusionViolationError, asyncpg.UniqueViolationError) as exc:
        if exc.constraint_name not in {"reservations_no_overlap", "reservations_unique_table_slot", "reservations_one_occupant"}:
            raise
        raise Problem("SLOT_UNAVAILABLE", "The table is unavailable for this slot.") from exc
    await changed_reservations(redis, [*expired, row])
    await publish(redis, [kitchen_topic(row)])
    return reservation_json(row)


async def require_open(db, branch_id, start):
    row = await db.fetchrow("""
        SELECT b.paused_until, d.accepting_reservations, d.published, t.status
        FROM branches b JOIN tenants t ON t.id=b.tenant_id
        LEFT JOIN directory_profiles d ON d.branch_id=b.id WHERE b.id=$1 FOR SHARE OF b
    """,branch_id)
    if not row or row["status"] != "active":
        missing()
    if (row["paused_until"] and start < row["paused_until"]) or row["accepting_reservations"] is False or row["published"] is False:
        raise Problem("OUTSIDE_SERVICE_HOURS", "This restaurant is closed to new reservations.")


async def service_branch(db, branch_id, *, lock=False):
    query = "SELECT time_zone,service_hours FROM branches WHERE id=$1"
    row = await db.fetchrow(query + (" FOR SHARE" if lock else ""), branch_id)
    if row is None:
        missing()
    return row


def staff_branch(principal, branch_id):
    if principal["role"] != "owner" and principal["branch_id"] != branch_id:
        missing()


@router.get("/branches/{branchId}/service-hours")
async def service_hours(branchId: UUID, request: Request):
    async with request.state.repo.scoped() as db:
        principal = await actor(request, db)
        staff_branch(principal, branchId)
        branch = await service_branch(db, branchId)
    return {"timeZone": branch["time_zone"], "days": schedule(branch)}


@router.patch("/branches/{branchId}/service-hours")
async def set_service_hours(branchId: UUID, body: ServiceHours, request: Request):
    async with request.state.repo.scoped() as db:
        principal = await actor(request, db)
        if principal["role"] not in {"manager", "owner"}:
            forbidden()
        staff_branch(principal, branchId)
        days = body.model_dump()["days"]
        row = await db.fetchrow(
            "UPDATE branches SET service_hours=$2 WHERE id=$1 RETURNING time_zone,service_hours",
            branchId, json.dumps(days) if days is not None else None,
        )
        if row is None:
            missing()
    await publish(request.app.state.redis, [f"branch.{branchId}.availability"])
    return {"timeZone": row["time_zone"], "days": schedule(row)}


@router.get("/branches/{branchId}/tables")
async def branch_tables(branchId: UUID, request: Request):
    async with request.state.repo.scoped() as db:
        principal = await actor(request, db)
        staff_branch(principal, branchId)
        await exists(db, "branches", branchId)
        return await page(db, request, "SELECT id,label,capacity FROM tables WHERE branch_id=$1", (branchId,))


async def change_sitting(request, reservation_id, minutes=None):
    async with request.state.repo.scoped() as db, db.transaction():
        principal = await actor(request, db)
        require_reception(principal)
        key, digest, existing = await keyed(
            db, request, principal, "reservation_staff_actions", {"minutes": minutes} if minutes is not None else None,
        )
        row = await reservation(db, existing or reservation_id, lock=not existing)
        reservation_access(principal, row)
        if existing:
            return reservation_json(row)
        if row["status"] != "seated":
            raise Problem("INVALID_STATE", "Only a seated party can use this action.")
        expired = []
        if minutes is None:
            if row["released_at"] is None:
                await db.execute("UPDATE reservations SET released_at=clock_timestamp() WHERE id=$1", reservation_id)
        else:
            if row["released_at"] is not None:
                raise Problem("INVALID_STATE", "The party has already left.")
            start = row["extended_until"] or row["end_at"]
            end = max(start, now()) + timedelta(minutes=minutes)
            branch = await service_branch(db, row["branch_id"], lock=True)
            check_service_hours(branch, row["start_at"], end)
            slot = asyncpg.Range(start, end)
            expired = await expire(db, table=row["table_id"], slot=slot)
            try:
                await db.execute("UPDATE reservations SET extended_until=$2 WHERE id=$1", reservation_id, end)
            except (asyncpg.ExclusionViolationError, asyncpg.UniqueViolationError) as exc:
                if exc.constraint_name not in {"reservations_no_overlap", "reservations_unique_table_slot"}:
                    raise
                raise Problem("EXTENSION_CONFLICT", "The extension conflicts with another booking.") from exc
        await db.execute(
            "INSERT INTO reservation_staff_actions(id,idempotency_key,request_hash) VALUES($1,$2,$3)",
            reservation_id, key, digest,
        )
        row = await reservation(db, reservation_id)
    await changed_reservations(request.app.state.redis, [*expired, row])
    return reservation_json(row)


@router.post("/reservations/{reservationId}/extend")
async def extend_sitting(reservationId: UUID, body: ExtendSitting, request: Request):
    return await change_sitting(request, reservationId, body.minutes)


@router.post("/reservations/{reservationId}/release")
async def release_sitting(reservationId: UUID, request: Request):
    return await change_sitting(request, reservationId)


async def check_admission(db, branch_id, start, end, party):
    """Serialize covers and suspension checks even when different tables are booked."""
    from .directory import PUBLIC, project
    branch = await db.fetchrow("""
        SELECT b.booking_capacity,b.closures,t.status,b.booking_minutes
        FROM branches b JOIN tenants t ON t.id=b.tenant_id
        WHERE b.id=$1 FOR UPDATE OF b
    """,branch_id)
    if not branch or branch["status"] != "active":
        missing()
    if branch["booking_minutes"] is not None:
        listing = await db.fetchrow(PUBLIC)
        if not listing or not listing["accepting_reservations"] or not project(listing,now()):
            missing()
    for window in json.loads(branch["closures"]):
        if start < timestamp(window["endAt"]) and end > timestamp(window["startAt"]):
            raise Problem("OUTSIDE_SERVICE_HOURS","The branch is temporarily closed.")
    if branch["booking_capacity"]:
        occupied = await db.fetchval(f"""
            SELECT coalesce(sum(r.party_size),0) FROM reservations r JOIN tables t ON t.id=r.table_id
            WHERE t.branch_id=$1 AND {ACTIVE} AND {LIVE} AND r.service_slot && tstzrange($2,$3,'[)')
        """,branch_id,start,end)
        if occupied+party > branch["booking_capacity"]:
            raise Problem("SLOT_UNAVAILABLE","Booking capacity reached.")
