"""The manager's screen: one read for the day's bookings, claims, orders and tables.

The dashboard exists so a manager can follow the whole restaurant from one place
instead of three station screens, so these tests pin what it must carry - the
chosen day's reservations with their deposit claims, the review queue, the live
orders and what every table is doing at this instant - and, just as importantly,
what it must refuse: every role but owner and manager, and every branch but the
caller's own.

Every call that is about Nile Table names it with /r/nile-table: the suites use
one host name, and which tenant a bare host opens on is a deployment setting
(Golden Jewel by default) rather than something these tests should depend on.
"""
import base64
import os
import secrets
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import httpx
import pytest
import pytest_asyncio

from backend.core import token_hash
from backend.main import app
from session_fixtures import guest_customer

pytestmark = pytest.mark.asyncio
NILE = "10000000-0000-4000-8000-000000000001"
CEDAR = "10000000-0000-4000-8000-000000000002"
BRANCH = "20000000-0000-4000-8000-000000000001"
CEDAR_BRANCH = "21000000-0000-4000-8000-000000000002"
# T03 is a family table for four. The other suites book T01 and T02, so this
# suite's slot never collides with theirs.
TABLE = "30000000-0000-4000-8000-000000000003"
MENU_ITEM = "40000000-0000-4000-8000-000000000001"
# A tiny PNG-shaped payload: the claim stores the bytes, and the dashboard links
# to the receipt endpoint rather than inlining it.
RECEIPT_BYTES = b"\x89PNG\r\n\x1a\n" + b"dinehub manager dashboard receipt"
RECEIPT = "data:image/png;base64," + base64.b64encode(RECEIPT_BYTES).decode()


@pytest_asyncio.fixture
async def client():
    assert os.getenv("PGDATABASE") or os.getenv("DATABASE_URL"), "Set an isolated seeded test database."
    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as http:
            yield http


async def session(*, staff=None, tenant=NILE, branch=BRANCH):
    """A signed-in principal: a guest, or a staff member of one tenant and role."""
    token = secrets.token_urlsafe()
    phone = "+201" + f"{secrets.randbelow(10**9):09d}"
    staff_id = None
    if staff:
        staff_id = await app.state.db.fetchval(
            """INSERT INTO staff(tenant_id,branch_id,identity_subject,role)
               VALUES($1,$2,$3,$4::staff_role) RETURNING id""",
            UUID(tenant), UUID(branch) if branch else None, f"test:{uuid4()}", staff,
        )
        phone = None
    customer_id = await guest_customer(app.state.db, phone, tenant)
    await app.state.db.execute(
        """INSERT INTO sessions(tenant_id,token_hash,customer_id,staff_id,expires_at)
           VALUES($1,$2,$3,$4,now()+interval '1 hour')""",
        UUID(tenant), token_hash(token), customer_id, staff_id,
    )
    return token


def headers(token, key=None):
    return {"Authorization": f"Bearer {token}", **({"Idempotency-Key": str(key)} if key else {})}


async def day_of(reservation_id):
    """The branch-local day the booking sits in, read from the database itself.

    The suite never does its own time zone arithmetic: the dashboard computes the
    day from `branches.time_zone`, so the expectation is read the same way.
    """
    return (await app.state.db.fetchval(
        """SELECT (lower(r.slot) AT TIME ZONE b.time_zone)::date
           FROM reservations r
           JOIN tables t ON t.tenant_id=r.tenant_id AND t.id=r.table_id
           JOIN branches b ON b.tenant_id=t.tenant_id AND b.id=t.branch_id
           WHERE r.id=$1""",
        UUID(str(reservation_id)),
    )).isoformat()


async def test_the_manager_sees_the_whole_branch_in_one_read(client):
    customer, manager = await session(), await session(staff="manager")

    # A guest books, chooses a transfer deposit and claims it. That walk covers the
    # three states the manager has to follow without opening three screens.
    start = datetime.now(UTC) + timedelta(minutes=10, microseconds=secrets.randbelow(400000))
    booked = await client.post(
        "/r/nile-table/v1/reservations",
        json={"tableId": TABLE, "partySize": 2, "slot": {"startAt": start.isoformat()}},
        headers=headers(customer, uuid4()),
    )
    assert booked.status_code == 201, booked.text
    booking = booked.json()
    assert booking["status"] == "held"
    path = f"/r/nile-table/v1/reservations/{booking['id']}"

    attempt = await client.post(
        path + "/payments", json={"purpose": "deposit", "method": "transfer"},
        headers=headers(customer, uuid4()),
    )
    assert attempt.status_code == 201, attempt.text
    payment = attempt.json()
    assert (await client.get(path, headers=headers(customer))).json()["status"] == "awaiting_transfer"

    claimed = await client.post(
        path + "/transfer",
        json={
            "paymentId": payment["id"],
            "depositMethod": "instapay",
            "transferReference": "TRX" + uuid4().hex[:12].upper(),
            "receiptImage": RECEIPT,
        },
        headers=headers(customer),
    )
    assert claimed.status_code == 201, claimed.text
    claim = claimed.json()
    assert claim["status"] == "awaiting_review"

    day = await day_of(booking["id"])

    snapshot = await client.get(f"/r/nile-table/v1/dashboard/{day}", headers=headers(manager))
    assert snapshot.status_code == 200, snapshot.text
    view = snapshot.json()
    assert view["date"] == day
    assert view["branch"] == {"id": BRANCH, "name": "Zamalek", "timeZone": "Africa/Cairo"}

    # The booking, with the claim that is holding its table.
    mine = next(row for row in view["reservations"] if row["id"] == booking["id"])
    assert (mine["status"], mine["tableLabel"], mine["zone"], mine["partySize"]) == (
        "awaiting_review", "T03", "family", 2,
    )
    assert mine["slot"] == booking["slot"]
    assert (mine["depositTransfer"]["id"], mine["depositTransfer"]["status"]) == (
        claim["id"], "awaiting_review",
    )

    # The same claim in the review queue, carrying what the decision needs.
    queue = next(row for row in view["deposits"] if row["id"] == claim["id"])
    assert queue["status"] == "awaiting_review"
    assert queue["amountPiastres"] == booking["depositPiastres"] == 5000
    assert queue["receiptImageUrl"] == f"/v1/transfers/{claim['id']}/receipt"
    assert (queue["partySize"], queue["tableLabel"], queue["zone"]) == (2, "T03", "family")
    assert queue["slot"] == booking["slot"]

    # Occupancy is what is happening now, not what the day holds: a party ten minutes
    # away leaves its table free, and every table in the branch is accounted for.
    labels = {row["label"] for row in view["occupancy"]}
    assert {f"T{number:02d}" for number in range(1, 11)} <= labels
    t03 = next(row for row in view["occupancy"] if row["label"] == "T03")
    assert (t03["state"], t03["reservationId"]) == ("free", None)

    # The manager rules on the claim, and the guest orders. Both land in the same read.
    decided = await client.post(f"/r/nile-table/v1/transfers/{claim['id']}/confirm", headers=headers(manager))
    assert decided.status_code == 200, decided.text
    assert decided.json()["reservation"]["status"] == "confirmed"

    ordered = await client.post(
        path + "/orders",
        json={"items": [{"menuItemId": MENU_ITEM, "quantity": 1}]},
        headers=headers(customer, uuid4()),
    )
    assert ordered.status_code == 201, ordered.text
    order = ordered.json()

    after = await client.get(f"/r/nile-table/v1/dashboard/{day}", headers=headers(manager))
    assert after.status_code == 200, after.text
    settled_view = after.json()
    settled = next(row for row in settled_view["reservations"] if row["id"] == booking["id"])
    assert settled["status"] == "confirmed"
    assert settled["depositTransfer"]["status"] == "confirmed"
    # A booking ten minutes ahead may fall after local midnight. Decisions
    # belong to the branch-local review date, even for tomorrow's booking.
    reviewed_day = await app.state.db.fetchval(
        """SELECT (d.reviewed_at AT TIME ZONE b.time_zone)::date
           FROM deposit_transfers d JOIN branches b ON b.tenant_id=d.tenant_id AND b.id=$2
           WHERE d.id=$1""", UUID(str(claim["id"])), UUID(BRANCH),
    )
    assert reviewed_day is not None
    decision_view = await client.get(f"/r/nile-table/v1/dashboard/{reviewed_day}", headers=headers(manager))
    assert decision_view.status_code == 200, decision_view.text
    assert any(row["id"] == claim["id"] for row in settled_view["deposits"]) == (day == reviewed_day.isoformat())
    tomorrow = reviewed_day + timedelta(days=1)
    next_view = await client.get(f"/r/nile-table/v1/dashboard/{tomorrow}", headers=headers(manager))
    assert next_view.status_code == 200, next_view.text
    assert all(row["id"] != claim["id"] for row in next_view.json()["deposits"])
    decided_claim = next(row for row in decision_view.json()["deposits"] if row["id"] == claim["id"])
    assert decided_claim["status"] == "confirmed"
    assert decided_claim["reviewedAt"] is not None

    live = next(row for row in settled_view["orders"] if row["id"] == order["id"])
    assert (live["status"], live["tableLabel"], live["zone"]) == ("placed", "T03", "family")
    assert live["totalPiastres"] == order["totalPiastres"] == 9500

    # A party at a table reads as occupied. A table of this test's own keeps the
    # assertion independent of whatever the other suites have booked.
    seat = str(await app.state.db.fetchval(
        "INSERT INTO tables(branch_id,label,capacity,mood) VALUES($1,$2,4,'study') RETURNING id",
        UUID(BRANCH), f"Dash {uuid4()}",
    ))
    before = await client.get(f"/r/nile-table/v1/dashboard/{day}", headers=headers(manager))
    assert next(row for row in before.json()["occupancy"] if row["id"] == seat)["state"] == "free"

    reception = await session(staff="reception")
    walked = await client.post(
        "/r/nile-table/v1/reservations/walk-in",
        json={"tableId": seat, "partySize": 2, "durationMinutes": 30},
        headers=headers(reception, uuid4()),
    )
    assert walked.status_code == 201, walked.text
    seated = walked.json()
    assert seated["status"] == "seated"

    busy = next(
        row for row in (await client.get(f"/r/nile-table/v1/dashboard/{day}", headers=headers(manager))).json()["occupancy"]
        if row["id"] == seat
    )
    assert (busy["state"], busy["reservationId"], busy["partySize"]) == ("occupied", seated["id"], 2)

    # The unqualified route is today in the branch's own time zone, and a day the
    # branch has not reached yet is empty rather than an error.
    today = await client.get("/r/nile-table/v1/dashboard", headers=headers(manager))
    assert today.status_code == 200, today.text
    local_today = await app.state.db.fetchval(
        "SELECT (clock_timestamp() AT TIME ZONE 'Africa/Cairo')::date")
    assert today.json()["date"] == local_today.isoformat()
    future = await client.get("/r/nile-table/v1/dashboard/2099-01-01", headers=headers(manager))
    assert future.status_code == 200 and future.json()["reservations"] == []


async def test_the_dashboard_is_only_for_the_restaurants_own_managers(client):
    reception, kitchen, guest, manager = (
        await session(staff="reception"), await session(staff="kitchen"), await session(),
        await session(staff="manager"),
    )

    # The two roles that follow one station, and the guest, have no dashboard.
    for token in (reception, kitchen, guest):
        refused = await client.get("/r/nile-table/v1/dashboard", headers=headers(token))
        assert refused.status_code == 403, refused.text
        assert refused.json()["error"]["code"] == "FORBIDDEN"
    anonymous = await client.get("/r/nile-table/v1/dashboard")
    assert anonymous.status_code == 401
    assert anonymous.json()["error"]["code"] == "UNAUTHENTICATED"

    # A manager of one restaurant buys nothing in another: the session is not even
    # visible under the other tenant, so the read stops before a single row is read.
    crossed = await client.get("/r/cedar-grill/v1/dashboard", headers=headers(manager))
    assert crossed.status_code in {401, 403}, crossed.text
    assert crossed.json()["error"]["code"] in {"FORBIDDEN", "UNAUTHENTICATED"}
    assert "occupancy" not in crossed.json()

    # The same token inside its own tenant answers, which is what makes the refusal
    # above isolation rather than a broken fixture.
    own = await client.get("/r/nile-table/v1/dashboard", headers=headers(manager))
    assert own.status_code == 200, own.text
    assert own.json()["branch"]["id"] == BRANCH
    assert {row["label"] for row in own.json()["occupancy"]}.isdisjoint(
        {f"C{number:02d}" for number in range(1, 7)})

    # And Cedar Grill's own manager sees Cedar Grill's floor, never Nile Table's.
    cedar_manager = await session(staff="manager", tenant=CEDAR, branch=CEDAR_BRANCH)
    cedar = await client.get("/r/cedar-grill/v1/dashboard", headers=headers(cedar_manager))
    assert cedar.status_code == 200, cedar.text
    assert cedar.json()["branch"]["id"] == CEDAR_BRANCH
    cedar_labels = {row["label"] for row in cedar.json()["occupancy"]}
    assert {f"C{number:02d}" for number in range(1, 7)} <= cedar_labels
    assert cedar_labels.isdisjoint({f"T{number:02d}" for number in range(1, 11)})

    # The day is a calendar date, not free text.
    bad_day = await client.get("/r/nile-table/v1/dashboard/not-a-date", headers=headers(manager))
    assert bad_day.status_code == 400, bad_day.text
    assert bad_day.json()["error"]["code"] == "INVALID_REQUEST"
