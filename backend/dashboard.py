"""The manager's single screen.

One read-only aggregate over the data the staff screens already own: the chosen
day's reservations with their deposit claims, the live kitchen orders, and what
every table is doing at this instant.

It exists because each per-screen route is scoped to one job. ``GET
/v1/reservations`` carries no date filter, so a day would have to be filtered out
of the whole history after the fact; the kitchen queue is written for the pass
and refuses an owner; and no route lists the tables that are *not* free, so
"current occupancy" cannot be read at all. Composing this view from those routes
would mean several unbounded reads and a join on the client.

Nothing here writes, and nothing here decides tenancy: the repository's
transaction publishes ``app.tenant_id`` and the row level policies restrict every
statement below to it, so the branch in the principal's session can only ever
name a branch inside the caller's own tenant. The role check is deliberately
repeated after the policy file, so a later policy edit cannot quietly widen this
view.

The day is a path segment (``/v1/dashboard/2026-12-10``) rather than a query
parameter so that this route needs no entry in the shared query allowlist: the
snapshot of a day is the resource, and an unqualified ``/v1/dashboard`` is the
same snapshot for today in the branch's own time zone.
"""
from datetime import date as Day

from fastapi import APIRouter, Request

from .core import ContractRoute, actor, forbidden, invalid, missing, now
from .orders import ORDER_SQL, order_json

router = APIRouter(prefix="/v1", route_class=ContractRoute)

# The two roles that follow the whole restaurant rather than one station.
MANAGER_ROLES = frozenset({"owner", "manager"})
# The states in which a reservation still holds its table. `seated` is the only
# one that means a party is actually sitting at it.
HOLDING = "'held', 'awaiting_transfer', 'awaiting_review', 'confirmed', 'seated'"

# The day's bookings. `slot` is a half-open range, so overlap with the branch's
# own day is the right test: a party seated at 23:30 for 90 minutes belongs to
# the day it started.
RESERVATIONS = f"""
SELECT r.id, r.table_id, t.label AS table_label, t.mood::text AS zone,
       lower(r.slot) AS start_at, upper(r.slot) AS end_at,
       r.party_size, r.deposit_piastres, r.no_show, r.created_at, r.expires_at,
       r.transfer_expires_at,
       -- The same read-time correction the reservation list applies: an overdue
       -- search hold or transfer window reads as expired rather than as live.
       CASE WHEN r.status = 'held' AND r.expires_at <= clock_timestamp() THEN 'expired'
            WHEN r.status = 'awaiting_transfer' AND r.transfer_expires_at <= clock_timestamp()
                 THEN 'expired'
            ELSE r.status::text END AS status,
       CASE WHEN current_setting('app.pii_key', true) IS NULL THEN NULL
            ELSE decrypt_pii(c.phone_enc) END AS customer_phone,
       d.id AS transfer_id, d.status::text AS transfer_status,
       d.amount_piastres AS transfer_amount_piastres, decrypt_pii(d.transfer_reference_enc) AS transfer_reference,
       decrypt_pii(d.receipt_url_enc) AS transfer_receipt_url,
       (d.receipt_image_enc IS NOT NULL) AS transfer_has_receipt
FROM reservations r
JOIN tables t ON t.tenant_id = r.tenant_id AND t.id = r.table_id
LEFT JOIN customers c ON c.tenant_id = r.tenant_id AND c.id = r.customer_id
LEFT JOIN deposit_transfers d ON d.tenant_id = r.tenant_id AND d.reservation_id = r.id
WHERE t.branch_id = $1 AND r.slot && tstzrange($2::timestamptz, $3::timestamptz)
ORDER BY lower(r.slot), r.id
"""

# Deposit claims. Two different questions share one read: the review queue is
# every claim still waiting, whatever day it belongs to (a claim left overnight is
# exactly what the manager must not lose), while a decided claim is reported for
# the chosen day by the moment it was decided.
DEPOSITS = """
SELECT d.id, d.reservation_id, d.status::text AS status, d.method::text AS method,
       d.account_label, d.amount_piastres, decrypt_pii(d.transfer_reference_enc) AS transfer_reference, decrypt_pii(d.receipt_url_enc) AS receipt_image_url,
       (d.receipt_image_enc IS NOT NULL) AS has_receipt_image,
       d.submitted_at, d.reviewed_at, d.rejection_reason,
       r.party_size, lower(r.slot) AS start_at, upper(r.slot) AS end_at,
       t.label AS table_label, t.mood::text AS zone,
       CASE WHEN current_setting('app.pii_key', true) IS NULL THEN NULL
            ELSE decrypt_pii(c.phone_enc) END AS customer_phone,
       CASE WHEN current_setting('app.pii_key', true) IS NULL THEN NULL
            ELSE decrypt_pii(c.name_enc) END AS customer_name
FROM deposit_transfers d
JOIN reservations r ON r.tenant_id = d.tenant_id AND r.id = d.reservation_id
JOIN tables t ON t.tenant_id = r.tenant_id AND t.id = r.table_id
LEFT JOIN customers c ON c.tenant_id = r.tenant_id AND c.id = r.customer_id
WHERE t.branch_id = $1
  AND (d.status = 'awaiting_review'
       OR (d.status IN ('confirmed', 'rejected') AND d.reviewed_at >= $2 AND d.reviewed_at < $3))
ORDER BY d.submitted_at, d.id
LIMIT 200
"""

# Prioritize physical occupation over the scheduled booking on the same table.
TABLES = f"""
SELECT t.id, t.label, t.capacity, t.mood::text AS zone,
       r.id AS reservation_id, r.status::text AS reservation_status,
       r.party_size, upper(r.service_slot) AS until
FROM tables t
LEFT JOIN LATERAL (
    SELECT * FROM reservations r
    WHERE r.tenant_id = t.tenant_id AND r.table_id = t.id AND r.released_at IS NULL
      AND r.status IN ({HOLDING})
      AND (r.status='seated' OR r.service_slot @> statement_timestamp())
    ORDER BY (r.status='seated') DESC, r.id
    LIMIT 1
) r ON true
WHERE t.branch_id = $1
ORDER BY t.mood, t.label, t.id
"""

# Which table and zone a live order belongs to. Orders carry only a reservation,
# so the label is looked up for the live set in one read rather than per row.
ORDER_PLACES = """
SELECT r.id AS reservation_id, t.label AS table_label, t.mood::text AS zone
FROM reservations r
JOIN tables t ON t.tenant_id = r.tenant_id AND t.id = r.table_id
WHERE t.branch_id = $1 AND r.id = ANY($2::uuid[])
"""


def reservation_json(row):
    """A booking as the dashboard reads it: the reservation plus its one claim."""
    transfer = None
    if row["transfer_id"] is not None:
        transfer = {
            "id": row["transfer_id"],
            "status": row["transfer_status"],
            "amountPiastres": row["transfer_amount_piastres"],
            "transferReference": row["transfer_reference"],
            "receiptImageUrl": row["transfer_receipt_url"] or (
                f"/v1/transfers/{row['transfer_id']}/receipt" if row["transfer_has_receipt"] else None
            ),
        }
    return {
        "id": row["id"],
        "tableId": row["table_id"],
        "tableLabel": row["table_label"],
        "zone": row["zone"],
        "customerPhone": row["customer_phone"],
        "partySize": row["party_size"],
        "slot": {"startAt": row["start_at"], "endAt": row["end_at"]},
        "status": row["status"],
        "noShow": row["no_show"],
        "depositPiastres": row["deposit_piastres"],
        "expiresAt": row["expires_at"],
        "transferExpiresAt": row["transfer_expires_at"],
        "createdAt": row["created_at"],
        "depositTransfer": transfer,
    }


def deposit_json(row):
    return {
        "id": row["id"],
        "reservationId": row["reservation_id"],
        "status": row["status"],
        "method": row["method"],
        "accountLabel": row["account_label"],
        "amountPiastres": row["amount_piastres"],
        "transferReference": row["transfer_reference"],
        "receiptImageUrl": row["receipt_image_url"] or (
            f"/v1/transfers/{row['id']}/receipt" if row["has_receipt_image"] else None
        ),
        "submittedAt": row["submitted_at"],
        "reviewedAt": row["reviewed_at"],
        "rejectionReason": row["rejection_reason"],
        "partySize": row["party_size"],
        "tableLabel": row["table_label"],
        "zone": row["zone"],
        "slot": {"startAt": row["start_at"], "endAt": row["end_at"]},
        "customerPhone": row["customer_phone"],
        "customerName": row["customer_name"],
    }


def table_json(row):
    status = row["reservation_status"]
    # `occupied` is a party at the table; `held` is a live booking whose slot has
    # already begun but which nobody has seated yet; `free` is everything else.
    state = "occupied" if status == "seated" else "held" if status else "free"
    return {
        "id": row["id"],
        "label": row["label"],
        "capacity": row["capacity"],
        "zone": row["zone"],
        "state": state,
        "reservationId": row["reservation_id"],
        "partySize": row["party_size"],
        "until": row["until"],
    }


def day_for(value):
    if value is None:
        return None
    try:
        return Day.fromisoformat(value)
    except ValueError:
        invalid("The day must be an ISO calendar date, for example 2026-12-10.")


async def snapshot(request: Request, day):
    """The whole branch in one read: bookings, deposit claims, live orders, tables.

    `day` is None for today in the branch's own time zone, which is the only
    reading of "today" that matches what the staff on the floor see.
    """
    async with request.state.repo.scoped() as db:
        principal = await actor(request, db)
        # The policy file already limits this route to the two roles below; the
        # check is repeated so a later policy edit cannot widen the view silently.
        if principal["role"] not in MANAGER_ROLES:
            forbidden()
        branch = principal["branch_id"]
        if branch is None:
            # An owner whose staff row names no branch has no floor to look at.
            # Every web session carries a branch, so this only guards a hand-made
            # token; the answer is to say so rather than to guess a branch.
            forbidden()
        profile = await db.fetchrow("SELECT id, name, time_zone FROM branches WHERE id=$1", branch)
        if profile is None:
            missing()
        # The day's window is computed by PostgreSQL from the branch's own zone: the
        # API keeps no time zone table of its own, and midnight in a zone with a
        # DST change still lands on the day the staff mean.
        window = await db.fetchrow(
            """WITH d AS (
                   SELECT COALESCE($1::date, (clock_timestamp() AT TIME ZONE $2::text)::date) AS day
               )
               SELECT day,
                      day::timestamp AT TIME ZONE $2::text AS start_at,
                      (day + 1)::timestamp AT TIME ZONE $2::text AS end_at
               FROM d""",
            day, profile["time_zone"],
        )
        bookings = await db.fetch(RESERVATIONS, branch, window["start_at"], window["end_at"])
        claims = await db.fetch(DEPOSITS, branch, window["start_at"], window["end_at"])
        tables = await db.fetch(TABLES, branch)
        # Live orders: released to the pass and not yet served or cancelled. This is
        # the kitchen screen's own definition, so the two views never disagree.
        live = await db.fetch(
            ORDER_SQL + """
            WHERE release_at <= clock_timestamp() AND status IN ('placed','preparing','ready')
              AND reservation_id IN (
                  SELECT r.id FROM reservations r
                  JOIN tables t ON t.tenant_id = r.tenant_id AND t.id = r.table_id
                  WHERE t.branch_id = $1)
            ORDER BY release_at, id
            LIMIT 100
            """,
            branch,
        )
        places = {}
        if live:
            for place in await db.fetch(ORDER_PLACES, branch, [row["reservation_id"] for row in live]):
                places[place["reservation_id"]] = place
        orders = []
        for row in live:
            payload = await order_json(db, row)
            place = places.get(row["reservation_id"], {})
            payload["tableLabel"] = place.get("table_label")
            payload["zone"] = place.get("zone")
            orders.append(payload)
        return {
            "date": window["day"],
            "generatedAt": now(),
            "branch": {"id": profile["id"], "name": profile["name"], "timeZone": profile["time_zone"]},
            "reservations": [reservation_json(row) for row in bookings],
            "deposits": [deposit_json(row) for row in claims],
            "orders": orders,
            "occupancy": [table_json(row) for row in tables],
        }


@router.get("/dashboard")
async def dashboard(request: Request):
    """The branch as it stands today, in the branch's own time zone."""
    return await snapshot(request, None)


@router.get("/dashboard/{date}")
async def dashboard_day(request: Request, date: str):
    """The branch's snapshot for one calendar day."""
    return await snapshot(request, day_for(date))
