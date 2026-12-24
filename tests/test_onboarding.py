import asyncio
import os
import secrets
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import asyncpg
import httpx
import pytest

from backend.bootstrap_admin import initialize
from backend.main import app
from test_postgres_runtime_role import run_sql
from test_tenancy import auth, guest_token


def setup():
    label = {"ar": "اختبار", "en": "Test"}
    tag = dict(label, slug="sample")
    return dict(
        profile=dict(
            name=label,
            city=label,
            area=tag,
            cuisine=tag,
            description=label,
            priceRange=2,
            logoUrl="https://example.org/logo",
            coverUrl="https://example.org/cover",
        ),
        contact="Example",
        ownerEmail="owner@example.org",
        managerEmail="manager@example.org",
        timeZone="Africa/Cairo",
        branchName="Test",
        branchAddress="Fixture",
        address="Fixture",
        serviceHours={"days": [{"opensAt": "00:00", "closesAt": "00:00"}] * 7},
        durationMinutes=60,
        capacity=4,
        cancellationNoticeMinutes=10,
        tables=[dict(label="A", capacity=4, mood="quiet")],
        menu=[dict(name="Example", nameAr="مثال", pricePiastres=3000)],
        depositPiastres=1000,
        payment=dict(
            method="instapay",
            destination="fixture@example.org",
            accountLabel="Fixture",
            qrImageUrl="https://example.org/qr",
        ),
    )


@pytest.mark.asyncio
async def test_clean_onboarding(monkeypatch):
    assert os.getenv("PGDATABASE")
    admin = await asyncpg.connect()
    name = "onboarding_" + uuid4().hex
    await admin.execute(f'CREATE DATABASE "{name}"')
    try:
        run_sql(name, "db/schema.sql")
        monkeypatch.delenv("DATABASE_URL", raising=False)
        monkeypatch.setenv("PGDATABASE", name)
        monkeypatch.setenv("DINEHUB_DIRECTORY", "1")
        monkeypatch.setenv("DINEHUB_ACCOUNTS", "1")
        async with app.router.lifespan_context(app):
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app, client=("192.0.2.71", 9000)), base_url="http://test"
            ) as client:
                await lifecycle(client, monkeypatch)
    finally:
        await admin.execute(f'DROP DATABASE "{name}" WITH (FORCE)')
        await admin.close()


async def lifecycle(client, monkeypatch):
    base = "/r/admin/v1"
    assert await app.state.db.fetchval("SELECT count(*) FROM active_tenant_directory") == 0
    assert await app.state.db.fetchval("SELECT count(*) FROM restaurants") == 0
    assert (await client.get(base + "/restaurants")).status_code == 404
    url = base + "/platform/onboarding"
    secret = secrets.token_urlsafe(24)
    email = "admin@example.org"
    async with app.state.db.acquire() as db:
        await initialize(db, email, secret)
        with pytest.raises(RuntimeError):
            await initialize(db, email, secret)
    login = await client.post(base + "/auth/login", json=dict(email=email, password=secret, scope="platform"))
    headers = auth(login.json()["accessToken"])
    assert (await client.get(url)).status_code == 401
    for slug in ("fixture-a", "fixture-b"):
        response = await client.post(url, json={"slug": slug}, headers=headers)
        assert response.status_code == 201, response.text
        assert (await client.post(url, json={"slug": slug}, headers=headers)).status_code == 409
        path = url + "/" + response.json()["id"]

        async def change(action, revision, **kwargs):
            return await client.patch(
                path, headers=headers, json=dict(action=action, revision=revision, **kwargs)
            )

        assert (await change("submit", 1)).status_code == 400
        responses = await asyncio.gather(*(change("save", 1, payload=setup()) for _ in range(2)))
        assert sorted(r.status_code for r in responses) == [200, 409]
        assert (await client.get(path, headers=headers)).json()["payload"] == setup()
        for revision, action in enumerate(["submit", "reject", "reopen", "submit"], 2):
            result = await change(action, revision)
            assert result.status_code == 200, result.text
            assert (await client.get(base + "/directory/restaurants/" + slug)).status_code == 404
        assert (await change("approve", 6)).status_code == 409
        assert (await change("approveDestination", 6)).status_code == 200
        assert (await change("approve", 7)).status_code == 200
        result = await change("activate", 8)
        assert result.status_code == 200, result.text
        venue = f"/r/{slug}/v1"

        async def redeem(result):
            token = result.json()["invitations"][-1]["link"].split("#token=")[1]
            return await client.post(venue + "/activation", json=dict(token=token, password=secret))

        await change("revoke", 9)
        assert (await redeem(result)).status_code == 401
        expired = await change("reissue", 10)
        await app.state.db.execute("UPDATE staff SET activation_expires=now() WHERE password_hash IS NULL")
        assert (await redeem(expired)).status_code == 401
        fresh = await change("reissue", 11)
        assert sorted(r.status_code for r in await asyncio.gather(redeem(fresh), redeem(fresh))) == [204, 401]
        signed = await client.post(
            venue + "/auth/login", json=dict(email=setup()["managerEmail"], password=secret)
        )
        assert signed.status_code == 201, signed.text
        assert (
            await client.get(venue + "/platform/onboarding", headers=auth(signed.json()["accessToken"]))
        ).status_code == 403
        # Publication uses a fresh platform login in the venue context.
        scoped = await client.post(venue + "/auth/login", json=dict(email=email, password=secret, scope="platform"))
        operator = auth(scoped.json()["accessToken"])
        branches = venue + "/management/branches"
        assert (await client.get(branches, headers=headers)).status_code == 403
        branch = (await client.get(branches, headers=operator)).json()["items"][0]
        resource = branches + "/" + branch["id"]
        for published in (False, True):
            current = (await client.get(resource, headers=operator)).json()
            assert current["published"] is not published
            change_visibility = dict(revision=current["revision"], published=published)
            saved = await client.patch(resource, headers=operator, json=change_visibility)
            assert saved.status_code == 200, saved.text
            assert (await client.patch(resource, headers=operator, json=change_visibility)).status_code == 409
        listing = await client.get(base + "/directory/restaurants/" + slug)
        assert listing.status_code == 200, listing.text
        assert "fixture@example.org" in (await client.get(venue + "/deposit-methods")).text
        monkeypatch.setitem(app.state._state, "jwks", None)
        with monkeypatch.context() as identity:
            guest, _ = await guest_token(client, identity, slug)
        if slug == "fixture-a":
            credentials = dict(email="Person@example.org", password=secrets.token_urlsafe(20))
            member = venue + "/member/"
            assert (await client.post(member+"signup", json=dict(credentials, password="short"))).status_code == 400
            created = await client.post(member+"signup", json=credentials)
            assert created.status_code == 201, created.text
            credentials["email"] = "person@example.org"
            assert (await client.post(member+"signup", json=credentials)).status_code == 401
            assert (await client.post(member+"signin", json=dict(credentials, password=secret))).status_code == 401
            result = await client.post(member+"signin", json=credentials)
            assert result.status_code == 200, result.text
            ticket = dict(ticket=result.json()["ticket"])
            assert (await client.post(member+"profile", json=ticket)).json()["phoneVerified"] is False
            assert (await client.get(url, headers=auth(ticket["ticket"]))).status_code in (401, 403)
            assert (await client.post(member+"logout", json=ticket)).status_code == 200
            assert (await client.post(member+"profile", json=ticket)).status_code == 401
            mailbox = []
            for setting in ("SMTP_HOST", "SMTP_FROM", "SMTP_USER", "SMTP_PASSWORD"):
                monkeypatch.setenv(setting, "test")
            monkeypatch.setattr("backend.email_members.deliver", lambda _, code: mailbox.append(code))
            previous = {"ticket": created.json()["ticket"]}
            assert (await client.post(member+"link", headers=auth(guest), json=previous)).status_code == 401
            assert (await client.post(member+"code", json={"email":credentials["email"]})).status_code == 200
            updated = dict(credentials, password=secrets.token_urlsafe(20))
            proof = dict(updated, code=mailbox[0])
            assert (await client.post(member+"verify-code", json=proof)).status_code == 200
            assert (await client.post(member+"verify-code", json=proof)).status_code == 401
            assert (await client.post(member+"profile", json=previous)).status_code == 401
            assert (await client.post(member+"signin", json=credentials)).status_code == 401
            fresh = await client.post(member+"signin", json=updated)
            linked = {"ticket":fresh.json()["ticket"]}
            assert (await client.post(member+"link", headers=auth(guest), json=linked)).status_code == 200
            assert (await client.post(member+"profile", json=linked)).json()["phoneVerified"]
            stats = (await client.get(url, headers=headers)).json()["members"]
            assert stats["recent"] == stats["total"] == 1 and stats["latest"]
        start = datetime.now(UTC).replace(hour=10) + timedelta(days=2)
        available = await client.get(
            venue + "/branches/" + listing.json()["branchId"] + "/availability",
            params=dict(
                startAt=start.isoformat(), endAt=(start + timedelta(hours=1)).isoformat(), partySize=2
            ),
        )
        table = available.json()["items"][0]["id"]
        body = dict(tableId=table, partySize=2, slot=dict(startAt=start.isoformat()))
        held = await client.post(venue + "/reservations", headers=auth(guest, uuid4()), json=body)
        assert held.status_code == 201, held.text
        assert (await change("suspend", 12)).status_code == 200
        assert (await client.get(base + "/directory/restaurants/" + slug)).status_code == 404
        assert (
            await client.post(venue + "/reservations", headers=auth(guest, uuid4()), json=body)
        ).status_code == 404
        assert (await change("resume", 13)).status_code == 200
    assert (
        await app.state.db.fetchval(
            "SELECT count(*) FROM audit_events WHERE action='onboarding.approveDestination'"
        )
        == 2
    )
