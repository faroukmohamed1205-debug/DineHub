import asyncio
import hashlib
import hmac
import json
import os
import secrets
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import httpx
import pytest
import pytest_asyncio

from backend.core import token_hash
from backend.main import app

pytestmark = pytest.mark.asyncio
BRANCH = "20000000-0000-4000-8000-000000000001"
TABLE = "30000000-0000-4000-8000-000000000001"
MENU = "40000000-0000-4000-8000-000000000001"


@pytest_asyncio.fixture
async def client():
    assert os.getenv("PGDATABASE") or os.getenv("DATABASE_URL"), "Set an isolated seeded test database."
    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as http:
            yield http


async def session(*, staff=False):
    token = secrets.token_urlsafe()
    phone = "+201" + f"{secrets.randbelow(10**9):09d}"
    if staff:
        staff_id = await app.state.db.fetchval(
            """INSERT INTO staff(branch_id,identity_subject,role)
               VALUES($1,$2,'manager') RETURNING id""", UUID(BRANCH), str(uuid4()),
        )
        phone = None
    else:
        staff_id = None
    await app.state.db.execute(
        """INSERT INTO sessions(token_hash,customer_phone,staff_id,expires_at)
           VALUES($1,$2,$3,now()+interval '1 hour')""", token_hash(token), phone, staff_id,
    )
    return token


def headers(token, key=None):
    return {"Authorization": f"Bearer {token}", **({"Idempotency-Key": str(key)} if key else {})}


def booking_body(*, minutes=10):
    # Unique timestamps let concurrent and repeated test runs share a disposable DB.
    start = datetime.now(UTC) + timedelta(minutes=minutes, microseconds=secrets.randbelow(500000))
    return {
        "tableId": TABLE, "partySize": 2,
        "slot": {"startAt": start.isoformat(), "endAt": (start + timedelta(milliseconds=1)).isoformat()},
    }


async def test_concurrent_booking_allows_exactly_one(client):
    body = booking_body()
    tokens = [await session(), await session()]
    keys = [uuid4(), uuid4()]
    ready = asyncio.Barrier(2)

    async def book(index):
        await ready.wait()
        return await client.post("/v1/reservations", json=body, headers=headers(tokens[index], keys[index]))

    responses = await asyncio.gather(book(0), book(1))
    assert sorted(response.status_code for response in responses) == [201, 409], [r.text for r in responses]
    winner = next(index for index, response in enumerate(responses) if response.status_code == 201)
    assert responses[1 - winner].json()["error"]["code"] == "SLOT_UNAVAILABLE"
    payload = responses[winner].json()
    row = await app.state.db.fetchrow("SELECT id,expires_at-created_at AS duration FROM reservations WHERE id=$1", UUID(payload["id"]))
    assert row["duration"] == timedelta(minutes=15)
    hold = f"dinehub:hold:{TABLE}:{payload['slot']['startAt']}:{payload['slot']['endAt']}"
    assert 590 < await app.state.redis.ttl(hold) <= 600

    replay = await client.post("/v1/reservations", json=body, headers=headers(tokens[winner], keys[winner]))
    assert replay.status_code == 200 and replay.json()["id"] == payload["id"]
    other = await client.post("/v1/reservations", json=body, headers=headers(tokens[1 - winner], keys[winner]))
    assert other.status_code == 409 and other.json()["error"]["code"] == "IDEMPOTENCY_CONFLICT"


async def test_cash_booking_through_kitchen_and_checkout(client):
    customer, manager = await session(), await session(staff=True)
    body = booking_body(minutes=8)
    reserved = await client.post("/v1/reservations", json=body, headers=headers(customer, uuid4()))
    assert reserved.status_code == 201, reserved.text
    booking = reserved.json()
    path = f"/v1/reservations/{booking['id']}"
    room = await client.get(f"/v1/branches/{BRANCH}/availability", params={**body["slot"], "partySize": 2})
    assert room.status_code == 200 and TABLE not in {row["id"] for row in room.json()["items"]}
    deposit = await client.post(path + "/payments", json={"purpose": "deposit", "method": "cash"}, headers=headers(manager, uuid4()))
    assert deposit.status_code == 201 and deposit.json()["amountPiastres"] == booking["depositPiastres"], deposit.text
    view = await client.get(path, headers=headers(customer))
    assert view.json()["status"] == "confirmed"

    order = await client.post(path + "/orders", json={"items": [{"menuItemId": MENU, "quantity": 2}]}, headers=headers(customer, uuid4()))
    assert order.status_code == 201 and order.json()["totalPiastres"] == 19000, order.text
    order_path = f"/v1/orders/{order.json()['id']}"
    kitchen = await client.get(f"/v1/branches/{BRANCH}/kitchen/orders", headers=headers(manager))
    assert kitchen.status_code == 200 and order.json()["id"] in {row["id"] for row in kitchen.json()["items"]}
    seated = await client.patch(path, json={"status": "seated"}, headers=headers(manager))
    assert seated.status_code == 200, seated.text
    for status in ("preparing", "ready", "served"):
        step = await client.patch(order_path, json={"status": status}, headers=headers(manager))
        assert step.status_code == 200 and step.json()["status"] == status, step.text
    due = await client.patch(path, json={"status": "completed"}, headers=headers(manager))
    assert due.status_code == 409 and due.json()["error"]["code"] == "BALANCE_DUE"
    balance = await client.post(path + "/payments", json={"purpose": "balance", "method": "cash"}, headers=headers(manager, uuid4()))
    assert balance.status_code == 201 and balance.json()["amountPiastres"] == 14000
    done = await client.patch(path, json={"status": "completed"}, headers=headers(manager))
    assert done.status_code == 200 and done.json()["status"] == "completed"


async def test_signed_wallet_callback_confirms_once(client, monkeypatch):
    secret = secrets.token_hex(32)
    monkeypatch.setenv("WALLET_WEBHOOK_SECRET", secret)
    customer = await session()
    booked = await client.post("/v1/reservations", json=booking_body(minutes=12), headers=headers(customer, uuid4()))
    assert booked.status_code == 201, booked.text
    path = f"/v1/reservations/{booked.json()['id']}"
    payment = await client.post(path + "/payments", json={"purpose": "deposit", "method": "wallet"}, headers=headers(customer, uuid4()))
    assert payment.status_code == 201, payment.text
    attempt = payment.json()
    raw = json.dumps({
        "eventId": str(uuid4()), "paymentId": attempt["id"], "providerReference": attempt["id"],
        "status": "paid", "amountPiastres": attempt["amountPiastres"],
    }).encode()
    timestamp = str(int(datetime.now(UTC).timestamp()))
    digest = hmac.new(secret.encode(), timestamp.encode() + b"." + raw, hashlib.sha256).hexdigest()
    signature = {
        "X-DineHub-Timestamp": timestamp, "X-DineHub-Signature": digest, "Content-Type": "application/json",
    }
    for _ in range(2):
        callback = await client.post("/v1/webhooks/wallet", content=raw, headers=signature)
        assert callback.status_code == 204, callback.text
    assert (await client.get(path, headers=headers(customer))).json()["status"] == "confirmed"
    view = await client.get(f"/v1/payments/{attempt['id']}", headers=headers(customer))
    assert view.json()["status"] == "paid"


async def test_public_pagination_and_strict_inputs(client):
    restaurants = await client.get("/v1/restaurants")
    assert restaurants.status_code == 200 and restaurants.json()["items"][0]["name"] == "Nile Table"
    path = f"/v1/branches/{BRANCH}/menu"
    initial = await client.get(path, params={"limit": 3})
    second = await client.get(path, params={"limit": 3, "cursor": initial.json()["nextCursor"]})
    assert second.status_code == 200 and second.json()["items"][0]["id"] > initial.json()["items"][-1]["id"]
    for invalid_request in (
        await client.get(path + "?limit=1&limit=2"),
        await client.request("GET", path, json={}),
        await client.get(path + "?cursor=bad"),
        await client.post("/v1/sessions", json={"identityToken": "invalid", "extra": "invalid"}),
    ):
        assert invalid_request.status_code == 400 and invalid_request.json()["error"]["code"] == "INVALID_REQUEST"


async def test_capacity_limit_and_background_expiry(client):
    customer = await session()
    results = []
    for minutes in (30, 35, 40, 45):
        response = await client.post(
            "/v1/reservations", json=booking_body(minutes=minutes), headers=headers(customer, uuid4()),
        )
        results.append(response)
    assert [result.status_code for result in results] == [201, 201, 201, 409]
    assert results[-1].json()["error"]["code"] == "ACTIVE_RESERVATION_LIMIT"
    booking_id = UUID(results[0].json()["id"])

    # Backdate only this fixture instead of waiting 15 minutes in the test.
    # This transaction-local setting is supported by the disposable Compose database owner.
    async with app.state.db.acquire() as db, db.transaction():
        await db.execute("SET LOCAL session_replication_role = replica")
        await db.execute(
            """UPDATE reservations SET created_at=now()-interval '16 minutes',
                      expires_at=now()-interval '1 minute' WHERE id=$1""", booking_id,
        )

    async with asyncio.timeout(10):
        while await app.state.db.fetchval("SELECT status FROM reservations WHERE id=$1", booking_id) != "expired":
            await asyncio.sleep(0.1)
    retry = await client.post("/v1/reservations", json=booking_body(minutes=45), headers=headers(customer, uuid4()))
    assert retry.status_code == 201, retry.text


async def test_rsa_identity_sessions_and_revocation(client, monkeypatch):
    from types import SimpleNamespace

    import jwt
    from cryptography.hazmat.primitives.asymmetric import rsa

    issuer, audience = "https://issuer.example", "dinehub-test"
    monkeypatch.setenv("IDENTITY_ISSUER", issuer)
    monkeypatch.setenv("IDENTITY_AUDIENCE", audience)
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    monkeypatch.setattr(app.state, "jwks", SimpleNamespace(
        get_signing_key_from_jwt=lambda _proof: SimpleNamespace(key=key.public_key()),
    ))
    phone = "+201" + f"{secrets.randbelow(10**9):09d}"
    proof = jwt.encode({
        "sub": str(uuid4()), "aud": audience, "iss": issuer,
        "exp": datetime.now(UTC) + timedelta(minutes=5), "kind": "customer",
        "phone_number": phone, "phone_number_verified": True,
    }, key, algorithm="RS256")
    created = await client.post("/v1/sessions", json={"identityToken": proof})
    assert created.status_code == 201, created.text
    assert created.json()["principal"] == {"type": "customer", "phone": phone}
    auth = headers(created.json()["sessionToken"])
    assert (await client.get("/v1/reservations", headers=auth)).status_code == 200
    assert (await client.delete("/v1/sessions/current", headers=auth)).status_code == 204
    revoked = await client.get("/v1/reservations", headers=auth)
    assert revoked.status_code == 401 and revoked.headers["WWW-Authenticate"] == "Bearer"
