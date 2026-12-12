import json
from datetime import UTC, datetime
from uuid import UUID

import pytest
import pytest_asyncio

from backend.main import app
from test_tenancy import client, NILE, NILE_BRANCH, CEDAR, CEDAR_BRANCH

ROOT = "/v1/directory"
LIST = ROOT + "/restaurants"
pytestmark = pytest.mark.asyncio


@pytest_asyncio.fixture
async def catalogue(client, monkeypatch):
    db = app.state.db
    assert (await client.get(LIST)).status_code == 404
    monkeypatch.setenv("DINEHUB_DIRECTORY", "1")
    monkeypatch.setattr("backend.directory.now", lambda: datetime(2026, 1, 6, 0, 30, tzinfo=UTC))
    saved = []
    try:
        for i, (tenant, branch) in enumerate([(NILE, NILE_BRANCH), (CEDAR, CEDAR_BRANCH)]):
            branch = UUID(branch)
            saved.append((branch, await db.fetchval("SELECT service_hours FROM branches WHERE id=$1", branch)))
            hours = [{"opensAt": "21:00", "closesAt": "03:00" if i else "01:00"}] + [None]*6
            await db.execute("UPDATE branches SET service_hours=$2 WHERE id=$1", branch, json.dumps(hours))
            pair = {"ar": ["أول", "ثاني"][i], "en": ["Zulu", "Alpha"][i]}
            profile = dict(name=pair, city=pair, description=pair, area=dict(pair, slug=f"area-{i}"),
                           cuisine=dict(pair, slug=f"type-{i}"), priceRange=i+1,
                           logoUrl="https://example.org/logo", coverUrl="https://example.org/cover")
            await db.execute("""
                INSERT INTO directory_profiles(tenant_id,branch_id,published,accepting_reservations,profile)
                VALUES($1,$2,true,$3,$4)
            """, UUID(tenant), branch, bool(i), json.dumps(profile))
        yield client
    finally:
        for branch, hours in saved:
            await db.execute("DELETE FROM directory_profiles WHERE branch_id=$1", branch)
            await db.execute("UPDATE branches SET service_hours=$2 WHERE id=$1", branch, hours)
        await db.execute("UPDATE tenants SET status='active' WHERE id=$1", UUID(CEDAR))


async def test_public_projection_and_filters(catalogue):
    http = catalogue
    page = await http.get(LIST+"?sort=nameEn&pageSize=1")
    assert page.status_code == 200, page.text
    assert page.json()["total"] == 2
    item, = page.json()["items"]
    assert item["slug"] == "cedar-grill" and item["openNow"]
    assert item["rating"] is None and item["coordinates"] is None
    assert "tenantId" not in item and "accountNumber" not in item
    assert (await http.get(LIST+"/cedar-grill")).json() == item
    for params in ({"q": "ثاني"}, {"q": "ALPHA"}, {"openNow": "true"}, {"available": "true"},
                   {"area": "area-1", "cuisine": "type-1", "priceRange": 2},
                   {"sort": "priceRange", "page": 2, "pageSize": 1}):
        assert (await http.get(LIST, params=params)).json()["items"] == [item]
    for path in ("areas", "cuisines"):
        assert (await http.get(f"{ROOT}/{path}")).json()["total"] == 2
    for query in ("priceRange=5", "tenantId=1", "pageSize=101", "sort=rating", "available=yes"):
        assert (await http.get(LIST+"?"+query)).status_code == 400


async def test_hidden_listings_never_reach_detail_or_facets(catalogue):
    db = app.state.db
    assert (await catalogue.get(LIST+"/cedar-grill")).status_code == 200
    await db.execute("UPDATE tenants SET status='suspended' WHERE id=$1", UUID(CEDAR))
    assert (await catalogue.get(LIST+"/cedar-grill")).status_code == 404
    assert (await catalogue.get(ROOT+"/areas")).json()["total"] == 1
    await db.execute("UPDATE directory_profiles SET published=false WHERE tenant_id=$1", UUID(NILE))
    assert (await catalogue.get(LIST)).json()["total"] == 0
    await db.execute("UPDATE directory_profiles SET published=true,profile=profile-'name' WHERE tenant_id=$1", UUID(NILE))
    assert (await catalogue.get(LIST+"/nile-table")).status_code == 404
    assert (await catalogue.get(ROOT+"/cuisines")).json()["items"] == []
