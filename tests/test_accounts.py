from datetime import UTC, datetime, timedelta
import secrets
from uuid import UUID, uuid4

import httpx
import pytest_asyncio
import pytest
from backend.main import app
from backend.accounts import backfill_batch
from backend import customers
from test_postgres_runtime_role import pay_and_order
from test_tenancy import auth, staff_token, NILE, NILE_BRANCH, NILE_TABLE, CEDAR_TABLE

pytestmark = pytest.mark.asyncio


@pytest_asyncio.fixture
async def client():
    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app, client=("192.0.2.30", 1234))
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as http:
            yield http


def phone():
    return "+201" + f"{secrets.randbelow(10**9):09d}"


async def login(client, monkeypatch, slug, number, verified=True):
    async def proof(*args):
        return {"kind": "customer", "phone_number_verified": verified, "phone_number": number}
    monkeypatch.setattr("backend.reservations.verify_identity", proof)
    response = await client.post(f"/r/{slug}/v1/sessions", json={"identityToken": "fixture"})
    if not verified:
        assert response.status_code == 401
        return
    assert response.status_code == 201, response.text
    return response.json()["sessionToken"]


async def test_verified_history_and_erasure(client, monkeypatch):
    number = phone()
    base = "/r/nile-table/v1/me"
    legacy = await login(client, monkeypatch, "nile-table", number)
    assert (await client.get(base, headers=auth(legacy))).status_code == 404
    monkeypatch.setenv("DINEHUB_ACCOUNTS", "1")
    await login(client, monkeypatch, "nile-table", number, False)
    assert (await client.get(base, headers=auth(legacy))).status_code == 401
    tokens, bookings = {}, []
    for slug, table in [("nile-table", NILE_TABLE), ("cedar-grill", CEDAR_TABLE)]:
        token = tokens[slug] = await login(client, monkeypatch, slug, number)
        new_table = await app.state.db.fetchval("""
            INSERT INTO tables(tenant_id,branch_id,label,capacity,mood)
            SELECT tenant_id,branch_id,$2,capacity,mood FROM tables WHERE id=$1 RETURNING id
        """, UUID(table), str(uuid4()))
        result = await client.post(f"/r/{slug}/v1/reservations", headers=auth(token, uuid4()), json={
            "tableId": str(new_table), "partySize": 1,
            "slot": {"startAt": (datetime.now(UTC)+timedelta(days=7)).isoformat()}})
        assert result.status_code == 201, result.text
        bookings.append(UUID(result.json()["id"]))
    headers = auth(tokens["nile-table"])
    profile = await client.patch(base, headers=headers, json={"name": "نور", "locale": "en"})
    assert profile.status_code == 200, profile.text
    account = UUID(profile.json()["id"])
    assert profile.json()["phone"] == number
    assert (await client.get(base, headers=auth(legacy))).status_code == 401
    assert (await client.get("/r/nile-table/v1/reservations", headers=auth(legacy))).status_code == 200
    assert (await client.get("/r/cedar-grill/v1/me", headers=auth(tokens["cedar-grill"]))).json() == profile.json()
    assert await app.state.db.fetchval("SELECT count(*) FROM customers WHERE account_id=$1", account) == 2
    assert number.encode() not in await app.state.db.fetchval("SELECT phone_enc FROM customer_accounts WHERE id=$1", account)
    history = await client.get(base+"/bookings", headers=headers)
    assert {UUID(item["id"]) for item in history.json()["items"]} == set(bookings)
    assert (await client.get(base+"/bookings?pageSize=1", headers=headers)).json()["total"] == 2
    stranger = auth(await login(client, monkeypatch, "nile-table", phone()))
    assert (await client.get(base+"/bookings", headers=stranger)).json()["total"] == 0
    staff, _ = await staff_token(NILE, NILE_BRANCH, "manager")
    assert (await client.get(base+"/bookings", headers=auth(staff))).status_code == 403
    path = f"/r/nile-table/v1/reservations/{bookings[0]}"
    order = await pay_and_order(client, tokens["nile-table"], path, staff)
    assert (await client.get(base+"/orders", headers=headers)).json()["items"][0]["id"] == order
    assert (await client.get(base+"/orders", headers=stranger)).json()["total"] == 0
    await app.state.db.execute("UPDATE orders SET status='preparing' WHERE id=$1", UUID(order))
    assert (await client.delete(base+"/account", headers=headers)).status_code == 409
    assert (await client.get(base, headers=headers)).status_code == 200
    await app.state.db.execute("UPDATE orders SET status='placed' WHERE id=$1", UUID(order))
    assert (await client.post(base+"/favorites", headers=headers, json={"restaurantId": str(uuid4())})).status_code == 404
    deleted = await client.delete(base+"/account", headers=headers)
    assert deleted.status_code == 204, deleted.text
    for slug, token in tokens.items():
        assert (await client.get(f"/r/{slug}/v1/me", headers=auth(token))).status_code == 401
    assert await app.state.db.fetchval("""
        SELECT count(*) FROM reservations r JOIN customers c ON c.id=r.customer_id
        WHERE r.id=ANY($1) AND r.status='cancelled' AND c.phone_enc IS NULL AND c.account_id IS NULL
    """, bookings) == 2
    assert await app.state.db.fetchval("SELECT deleted_at IS NOT NULL AND phone_digest IS NULL FROM customer_accounts WHERE id=$1", account)
    assert await app.state.db.fetchval("SELECT status FROM orders WHERE id=$1", UUID(order)) == "cancelled"
    assert await app.state.db.fetchval("SELECT status FROM payments WHERE reservation_id=$1", bookings[0]) == "refunded"
    fresh = auth(await login(client, monkeypatch, "nile-table", number))
    assert (await client.get(base+"/bookings", headers=fresh)).json()["total"] == 0


async def test_backfill_requires_evidence_and_resumes(client):
    tenant = await app.state.tenants.by_slug("nile-table")
    async with app.state.repo_for(tenant).scoped() as db:
        ids = [await customers.ensure(db, phone()) for _ in range(3)]
        await db.execute("UPDATE customers SET verified_at=now() WHERE id=ANY($1)", ids[:2])
    async with app.state.db.acquire() as db:
        assert await backfill_batch(db, tenant.id, 1) == 1
        assert await backfill_batch(db, tenant.id, 1) == 1
        assert await backfill_batch(db, tenant.id) == 0
        assert await db.fetchval("SELECT account_id FROM customers WHERE id=$1", ids[2]) is None


async def test_favorites_are_personal_and_filtered(client, monkeypatch):
    monkeypatch.setenv("DINEHUB_ACCOUNTS", "1")
    monkeypatch.setenv("DINEHUB_DIRECTORY", "1")
    url = "/r/nile-table/v1/me/favorites"
    owner = auth(await login(client, monkeypatch, "nile-table", phone()))
    other = auth(await login(client, monkeypatch, "nile-table", phone()))
    rid = await app.state.db.fetchval("SELECT id FROM restaurants WHERE tenant_id=$1 LIMIT 1", UUID(NILE))
    visible = [{"restaurantId": rid, "slug": "nile-table"}]

    async def listings(db):
        return visible

    # Starlette State stores dynamic attributes in a mapping. Patching the
    # attribute directly can delete a previously registered provider on undo.
    original = getattr(app.state, "directory_listings", None)
    with monkeypatch.context() as patch:
        patch.setitem(app.state._state, "directory_listings", listings)
        await check_favorites(client, owner, other, rid, visible, url)
    assert getattr(app.state, "directory_listings", None) is original


async def check_favorites(client, owner, other, rid, visible, url):
    for _ in range(2):
        response = await client.post(url, json={"restaurantId": str(rid)}, headers=owner)
        assert response.status_code == 200, response.text
    assert (await client.get(url, headers=owner)).json()["total"] == 1
    assert (await client.get(url, headers=other)).json()["total"] == 0
    visible.clear()
    assert (await client.get(url, headers=owner)).json()["total"] == 0
    assert (await client.post(url, json={"restaurantId": str(rid)}, headers=owner)).status_code == 404
    assert (await client.delete(f"{url}/{rid}", headers=owner)).status_code == 204
    assert await app.state.db.fetchval("SELECT count(*) FROM customer_favorites WHERE restaurant_id=$1", rid) == 0
