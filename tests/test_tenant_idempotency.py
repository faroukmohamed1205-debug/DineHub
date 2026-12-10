import asyncio
import hashlib
import hmac
import json
import secrets
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from uuid import UUID, uuid4

import asyncpg
import httpx
import pytest
import pytest_asyncio

from backend import main, worker
from backend.payments import queue_wallet
from test_postgres_runtime_role import run_sql
from test_tenancy import CEDAR, CEDAR_BRANCH, NILE, NILE_BRANCH, auth, guest_token, staff_token

pytestmark = pytest.mark.asyncio
TENANTS = [("nile-table", NILE, NILE_BRANCH), ("cedar-grill", CEDAR, CEDAR_BRANCH)]


@pytest_asyncio.fixture
async def deployment(monkeypatch):
    monkeypatch.delenv("DATABASE_URL", raising=False)
    admin = await asyncpg.connect()
    name = f"tenant_keys_{uuid4().hex}"
    password, migrator_password, secret = (secrets.token_hex(24) for _ in range(3))
    await admin.execute(f'CREATE DATABASE "{name}"')
    try:
        run_sql(name, "db/postgres-roles.sql")
        await admin.execute(f"ALTER ROLE dinehub_api PASSWORD '{password}'")
        await admin.execute(f"ALTER ROLE dinehub_migration PASSWORD '{migrator_password}'")
        run_sql(name, "db/schema.sql")
        run_sql(name, "db/seed.sql")
        run_sql(name, "db/postgres-access.sql")
        db = await asyncpg.connect(database=name)
        try:
            main.app.state.db = db
            staff = {slug: (await staff_token(tenant, branch, "manager"))[0]
                     for slug, tenant, branch in TENANTS}
            async def no_worker(_app):
                pass

            monkeypatch.setattr(main, "background", no_worker)
            monkeypatch.setenv("WALLET_WEBHOOK_SECRET", secret)

            @asynccontextmanager
            async def api():
                with monkeypatch.context() as config:
                    config.setenv("PGDATABASE", name)
                    config.setenv("PGUSER", "dinehub_api")
                    config.setenv("PGPASSWORD", password)
                    async with main.app.router.lifespan_context(main.app):
                        assert await main.app.state.db.fetchval("SELECT session_user") == "dinehub_api"
                        async with httpx.AsyncClient(
                            transport=httpx.ASGITransport(app=main.app, raise_app_exceptions=False),
                            base_url="http://test",
                        ) as client:
                            yield client

            yield SimpleNamespace(api=api, db=db, name=name, staff=staff,
                                  secret=secret, migrator_password=migrator_password)
        finally:
            await db.close()
    finally:
        await admin.execute(f'DROP DATABASE "{name}" WITH (FORCE)')
        await admin.close()


async def table(db, tenant, branch):
    return str(await db.fetchval(
        """INSERT INTO tables(tenant_id,branch_id,label,capacity,mood)
           VALUES($1,$2,$3,4,'quiet') RETURNING id""",
        UUID(tenant), UUID(branch), f"Key {uuid4().hex[:12]}",
    ))


async def move_fixture(client, deployment, slug, tenant, branch):
    source = await table(deployment.db, tenant, branch)
    destination = await table(deployment.db, tenant, branch)
    token = deployment.staff[slug]
    seated = await client.post(
        f"/r/{slug}/v1/reservations/walk-in",
        json={"tableId": source, "partySize": 2, "durationMinutes": 30},
        headers=auth(token, uuid4()),
    )
    assert seated.status_code == 201, seated.text
    return (f"/r/{slug}/v1/tables/{source}/move",
            {"reservationId": seated.json()["id"], "destinationTableId": destination}, token)


async def wallet_fixture(client, deployment, monkeypatch, slug, tenant, branch, event_id):
    target = await table(deployment.db, tenant, branch)
    main.app.state.jwks = SimpleNamespace()
    with monkeypatch.context() as identities:
        guest, _ = await guest_token(client, identities, slug)
    booking = await client.post(
        f"/r/{slug}/v1/reservations",
        json={"tableId": target, "partySize": 2,
              "slot": {"startAt": (datetime.now(UTC) + timedelta(hours=1)).isoformat()}},
        headers=auth(guest, uuid4()),
    )
    assert booking.status_code == 201, booking.text
    attempt = await client.post(
        f"/r/{slug}/v1/reservations/{booking.json()['id']}/payments",
        json={"purpose": "deposit", "method": "wallet"}, headers=auth(guest, uuid4()),
    )
    assert attempt.status_code == 201, attempt.text
    return {"eventId": event_id, "paymentId": attempt.json()["id"],
            "providerReference": attempt.json()["id"], "status": "paid",
            "amountPiastres": attempt.json()["amountPiastres"]}


async def signed_event(client, secret, slug, event):
    raw = json.dumps(event).encode()
    stamp = str(int(datetime.now(UTC).timestamp()))
    signature = hmac.new(secret.encode(), stamp.encode() + b"." + raw, hashlib.sha256).hexdigest()
    return await client.post(f"/r/{slug}/v1/webhooks/wallet", content=raw, headers={
        "X-DineHub-Timestamp": stamp, "X-DineHub-Signature": signature, "Content-Type": "application/json",
    })


async def concurrent_twice(request):
    barrier = asyncio.Barrier(2)

    async def send():
        await barrier.wait()
        return await request()

    return await asyncio.gather(send(), send())


async def payment_state(db, event):
    return await db.fetchrow(
        """SELECT p.status::text AS status,p.amount_piastres,p.refunded_piastres,
                  p.amount_piastres-p.refunded_piastres AS net,p.xmin::text AS payment_version,
                  r.status::text AS booking_status,r.xmin::text AS booking_version
           FROM payments p JOIN reservations r ON r.tenant_id=p.tenant_id AND r.id=p.reservation_id
           WHERE p.id=$1""",
        UUID(event["paymentId"]),
    )


async def test_same_staff_key_is_independent_per_tenant(deployment):
    key = uuid4()
    async with deployment.api() as client:
        for tenant in TENANTS:
            path, body, token = await move_fixture(client, deployment, *tenant)

            async def send():
                return await client.post(path, json=body, headers=auth(token, key))

            first, duplicate = await concurrent_twice(send)
            assert first.status_code == duplicate.status_code == 200, [first.text, duplicate.text]
            assert first.json() == duplicate.json() == (await send()).json()
            assert first.json()["tableId"] == body["destinationTableId"]
            changed = {**body, "destinationTableId": await table(deployment.db, *tenant[1:])}
            conflict = await client.post(path, json=changed, headers=auth(token, key))
            assert conflict.status_code == 409 and conflict.json()["error"]["code"] == "IDEMPOTENCY_CONFLICT"
            assert str(await deployment.db.fetchval("SELECT table_id FROM reservations WHERE id=$1",
                                                    UUID(body["reservationId"]))) == body["destinationTableId"]
    assert await deployment.db.fetchval("SELECT count(*) FROM reservation_staff_actions WHERE idempotency_key=$1", key) == 2


async def test_same_wallet_event_id_is_independent_per_tenant(deployment, monkeypatch):
    event_id = str(uuid4())
    async with deployment.api() as client:
        for tenant in TENANTS:
            slug = tenant[0]
            event = await wallet_fixture(client, deployment, monkeypatch, *tenant, event_id)

            async def send():
                return await signed_event(client, deployment.secret, slug, event)

            bad_signature = await signed_event(client, secrets.token_hex(24), slug, event)
            assert bad_signature.status_code == 401
            other_slug = next(name for name, _, _ in TENANTS if name != slug)
            foreign = await signed_event(client, deployment.secret, other_slug, event)
            assert foreign.status_code == 409 and foreign.json()["error"]["code"] == "PAYMENT_MISMATCH"
            assert (await payment_state(deployment.db, event))["status"] == "pending"

            first, duplicate = await concurrent_twice(send)
            assert first.status_code == duplicate.status_code == 204, [first.text, duplicate.text]
            state = await payment_state(deployment.db, event)
            assert (state["status"], state["booking_status"], state["net"], state["refunded_piastres"]) == (
                "paid", "confirmed", event["amountPiastres"], 0,
            )
            assert (await send()).status_code == 204
            conflict = await signed_event(client, deployment.secret, slug, {**event, "status": "failed"})
            assert conflict.status_code == 409 and conflict.json()["error"]["code"] == "PAYMENT_MISMATCH"
            assert await payment_state(deployment.db, event) == state
    assert await deployment.db.fetchval("SELECT count(*) FROM wallet_events WHERE id=$1", event_id) == 2


async def test_upgrade_preserves_legacy_replays_and_scopes_reconciliation(deployment, monkeypatch):
    db = deployment.db
    event_id = str(uuid4())
    staff_key = uuid4()
    async with deployment.api() as client:
        before = await wallet_fixture(client, deployment, monkeypatch, *TENANTS[0], event_id)
        assert (await signed_event(client, deployment.secret, TENANTS[0][0], before)).status_code == 204
        path, body, token = await move_fixture(client, deployment, *TENANTS[0])
        assert (await client.post(path, json=body, headers=auth(token, staff_key))).status_code == 200

    before_state = await payment_state(db, before)
    before_hash = await db.fetchval("SELECT payload_hash FROM wallet_events WHERE id=$1", event_id)
    before_action = await db.fetchrow(
        "SELECT tenant_id,id,request_hash FROM reservation_staff_actions WHERE idempotency_key=$1", staff_key,
    )
    before_move = await db.fetchval("SELECT xmin::text FROM reservations WHERE id=$1", UUID(body["reservationId"]))
    # Recreate the old indexes over populated tables. The rows and fingerprints
    # have the same layout on both versions, and only the indexes are replaced.
    await db.execute("""
        ALTER TABLE reservation_staff_actions DROP CONSTRAINT reservation_staff_actions_pkey,
            ADD PRIMARY KEY (idempotency_key);
        ALTER TABLE wallet_events DROP CONSTRAINT wallet_events_pkey, ADD PRIMARY KEY (id);
    """)
    for _ in range(2):
        run_sql(deployment.name, "db/migrations/tenant-scoped-idempotency.sql",
                user="dinehub_migration", password=deployment.migrator_password)

    async with deployment.api() as client:
        assert (await signed_event(client, deployment.secret, TENANTS[0][0], before)).status_code == 204
        assert (await client.post(path, json=body, headers=auth(token, staff_key))).status_code == 200
        assert await payment_state(db, before) == before_state
        assert await db.fetchval("SELECT xmin::text FROM reservations WHERE id=$1", UUID(body["reservationId"])) == before_move
        assert await db.fetchrow(
            "SELECT tenant_id,id,request_hash FROM reservation_staff_actions WHERE idempotency_key=$1", staff_key,
        ) == before_action
        assert await db.fetchval("SELECT payload_hash FROM wallet_events WHERE id=$1", event_id) == before_hash

        # Tenant B polls the adapter for an event with A's already-recorded ID.
        slug = TENANTS[1][0]
        event = await wallet_fixture(client, deployment, monkeypatch, *TENANTS[1], event_id)
        attempt = UUID(event["paymentId"])
        tenant = await main.app.state.tenants.by_slug(slug)
        repo = main.app.state.repo_for(tenant)
        async with repo.scoped() as conn:
            await conn.execute("DELETE FROM wallet_actions WHERE payment_id=$1 AND action='create'", attempt)
            await queue_wallet(conn, attempt, "reconcile", event["amountPiastres"])

        def adapter(request):
            assert request.url.path == f"/payments/{attempt}/reconcile"
            return httpx.Response(200, json={"event": event})

        async with httpx.AsyncClient(transport=httpx.MockTransport(adapter)) as wallet:
            await worker.wallet_work(main.app, wallet, "https://wallet.example.test", repo)

        reconciled = await payment_state(db, event)
        assert (reconciled["status"], reconciled["booking_status"], reconciled["net"]) == (
            "paid", "confirmed", event["amountPiastres"],
        )
        assert (await signed_event(client, deployment.secret, slug, event)).status_code == 204
        assert await payment_state(db, event) == reconciled
        assert await payment_state(db, before) == before_state
        assert not await db.fetchval("SELECT EXISTS(SELECT FROM wallet_actions WHERE payment_id=$1)", attempt)
        assert await db.fetchval("SELECT count(*) FROM wallet_events WHERE id=$1", event_id) == 2
