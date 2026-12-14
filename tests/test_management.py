import asyncio
import secrets
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
import pytest_asyncio
import httpx
from backend.main import app
from backend.security import access_token
from test_tenancy import staff_token, auth, NILE, NILE_BRANCH, CEDAR_BRANCH

pytestmark = pytest.mark.asyncio
ROOT = "/r/nile-table/v1"
BASE = ROOT + "/management/branches"
PATH = BASE + "/" + NILE_BRANCH


async def test_invitation_scope_and_immediate_revocation(client):
    owner = auth((await staff_token(NILE, None, "owner"))[0])
    branch = (await client.get(PATH, headers=owner)).json()
    invite = {
        "revision": branch["revision"],
        "invite": {"role": "manager", "email": f"{uuid4()}@example.org"},
    }
    results = await asyncio.gather(*(client.patch(PATH, headers=owner, json=invite) for _ in range(2)))
    assert sorted(r.status_code for r in results) == [200, 409]
    result = next(r.json() for r in results if r.status_code == 200)
    secret = secrets.token_urlsafe(20)
    body = dict(token=result["token"], password=secret)
    for status in (204, 401):
        assert (await client.post(ROOT + "/staff/accept", json=body)).status_code == status
    login = await client.post(
        ROOT + "/auth/login", json=dict(email=invite["invite"]["email"], password=secret)
    )
    jwt = auth(login.json()["accessToken"])
    assert (await client.get(PATH, headers=jwt)).status_code == 200
    assert (await client.get(BASE + "/" + CEDAR_BRANCH, headers=jwt)).status_code == 404
    assert (await client.get(PATH + "/staff", headers=jwt)).status_code == 403
    assert (await client.patch(PATH, headers=jwt, json=invite)).status_code == 403
    assert (await client.get("/r/cedar-grill/v1/management/branches", headers=jwt)).status_code in (401, 403)
    assert (await client.get(PATH + "/staff", headers=owner)).status_code == 200
    access = {
        "revision": result["revision"],
        "staff": dict(id=result["id"], role="kitchen", branchId=NILE_BRANCH, enabled=False),
    }
    assert (await client.patch(PATH, headers=owner, json=access)).status_code == 200
    assert (await client.get(PATH, headers=jwt)).status_code == 401
    assert (
        await client.post(ROOT + "/auth/refresh", json={"refreshToken": login.json()["refreshToken"]})
    ).status_code == 401
    assert (
        await app.state.db.fetchval(
            "SELECT count(*) FROM audit_events WHERE action='management.staff' AND object->>'id'=$1",
            result["id"],
        )
        == 1
    )


async def test_manage_branch_inventory_and_publication(client, monkeypatch):
    monkeypatch.setenv("DINEHUB_DIRECTORY", "1")
    owner = auth((await staff_token(NILE, None, "owner"))[0])
    platform = await app.state.db.fetchval(
        "INSERT INTO platform_admins(identity_subject) VALUES($1) RETURNING id", str(uuid4())
    )
    operator = auth(access_token(platform, "platform_admin", UUID(NILE), actor_id=platform))
    restaurant = await app.state.db.fetchval(
        "SELECT restaurant_id FROM branches WHERE id=$1", UUID(NILE_BRANCH)
    )
    data = dict(
        name=str(uuid4()),
        address="test",
        timeZone="Africa/Cairo",
        restaurantId=str(restaurant),
        serviceHours={"days": [{"opensAt": "00:00", "closesAt": "00:00"}] * 7},
    )
    res = await client.post(BASE, headers=owner, json=data)
    assert res.status_code == 201, res.text
    path = BASE + "/" + res.json()["id"]
    revision = res.json()["revision"]
    manager = auth((await staff_token(NILE, NILE_BRANCH, "manager"))[0])
    assert (await client.get(path, headers=manager)).status_code == 404

    async def edit(headers=owner, **change):
        nonlocal revision
        res = await client.patch(path, headers=headers, json=dict(revision=revision, **change))
        assert res.status_code == 200, res.text
        revision = res.json()["revision"]
        return res.json()["id"]

    await edit(table=dict(label="X", capacity=3, mood="quiet"))
    await edit(
        item=dict(
            name="Sample",
            nameAr="مثال",
            description="",
            descriptionAr="",
            pricePiastres=100,
            prepMinutes=5,
            available=True,
        )
    )
    assert (await client.get(path + "/menu", headers=owner)).json()["items"][0]["nameAr"] == "مثال"
    await edit(depositPiastres=1000)
    pair = {"ar": "مثال", "en": "Test"}
    tag = dict(pair, slug="fixture")
    try:
        await edit(
            profile=dict(
                name=pair,
                description=pair,
                city=pair,
                cuisine=tag,
                area=tag,
                priceRange=2,
                logoUrl="https://example.org/logo",
                coverUrl="https://example.org/cover",
            )
        )
        await edit(accepting=True)
        assert (
            await client.patch(path, json=dict(revision=revision, published=True), headers=owner)
        ).status_code == 403
        await edit(operator, published=True)
        url = ROOT + "/directory/restaurants/nile-table"
        assert (await client.get(url)).json()["available"]
        await edit(pausedUntil=(datetime.now(UTC) + timedelta(days=1)).isoformat())
        assert not (await client.get(url)).json()["available"]
        await edit(pausedUntil=None)
        await edit(operator, published=False)
        assert (await client.get(url)).status_code == 404
    finally:
        await app.state.db.execute(
            "DELETE FROM directory_profiles WHERE branch_id=$1", UUID(res.json()["id"])
        )


@pytest_asyncio.fixture
async def client():
    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app, client=("192.0.2.72", 9000))
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as http:
            yield http
