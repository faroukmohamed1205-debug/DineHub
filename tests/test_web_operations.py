"""Read/write sequences used by the web branch editor."""
from uuid import uuid4

import pytest

from test_management import BASE, ROOT, client
from test_tenancy import NILE, NILE_BRANCH, auth, staff_token


@pytest.mark.asyncio
async def test_dashboard_edits_refresh_branch_and_category_revisions(client):
    token = auth((await staff_token(NILE, NILE_BRANCH, "manager"))[0])
    listed = (await client.get(BASE + "?limit=100", headers=token)).json()["items"]
    assert [b["id"] for b in listed] == [NILE_BRANCH]
    path = BASE + "/" + NILE_BRANCH
    config = (await client.get(path, headers=token)).json()
    label = uuid4().hex
    table = {"label": label, "capacity": 3, "mood": "quiet"}
    change = {"revision": config["revision"], "table": table}
    saved = await client.patch(path, headers=token, json=change)
    assert saved.status_code == 200
    assert (await client.patch(path, headers=token, json=change)).status_code == 409
    assert (await client.get(path, headers=token)).json()["revision"] == saved.json()["revision"]
    slug = "web-" + label
    url = ROOT + "/menu/" + NILE_BRANCH + "/categories/" + slug
    payload = dict(nameAr="مشروبات", nameEn="Drinks", sortOrder=5, section="drinks")
    assert (await client.put(url, headers=token, json=payload)).status_code == 200
    categories = (await client.get(ROOT + "/branches/" + NILE_BRANCH + "/categories")).json()
    row = next(c for c in categories["items"] if c["slug"] == slug)
    payload.update(revision=row["revision"], sortOrder=7)
    assert (await client.put(url, headers=token, json=payload)).status_code == 200
    assert (await client.put(url, headers=token, json=payload)).status_code == 409
