"""Deposit by transfer: the guest's claim, its two windows, and reception's decision.

Stage 11 hands a transfer deposit to the restaurant's own account and keeps the
table while a receptionist decides. These tests pin the four properties the stage
promises: the longer transfer window releases the table when it lapses, a reject
releases it immediately and tells the guest why, a claim under review never
expires and can still be confirmed, and each tenant is served its own accounts
and QR images. They also pin the negative: no customer request reaches
`confirmed`.

Every call about Nile Table names it with /r/nile-table: which tenant a bare host
opens on is a deployment setting (Golden Jewel by default), not something these
tests should inherit.
"""
import asyncio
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
BRANCH = "20000000-0000-4000-8000-000000000001"
TABLE = "30000000-0000-4000-8000-000000000002"
# The house sitting length: the customer picks a start time, the server picks the end.
SITTING_MINUTES = 90
# The configurable window a guest has to claim a transfer (TRANSFER_WINDOW_MINUTES).
TRANSFER_WINDOW_MINUTES = 30
# A tiny PNG-shaped payload: the claim stores the bytes and the content type the
# data URL declares, and the receipt endpoint serves them back unchanged.
RECEIPT_BYTES = b"\x89PNG\r\n\x1a\n" + b"dinehub stage 11 receipt"
RECEIPT = "data:image/png;base64," + base64.b64encode(RECEIPT_BYTES).decode()


@pytest_asyncio.fixture
async def client():
    assert os.getenv("PGDATABASE") or os.getenv("DATABASE_URL"), "Set an isolated seeded test database."
    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as http:
            yield http


async def session(*, staff=None):
    """A signed-in principal: a guest, or a staff member in the given role."""
    token = secrets.token_urlsafe()
    phone = "+201" + f"{secrets.randbelow(10**9):09d}"
    staff_id = None
    if staff:
        staff_id = await app.state.db.fetchval(
            """INSERT INTO staff(branch_id,identity_subject,role)
               VALUES($1,$2,$3::staff_role) RETURNING id""",
            UUID(BRANCH), str(uuid4()), staff,
        )
        phone = None
    customer_id = await guest_customer(app.state.db, phone)
    await app.state.db.execute(
        """INSERT INTO sessions(token_hash,customer_id,staff_id,expires_at)
           VALUES($1,$2,$3,now()+interval '1 hour')""",
        token_hash(token), customer_id, staff_id,
    )
    return token


def headers(token, key=None):
    return {"Authorization": f"Bearer {token}", **({"Idempotency-Key": str(key)} if key else {})}


def booking_body(minutes):
    """A booking as the customer app sends it: date, time, party size and table.

    The offset keeps the fixture's slot clear of the other tests' slots on this
    table; the random microseconds keep repeated runs against a kept database apart.
    """
    start = datetime.now(UTC) + timedelta(minutes=minutes, microseconds=secrets.randbelow(400000))
    return {"tableId": TABLE, "partySize": 2, "slot": {"startAt": start.isoformat()}}


async def book_and_choose_transfer(client, customer, minutes):
    """Book a table and choose the transfer deposit; return body, booking, payment."""
    body = booking_body(minutes)
    booked = await client.post("/r/nile-table/v1/reservations", json=body, headers=headers(customer, uuid4()))
    assert booked.status_code == 201, booked.text
    booking = booked.json()
    assert booking["status"] == "held"
    assert booking["durationMinutes"] == SITTING_MINUTES
    deposit = await client.post(
        f"/r/nile-table/v1/reservations/{booking['id']}/payments",
        json={"purpose": "deposit", "method": "transfer"},
        headers=headers(customer, uuid4()),
    )
    assert deposit.status_code == 201, deposit.text
    return body, booking, deposit.json()


async def claim(client, customer, reservation_id, payment_id, reference):
    """The guest's claim: the reference their bank gave them plus a receipt image."""
    return await client.post(
        f"/r/nile-table/v1/reservations/{reservation_id}/transfer",
        json={
            "paymentId": payment_id,
            "depositMethod": "instapay",
            "transferReference": reference,
            "receiptImage": RECEIPT,
        },
        headers=headers(customer),
    )


async def wait_for(reservation_id, status, timeout=10):
    async with asyncio.timeout(timeout):
        while await app.state.db.fetchval(
            "SELECT status::text FROM reservations WHERE id=$1", UUID(str(reservation_id)),
        ) != status:
            await asyncio.sleep(0.1)


async def backdate(reservation_id, statement):
    """Move a fixture's clocks without waiting, bypassing the immutability trigger.

    This transaction-local setting is supported by the disposable Compose database owner.
    """
    async with app.state.db.acquire() as db, db.transaction():
        await db.execute("SET LOCAL session_replication_role = replica")
        await db.execute(statement, UUID(str(reservation_id)))


async def test_transfer_window_expiry_releases_the_table(client):
    customer, rival = await session(), await session()
    body, booking, attempt = await book_and_choose_transfer(client, customer, 12)
    path = f"/r/nile-table/v1/reservations/{booking['id']}"

    # The attempt stays pending: nothing has been captured, and the guest is handed
    # the tenant's accounts, the QR image and the deadline the trigger stamped.
    assert (attempt["method"], attempt["status"]) == ("transfer", "pending")
    assert attempt["amountPiastres"] == booking["depositPiastres"]
    methods = attempt["depositMethods"]
    assert methods
    assert all(item["qrImageUrl"] and (item["accountNumber"] or item["instapayAddress"]) for item in methods)
    window = datetime.fromisoformat(attempt["transferExpiresAt"]) - datetime.now(UTC)
    assert timedelta(minutes=TRANSFER_WINDOW_MINUTES - 2) < window <= timedelta(minutes=TRANSFER_WINDOW_MINUTES)

    waiting = await client.get(path, headers=headers(customer))
    assert waiting.json()["status"] == "awaiting_transfer"

    # Let the 30 minute window lapse without waiting for it.
    await backdate(booking["id"], """UPDATE reservations SET created_at=now()-interval '40 minutes',
            expires_at=now()-interval '25 minutes', transfer_expires_at=now()-interval '1 minute'
            WHERE id=$1""")
    await wait_for(booking["id"], "expired")

    expired = await client.get(path, headers=headers(customer))
    assert expired.json()["status"] == "expired"
    # The pending transfer was retired with the reservation, so it can never be captured later.
    assert (await client.get(f"/r/nile-table/v1/payments/{attempt['id']}", headers=headers(customer))).json()["status"] == "voided"

    # The table is free again: another guest books the very same slot.
    again = await client.post("/r/nile-table/v1/reservations", json=body, headers=headers(rival, uuid4()))
    assert again.status_code == 201, again.text
    assert again.json()["id"] != booking["id"]


async def test_reject_releases_the_table_and_tells_the_customer(client):
    customer, reception, rival = await session(), await session(staff="reception"), await session()
    body, booking, attempt = await book_and_choose_transfer(client, customer, 150)
    path = f"/r/nile-table/v1/reservations/{booking['id']}"
    reference = "TRX" + uuid4().hex[:12].upper()

    submitted = await claim(client, customer, booking["id"], attempt["id"], reference)
    assert submitted.status_code == 201, submitted.text
    transfer = submitted.json()
    assert transfer["status"] == "awaiting_review"
    assert transfer["transferReference"] == reference
    assert transfer["receiptImageUrl"] == f"/v1/transfers/{transfer['id']}/receipt"
    assert (await client.get(path, headers=headers(customer))).json()["status"] == "awaiting_review"

    # Reception's queue carries everything the review screen renders.
    queue = await client.get(
        "/r/nile-table/v1/transfers", params={"status": "awaiting_review"}, headers=headers(reception))
    assert queue.status_code == 200, queue.text
    item = next(row for row in queue.json()["items"] if row["id"] == transfer["id"])
    assert item["reservationId"] == booking["id"]
    assert (item["partySize"], item["amountPiastres"]) == (2, booking["depositPiastres"])
    assert item["transferReference"] == reference
    assert item["receiptImageUrl"] == transfer["receiptImageUrl"]
    assert item["slot"] == booking["slot"]
    assert {"customerName", "customerPhone"} <= set(item)

    reason = "المبلغ المحوَّل لا يطابق العربون"
    rejected = await client.post(
        f"/r/nile-table/v1/transfers/{transfer['id']}/reject", json={"reason": reason}, headers=headers(reception),
    )
    assert rejected.status_code == 200, rejected.text
    decision = rejected.json()
    assert (decision["transfer"]["status"], decision["transfer"]["rejectionReason"]) == ("rejected", reason)
    assert decision["reservation"]["status"] == "rejected"

    # The guest learns the outcome, and why, from their own reservation.
    told = await client.get(path, headers=headers(customer))
    assert told.json()["status"] == "rejected"
    assert told.json()["depositTransfer"]["rejectionReason"] == reason

    receipt = await client.get(f"/r/nile-table/v1/transfers/{transfer['id']}/receipt", headers=headers(reception))
    assert receipt.status_code == 200
    assert receipt.headers["content-type"].startswith("image/png")
    assert receipt.content == RECEIPT_BYTES

    again = await client.post("/r/nile-table/v1/reservations", json=body, headers=headers(rival, uuid4()))
    assert again.status_code == 201, again.text


async def test_confirm_works_while_under_review_and_only_from_reception(client):
    customer, reception = await session(), await session(staff="reception")
    _, booking, attempt = await book_and_choose_transfer(client, customer, 270)
    path = f"/r/nile-table/v1/reservations/{booking['id']}"
    submitted = await claim(client, customer, booking["id"], attempt["id"], "TRX" + uuid4().hex[:12].upper())
    assert submitted.status_code == 201, submitted.text
    transfer = submitted.json()

    # Backdate the 15 minute search hold: awaiting_review has no deadline of its own,
    # so the sweeper must leave the claim alone however long reception takes.
    await backdate(booking["id"], """UPDATE reservations SET created_at=now()-interval '2 hours',
            expires_at=now()-interval '105 minutes' WHERE id=$1""")
    await asyncio.sleep(3)
    still = await client.get(path, headers=headers(customer))
    assert still.json()["status"] == "awaiting_review"

    # The guest cannot decide their own transfer.
    refused = await client.post(
        f"/r/nile-table/v1/transfers/{transfer['id']}/confirm", headers=headers(customer))
    assert refused.status_code == 403, refused.text
    assert refused.json()["error"]["code"] == "FORBIDDEN"

    confirmed = await client.post(
        f"/r/nile-table/v1/transfers/{transfer['id']}/confirm", headers=headers(reception))
    assert confirmed.status_code == 200, confirmed.text
    decision = confirmed.json()
    assert (decision["transfer"]["status"], decision["reservation"]["status"]) == ("confirmed", "confirmed")
    assert (await client.get(f"/r/nile-table/v1/payments/{attempt['id']}", headers=headers(customer))).json()["status"] == "paid"

    # The table is still this booking's for the slot.
    slot = decision["reservation"]["slot"]
    room = await client.get(
        f"/r/nile-table/v1/branches/{BRANCH}/availability",
        params={"startAt": slot["startAt"], "endAt": slot["endAt"], "partySize": 2},
    )
    assert room.status_code == 200, room.text
    assert TABLE not in {row["id"] for row in room.json()["items"]}


async def test_deposit_methods_and_qr_are_served_per_tenant(client):
    nile = await client.get("/r/nile-table/v1/deposit-methods")
    cedar = await client.get("/r/cedar-grill/v1/deposit-methods")
    jewel = await client.get("/r/golden-jewel/v1/deposit-methods")
    assert (nile.status_code, cedar.status_code, jewel.status_code) == (200, 200, 200), (
        nile.text, cedar.text, jewel.text)
    nile_items, cedar_items = nile.json()["items"], cedar.json()["items"]
    jewel_items = jewel.json()["items"]
    assert nile_items and cedar_items and jewel_items
    for item in nile_items + cedar_items + jewel_items:
        assert item["accountLabel"] and item["qrImageUrl"]
        assert item["accountNumber"] or item["instapayAddress"]

    assert {item["method"] for item in nile_items} == {"instapay", "vodafone_cash"}
    assert {item["method"] for item in cedar_items} == {"instapay", "orange_cash"}
    # The house the demo opens on takes the two Egyptian methods a guest can use.
    assert {item["method"] for item in jewel_items} == {"instapay", "vodafone_cash"}
    nile_numbers = {item["accountNumber"] for item in nile_items if item["accountNumber"]}
    cedar_numbers = {item["accountNumber"] for item in cedar_items if item["accountNumber"]}
    jewel_numbers = {item["accountNumber"] for item in jewel_items if item["accountNumber"]}
    assert nile_numbers == {"01001234567"}
    assert cedar_numbers == {"01009876543"}
    assert jewel_numbers == {"01005551234"}
    assert nile_numbers.isdisjoint(cedar_numbers | jewel_numbers)
    assert cedar_numbers.isdisjoint(jewel_numbers)
    assert {item["qrImageUrl"] for item in nile_items}.isdisjoint({item["qrImageUrl"] for item in cedar_items})
    assert {item["qrImageUrl"] for item in jewel_items}.isdisjoint(
        {item["qrImageUrl"] for item in nile_items + cedar_items})
    assert {item["method"]: item for item in nile_items}["instapay"]["instapayAddress"] == "nile-table@instapay"
    assert {item["method"]: item for item in cedar_items}["instapay"]["instapayAddress"] == "cedar-grill@instapay"
    assert {item["method"]: item for item in jewel_items}["instapay"]["instapayAddress"] == "golden-jewel@instapay"


async def test_a_transfer_is_never_confirmed_from_the_customer_side(client):
    customer = await session()
    _, booking, attempt = await book_and_choose_transfer(client, customer, 390)
    path = f"/r/nile-table/v1/reservations/{booking['id']}"
    submitted = await claim(client, customer, booking["id"], attempt["id"], "TRX" + uuid4().hex[:12].upper())
    assert submitted.status_code == 201, submitted.text

    view = await client.get(path, headers=headers(customer))
    assert view.json()["status"] == "awaiting_review"
    assert view.json()["depositTransfer"]["status"] == "awaiting_review"

    # `confirmed` is not a status a customer may set on their own reservation.
    patch = await client.patch(path, json={"status": "confirmed"}, headers=headers(customer))
    assert patch.status_code == 400, patch.text
    assert patch.json()["error"]["code"] == "INVALID_REQUEST"

    # Nor can they start a second deposit attempt to move the state along.
    second = await client.post(
        path + "/payments", json={"purpose": "deposit", "method": "transfer"}, headers=headers(customer, uuid4()),
    )
    assert second.status_code == 409, second.text
    assert second.json()["error"]["code"] == "PAYMENT_EXISTS"

    # And the review queue itself is not theirs to read.
    queue = await client.get("/r/nile-table/v1/transfers", headers=headers(customer))
    assert queue.status_code == 403, queue.text
    assert queue.json()["error"]["code"] == "FORBIDDEN"
