"""Integration checks against isolated databases on the CI PostgreSQL server."""
import os
import secrets
import subprocess
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import uuid4

import asyncpg
import httpx
import pytest

from backend.main import app
from test_tenancy import CEDAR, CEDAR_BRANCH, CEDAR_TABLE, NILE, NILE_BRANCH, NILE_TABLE, auth, guest_token, staff_token

ROOT = Path(__file__).resolve().parents[1]
MENU = "40000000-0000-4000-8000-000000000001"
API_USER = "dinehub_api"
MIGRATION_USER = "dinehub_migration"
pytestmark = pytest.mark.asyncio


def run_sql(database, file, *, user=None, password=None, role=None):
    env = {**os.environ, "PGDATABASE": database}
    env.pop("PGOPTIONS", None)
    if user:
        env.update(PGUSER=user, PGPASSWORD=password)
    if role:
        env["PGOPTIONS"] = f"-c role={role}"
    subprocess.run(
        ["psql", "-X", "-q", "-v", "ON_ERROR_STOP=1", "-f", str(ROOT / file)],
        env=env, check=True, timeout=30,
    )


async def book_table(client, monkeypatch, *, days):
    with monkeypatch.context() as identity:
        guest, _ = await guest_token(client, identity)
    reservation = await client.post(
        "/r/nile-table/v1/reservations",
        json={"tableId": NILE_TABLE, "partySize": 2,
              "slot": {"startAt": (datetime.now(UTC) + timedelta(days=days)).isoformat()}},
        headers=auth(guest, uuid4()),
    )
    assert reservation.status_code == 201, reservation.text
    booking = reservation.json()["id"]
    path = f"/r/nile-table/v1/reservations/{booking}"
    return guest, booking, path


async def pay_and_order(client, guest, path, manager):
    paid = await client.post(path + "/payments", json={"purpose": "deposit", "method": "cash"},
                             headers=auth(manager, uuid4()))
    assert paid.status_code == 201, paid.text
    order = await client.post(path + "/orders", json={"items": [{"menuItemId": MENU, "quantity": 2}]},
                              headers=auth(guest, uuid4()))
    assert order.status_code == 201, order.text
    return order.json()["id"]


@pytest.mark.parametrize("upgrade", [False, True], ids=["fresh", "upgrade"])
async def test_production_database_logins(monkeypatch, upgrade):
    if not os.getenv("PGDATABASE"):
        pytest.skip("Requires the isolated CI PostgreSQL server and psql.")
    monkeypatch.delenv("DATABASE_URL", raising=False)
    admin = await asyncpg.connect()
    database = f"runtime_role_test_{uuid4().hex}"
    await admin.execute(f'CREATE DATABASE "{database}"')
    monkeypatch.setenv("PGDATABASE", database)
    api_password = secrets.token_hex(24)
    migration_password = secrets.token_hex(24)

    try:
        if upgrade:
            # Bootstrap the same admin-owned baseline as existing installations
            # and create the data through real API requests before switching logins.
            run_sql(database, "db/schema.sql")
            run_sql(database, "db/seed.sql")
            async with app.router.lifespan_context(app):
                async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
                    guest, booking, path = await book_table(client, monkeypatch, days=3)
                    manager, _ = await staff_token(NILE, NILE_BRANCH, "manager")
                    existing_order = await pay_and_order(client, guest, path, manager)
                await app.state.db.execute("DROP VIEW public.active_tenant_directory")
                assert await app.state.db.fetchval(
                    "SELECT relowner = current_user::regrole FROM pg_class WHERE oid = 'orders'::regclass"
                )

        run_sql(database, "db/postgres-roles.sql")
        # Disposable login credentials and hex-only values. Admin is used here
        # solely for provisioning; subsequent connections authenticate afresh.
        await admin.execute(f"ALTER ROLE {API_USER} PASSWORD '{api_password}'")
        await admin.execute(f"ALTER ROLE {MIGRATION_USER} PASSWORD '{migration_password}'")
        if not upgrade:
            run_sql(database, "db/schema.sql", user=MIGRATION_USER, password=migration_password,
                    role="dinehub_migrator")
            run_sql(database, "db/seed.sql")

        run_sql(database, "db/postgres-access.sql")
        # Simulate the documented temporary grant for rolling back the API.
        # The provisioning rerun must remove it and preserve the existing data.
        rollback_admin = await asyncpg.connect()
        try:
            await rollback_admin.execute("GRANT SELECT (id, slug, name, status) ON tenants TO dinehub_api")
        finally:
            await rollback_admin.close()
        run_sql(database, "db/postgres-roles.sql")
        run_sql(database, "db/postgres-access.sql")

        migration = await asyncpg.connect(user=MIGRATION_USER, password=migration_password)
        try:
            assert await migration.fetchval("SELECT session_user") == MIGRATION_USER
            async with migration.transaction():
                await migration.execute("SET LOCAL ROLE dinehub_migrator")
                await migration.execute("ALTER TABLE orders ADD COLUMN migration_probe integer")
                await migration.execute("ALTER TABLE orders DROP COLUMN migration_probe")
        finally:
            await migration.close()

        fixtures = await asyncpg.connect()
        try:
            app.state.db = fixtures
            manager, _ = await staff_token(NILE, NILE_BRANCH, "manager")
            cedar_manager, _ = await staff_token(CEDAR, CEDAR_BRANCH, "manager")
            foreign_booking = await fixtures.fetchval(
                """INSERT INTO reservations(tenant_id,table_id,party_size,slot,status,
                         idempotency_key,request_hash,deposit_piastres)
                   VALUES($1,$2,2,tstzrange(now()+interval '30 days', now()+interval '30 days 90 minutes'),
                          'seated',$3,sha256('fixture'::bytea),0) RETURNING id""",
                CEDAR, CEDAR_TABLE, uuid4(),
            )
            foreign_order = await fixtures.fetchval(
                """INSERT INTO orders(tenant_id,reservation_id,idempotency_key,request_hash,total_piastres,release_at)
                   VALUES($1,$2,$3,sha256('fixture'::bytea),9000,now()) RETURNING id""",
                CEDAR, foreign_booking, uuid4(),
            )
            await fixtures.execute("INSERT INTO tenants (slug,name,status) VALUES ('hidden-tenant','Hidden','suspended')")
        finally:
            await fixtures.close()

        monkeypatch.setenv("PGUSER", API_USER)
        monkeypatch.setenv("PGPASSWORD", api_password)
        runtime = await asyncpg.connect()
        try:
            assert await runtime.fetchval("SELECT session_user") == API_USER
            assert not await runtime.fetchval(
                """SELECT rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication
                          OR pg_has_role(current_user, 'dinehub_migrator', 'MEMBER')
                          OR pg_has_role(current_user, 'dinehub_app', 'USAGE')
                          OR has_schema_privilege(current_user, 'public', 'CREATE')
                          OR has_database_privilege(current_user, current_database(), 'CREATE,TEMP')
                   FROM pg_roles WHERE rolname = current_user"""
            )
            assert not await runtime.fetchval(
                """SELECT EXISTS (SELECT FROM pg_database WHERE datname=current_database() AND datdba=current_user::regrole)
                    OR EXISTS (SELECT FROM pg_class WHERE relnamespace='public'::regnamespace AND relowner=current_user::regrole)"""
            )
            assert not await runtime.fetchval("SELECT EXISTS (SELECT FROM public.active_tenant_directory WHERE slug='hidden-tenant')")
            for statement in ("SELECT id FROM tenants", "SELECT * FROM reservations",
                              "SET ROLE dinehub_migrator", "SET ROLE dinehub_migration"):
                with pytest.raises(asyncpg.InsufficientPrivilegeError):
                    await runtime.execute(statement)
            for statement in ("ALTER TABLE orders ADD COLUMN blocked integer",
                              "CREATE TABLE public.blocked (id integer)"):
                with pytest.raises(asyncpg.InsufficientPrivilegeError):
                    await runtime.execute(statement)
                async with runtime.transaction():
                    await runtime.execute("SET LOCAL ROLE dinehub_app")
                    with pytest.raises(asyncpg.InsufficientPrivilegeError):
                        await runtime.execute(statement)
        finally:
            await runtime.close()

        async with app.router.lifespan_context(app):
            assert await app.state.db.fetchval("SELECT session_user") == API_USER
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
                assert (await client.get("/health")).json() == {"status": "ok"}
                assert (await client.get("/v1/theme", headers={"Host": "nile-table.example"})).json()["slug"] == "nile-table"
                if upgrade:
                    assert (await client.get(path, headers=auth(guest))).json()["id"] == booking
                    assert (await client.get(f"/r/nile-table/v1/orders/{existing_order}",
                                             headers=auth(guest))).json()["id"] == existing_order

                new_guest, _, new_path = await book_table(client, monkeypatch, days=5)
                await pay_and_order(client, new_guest, new_path, manager)

                booking_url = f"/r/nile-table/v1/reservations/{foreign_booking}"
                order_url = f"/r/nile-table/v1/orders/{foreign_order}"
                for url, update in ((booking_url, {"status": "cancelled"}), (order_url, {"status": "preparing"})):
                    assert (await client.get(url, headers=auth(manager))).status_code == 404
                    assert (await client.patch(url, json=update, headers=auth(manager))).status_code == 404
                cedar_booking = await client.get(f"/r/cedar-grill/v1/reservations/{foreign_booking}",
                                                 headers=auth(cedar_manager))
                cedar_order = await client.get(f"/r/cedar-grill/v1/orders/{foreign_order}",
                                               headers=auth(cedar_manager))
                assert cedar_booking.json()["status"] == "seated"
                assert cedar_order.json()["status"] == "placed"
    finally:
        await admin.execute(f'DROP DATABASE "{database}" WITH (FORCE)')
        await admin.close()
