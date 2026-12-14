"""Exercise the exact token lifecycle consumed by the staff web client."""
import secrets
from uuid import uuid4

import pytest

from test_management import ROOT, PATH, client
from test_tenancy import NILE, NILE_BRANCH, auth, staff_token


@pytest.mark.asyncio
async def test_web_staff_password_lifecycle(client):
    owner = auth((await staff_token(NILE, None, "owner"))[0])
    email = f"{uuid4()}@example.org"
    password = secrets.token_urlsafe(24)
    revision = (await client.get(PATH, headers=owner)).json()["revision"]
    invitation = await client.patch(PATH, headers=owner, json={
        "revision": revision, "invite": {"email": email, "role": "kitchen"}
    })
    body = {"token": invitation.json()["token"], "password": password}
    for status in (204, 401):
        assert (await client.post(ROOT + "/staff/accept", json=body)).status_code == status
    tokens = (await client.post(ROOT + "/auth/login", json={
        "scope": "staff", "email": email, "password": password
    })).json()
    me = (await client.get(ROOT + "/auth/me", headers=auth(tokens["accessToken"]))).json()
    assert (me["branchId"], me["role"]) == (NILE_BRANCH, "kitchen")
    rotated = (await client.post(ROOT + "/auth/refresh", json={
        "refreshToken": tokens["refreshToken"]
    })).json()
    assert tokens["refreshToken"] != rotated["refreshToken"]
    refresh = {"refreshToken": rotated["refreshToken"]}
    result = await client.post(ROOT + "/auth/logout", headers=auth(rotated["accessToken"]), json=refresh)
    assert result.status_code == 204
    assert (await client.post(ROOT + "/auth/refresh", json=refresh)).status_code == 401
