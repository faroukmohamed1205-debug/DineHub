import asyncio
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import asyncpg
import httpx
import pytest
import pytest_asyncio

from backend.main import app
from test_tenancy import auth, guest_token, staff_token, JEWEL, JEWEL_BRANCH, NILE, NILE_BRANCH

pytestmark = pytest.mark.asyncio
COFFEE = "42000000-0000-4000-8000-000000000094"


@pytest_asyncio.fixture
async def client():
    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app, client=("192.0.2.73", 8000))
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as http:
            yield http


async def paid(client, monkeypatch, slug, tenant, branch):
    url = f"/r/{slug}/v1"
    guest, _ = await guest_token(client, monkeypatch, slug)
    manager, _ = await staff_token(tenant, branch, "manager")
    table = await app.state.db.fetchval(
        """INSERT INTO tables(tenant_id,branch_id,label,capacity,mood)
        VALUES($1,$2,$3,4,'family') RETURNING id""",
        UUID(tenant),
        UUID(branch),
        str(uuid4()),
    )
    body = dict(
        tableId=str(table),
        partySize=2,
        slot=dict(startAt=(datetime.now(UTC) + timedelta(minutes=8)).isoformat()),
    )
    booking = await client.post(url + "/reservations", headers=auth(guest, uuid4()), json=body)
    assert booking.status_code == 201, booking.text
    path = url + "/reservations/" + booking.json()["id"]
    receipt = await client.post(
        path + "/payments", headers=auth(manager, uuid4()), json=dict(method="cash", purpose="deposit")
    )
    assert receipt.status_code == 201, receipt.text
    return url, path + "/orders", guest, manager


async def test_two_coffees_and_kitchen_line_identity(client, monkeypatch):
    base, path, guest, manager = await paid(client, monkeypatch, "golden-jewel", JEWEL, JEWEL_BRANCH)
    line = dict(menuItemId=COFFEE, quantity=1)
    for extra in (
        {},
        {"unitPricePiastres": 1},
        {"selections": {"size": ["large"]}},
        {"selections": {"size": ["single", "double"]}},
        {"selections": {"size": ["double"], "free": []}},
    ):
        res = await client.post(path, json={"items": [dict(line, **extra)]}, headers=auth(guest, uuid4()))
        assert res.status_code == 400, res.text
    body = {
        "items": [dict(line, selections={"size": [size]}, notes="بدون سكر") for size in ("single", "double")]
    }
    headers = auth(guest, uuid4())
    results = await asyncio.gather(*(client.post(path, json=body, headers=headers) for _ in range(2)))
    assert sorted(r.status_code for r in results) == [200, 201], [r.text for r in results]
    order = results[0].json()
    assert order["id"] == results[1].json()["id"]
    assert order["totalPiastres"] == 9000
    assert sorted(i["lineTotalPiastres"] for i in order["items"]) == [3500, 5500]
    assert len({i["lineId"] for i in order["items"]}) == 2
    assert all(i["nameAr"] and i["notes"] == "بدون سكر" for i in order["items"])
    kitchen, _ = await staff_token(JEWEL, JEWEL_BRANCH, "kitchen")
    ticket = await client.get(base + f"/branches/{JEWEL_BRANCH}/kitchen/orders", headers=auth(kitchen))
    found = next(i for i in ticket.json()["items"] if i["id"] == order["id"])
    assert found["items"] == order["items"]
    assert {i["selectedOptions"][0]["id"] for i in found["items"]} == {"single", "double"}
    route = base + "/orders/" + order["id"] + "/items/"
    for key, status in [(COFFEE, 409), (order["items"][0]["lineId"], 200)]:
        changed = await client.patch(route + key, json={"status": "preparing"}, headers=auth(kitchen))
        assert changed.status_code == status, changed.text
    assert [i["status"] for i in changed.json()["items"]] == ["preparing", "placed"]
    for index, state, expected in [
        (0, "ready", ["ready", "placed"]),
        (1, "preparing", ["ready", "preparing"]),
        (1, "ready", ["ready", "ready"]),
    ]:
        response = await client.patch(route + order["items"][index]["lineId"],
                                      json={"status": state}, headers=auth(kitchen))
        assert response.status_code == 200, response.text
        assert [i["status"] for i in response.json()["items"]] == expected
    with pytest.raises(asyncpg.CheckViolationError):
        await app.state.db.execute("UPDATE order_items SET quantity=3 WHERE order_id=$1", UUID(order["id"]))


async def test_catalogue_changes_do_not_reprice_tickets(client, monkeypatch):
    base, path, guest, manager = await paid(client, monkeypatch, "nile-table", NILE, NILE_BRANCH)
    menu = base + "/menu/" + NILE_BRANCH
    slug = "fixture-" + uuid4().hex
    cat = dict(nameEn="Fixture", nameAr="مثال", section="food", sortOrder=50)
    response = await client.put(menu + "/categories/" + slug, json=cat, headers=auth(manager))
    assert response.status_code == 200, response.text
    assert slug in (await client.get(base + "/branches/" + NILE_BRANCH + "/categories")).text
    item = str(uuid4())
    url = menu + "/items/" + item
    options = [dict(id=str(i), labelAr="مثال", labelEn="Extra", extraPiastres=i * 100) for i in (1, 2)]
    group = dict(
        id="extra", labelAr="مثال", labelEn="Extras", required=False, maxSelections=2, choices=options
    )
    dish = dict(
        categorySlug=slug,
        name="Example",
        nameAr="مثال",
        description="",
        descriptionAr="",
        pricePiastres=500,
        available=True,
        prepMinutes=9,
        choiceGroups=[group],
    )
    response = await client.put(url, json=dish, headers=auth(manager))
    assert response.status_code == 200, response.text
    body = {"items": [dict(menuItemId=item, quantity=2, selections={"extra": ["2", "1"]})]}
    key = auth(guest, uuid4())
    created = await client.post(path, json=body, headers=key)
    assert created.status_code == 201, created.text
    line = created.json()["items"][0]
    assert line["additionalPiastres"] == 300 and line["lineTotalPiastres"] == 1600
    dish.update(
        revision=response.json()["revision"],
        pricePiastres=900,
        name="Changed",
        soldOutUntil=(datetime.now(UTC) + timedelta(hours=1)).isoformat(),
    )
    assert (await client.put(url, json=dish, headers=auth(manager))).status_code == 200
    assert (await client.put(url, json=dish, headers=auth(manager))).status_code == 409
    assert (await client.get(url, headers=auth(manager))).json()["name"] == "Changed"
    assert (await client.post(path, json=body, headers=auth(guest, uuid4()))).status_code == 409
    assert (await client.post(path, json=body, headers=key)).json()["items"] == [line]
    body["items"][0]["quantity"] = 1
    assert (await client.post(path, json=body, headers=key)).status_code == 409
