import os
import subprocess
from pathlib import Path
from uuid import UUID, uuid4

import asyncpg
import httpx
import pytest

from backend.main import app
from backend.migrate_guest_deposit import upgrade
from backend.receipt_retention import purge_receipts, retention_days
from test_postgres_runtime_role import run_sql
from test_tenancy import CEDAR, CEDAR_BRANCH, CEDAR_TABLE, NILE, NILE_BRANCH, NILE_TABLE, auth, staff_token

KEY = "synthetic-guest-deposit-upgrade-key"
WRONG_KEY = "synthetic-wrong-upgrade-key"
MIGRATION_PASSWORD = "synthetic-receipt-migration-login"
API_PASSWORD = "synthetic-receipt-api-login"
PHONE = "+201987634528"
ORPHAN_PHONE = "+201987634529"
LINK = "https://receipts.example.test/private-receipt-dump-marker"
IMAGE = b"\x89PNG\r\n\x1a\n\x00synthetic-private-image-dump-marker"
REFERENCE = "synthetic-reference-dump-marker"


async def legacy_claim(db, tenant, table, *, link=None, image=None):
    customer = await db.fetchval(
        """INSERT INTO customers(tenant_id,phone_hash,phone_enc)
           VALUES($1,digest($2,'sha256'),pgp_sym_encrypt($2,$3)) RETURNING id""",
        UUID(tenant), PHONE, KEY,
    )
    guest = uuid4().hex
    await db.execute(
        """INSERT INTO sessions(tenant_id,token_hash,customer_phone,expires_at)
           VALUES($1,sha256(convert_to($2,'UTF8')),$3,now()+interval '1 hour')""",
        UUID(tenant), guest, PHONE,
    )
    booking = await db.fetchval(
        """INSERT INTO reservations(tenant_id,table_id,customer_id,party_size,slot,status,
                  idempotency_key,request_hash,deposit_piastres)
           VALUES($1,$2,$3,2,tstzrange(now()+interval '1 day',now()+interval '1 day 90 minutes'),
                  'held',$4,sha256('fixture'::bytea),8000) RETURNING id""",
        UUID(tenant), UUID(table), customer, uuid4(),
    )
    await db.execute("UPDATE reservations SET status='awaiting_transfer' WHERE id=$1", booking)
    await db.execute("UPDATE reservations SET status='awaiting_review' WHERE id=$1", booking)
    payment = await db.fetchval(
        """INSERT INTO payments(tenant_id,reservation_id,purpose,method,amount_piastres,idempotency_key,request_hash)
           VALUES($1,$2,'deposit','transfer',8000,$3,sha256('fixture'::bytea)) RETURNING id""",
        UUID(tenant), booking, uuid4(),
    )
    transfer = await db.fetchval(
        """INSERT INTO deposit_transfers(tenant_id,reservation_id,payment_id,method,account_label,
                 amount_piastres,transfer_reference,receipt_image_url,receipt_image,receipt_content_type,submitted_at)
           VALUES($1,$2,$3,'instapay','Fixture',8000,$4,$5,$6,$7,now()-interval '90 days') RETURNING id""",
        UUID(tenant), booking, payment, REFERENCE, link, image, "image/png" if image else None,
    )
    return guest, customer, booking, transfer


def postgres_client(name):
    # A newer pg_dump can emit settings that a PostgreSQL 16 server rejects.
    # CI uses the client tools shipped with its PostgreSQL 16 service image.
    container = os.getenv("DINEHUB_TEST_POSTGRES_CONTAINER")
    if container:
        return ["docker", "exec", "-i", "-e", "PGUSER", "-e", "PGPASSWORD", "-e", "PGDATABASE",
                container, name, "-h", "127.0.0.1"]
    pg16 = Path("/usr/lib/postgresql/16/bin") / name
    return [str(pg16) if pg16.exists() else name]


def contains_marker(dump, marker):
    # Plain dump COPY data uses \\x<hex> for bytea; search both representations.
    return marker in dump or marker.hex().encode() in dump.lower()


@pytest.mark.asyncio
async def test_legacy_guest_receipts_upgrade_dump_and_restore(monkeypatch):
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.setenv("PII_KEY", KEY)
    monkeypatch.delenv("RECEIPT_RETENTION_DAYS", raising=False)
    admin = await asyncpg.connect()
    original = f"receipt_upgrade_{uuid4().hex}"
    restored = f"receipt_restore_{uuid4().hex}"
    restored_admin = None
    markers = [PHONE.encode(), ORPHAN_PHONE.encode(), LINK.encode(), IMAGE, REFERENCE.encode()]
    try:
        for database in (original, restored):
            await admin.execute(f'CREATE DATABASE "{database}"')
            run_sql(database, "db/postgres-roles.sql")
        await admin.execute(f"ALTER ROLE dinehub_migration PASSWORD '{MIGRATION_PASSWORD}'")
        await admin.execute(f"ALTER ROLE dinehub_api PASSWORD '{API_PASSWORD}'")
        run_sql(original, "db/schema.sql")
        run_sql(original, "db/seed.sql")
        run_sql(original, "tests/fixtures/guest_deposit_legacy.sql")
        old = await asyncpg.connect(database=original)
        try:
            image_guest, image_customer, image_booking, image_transfer = await legacy_claim(
                old, NILE, NILE_TABLE, image=IMAGE,
            )
            link_guest, link_customer, link_booking, link_transfer = await legacy_claim(
                old, CEDAR, CEDAR_TABLE, link=LINK,
            )
            await old.execute(
                """INSERT INTO sessions(tenant_id,token_hash,customer_phone,expires_at)
                   VALUES($1,sha256('orphan'::bytea),$2,now()+interval '1 hour')""", UUID(CEDAR), ORPHAN_PHONE,
            )
            app.state.db = old
            nile_staff, _ = await staff_token(NILE, NILE_BRANCH, "manager")
            cedar_staff, _ = await staff_token(CEDAR, CEDAR_BRANCH, "reception")
            run_sql(original, "db/postgres-access.sql")

            def dump():
                return subprocess.run(
                    [*postgres_client("pg_dump"), "--no-owner", original],
                    stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True, timeout=30,
                ).stdout

            before = dump()
            assert all(contains_marker(before, marker) for marker in markers)
            assert IMAGE not in before and IMAGE.hex().encode() in before.lower()

            migration = await asyncpg.connect(database=original, user="dinehub_migration",
                                               password=MIGRATION_PASSWORD)
            try:
                with pytest.raises(asyncpg.PostgresError):
                    await upgrade(migration, WRONG_KEY)
                # Failed DDL and data conversion both rolled back.
                assert await old.fetchval("SELECT customer_phone FROM sessions WHERE token_hash=sha256('orphan'::bytea)") == ORPHAN_PHONE
                assert await old.fetchval("SELECT receipt_image FROM deposit_transfers WHERE id=$1", image_transfer) == IMAGE
                assert not await old.fetchval("SELECT to_regprocedure('phone_lookup(text,uuid)') IS NOT NULL")
                await upgrade(migration, KEY)
                await upgrade(migration, KEY)
            finally:
                await migration.close()
            result = dump()
            assert all(not contains_marker(result, marker) for marker in markers)
            async with old.transaction():
                await old.execute("SELECT set_config('app.pii_key', $1, true)", KEY)
                assert await old.fetchval(
                    """SELECT decrypt_pii(c.phone_enc) FROM sessions s
                       JOIN customers c ON c.tenant_id=s.tenant_id AND c.id=s.customer_id
                       WHERE s.token_hash=sha256('orphan'::bytea)""",
                ) == ORPHAN_PHONE
                customers = await old.fetch(
                    "SELECT id, phone_hash FROM customers WHERE id=ANY($1::uuid[])",
                    [image_customer, link_customer],
                )
                assert {row["id"] for row in customers} == {image_customer, link_customer}
                assert len({row["phone_hash"] for row in customers}) == 2
        finally:
            await old.close()

        subprocess.run(
            [*postgres_client("psql"), "-X", "-q", "-v", "ON_ERROR_STOP=1", "-d", restored],
            input=result, capture_output=True, check=True, timeout=30,
        )
        run_sql(restored, "db/postgres-access.sql")
        monkeypatch.setenv("PGDATABASE", restored)
        restored_admin = await asyncpg.connect()
        monkeypatch.setenv("PGUSER", "dinehub_api")
        monkeypatch.setenv("PGPASSWORD", API_PASSWORD)
        async with app.router.lifespan_context(app):
            assert await app.state.db.fetchval("SELECT session_user") == "dinehub_api"
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
                for slug, token, booking in (
                    ("nile-table", image_guest, image_booking), ("cedar-grill", link_guest, link_booking),
                ):
                    response = await client.get(f"/r/{slug}/v1/reservations", headers=auth(token))
                    assert response.status_code == 200, response.text
                    assert any(row["id"] == str(booking) and row["customerPhone"] == PHONE
                               for row in response.json()["items"])

                image_route = f"/r/nile-table/v1/transfers/{image_transfer}"
                link_route = f"/r/cedar-grill/v1/transfers/{link_transfer}"
                image = await client.get(image_route + "/receipt", headers=auth(nile_staff))
                assert image.content == IMAGE and image.headers["cache-control"] == "private, no-store"
                assert (await client.get(image_route + "/receipt", headers=auth(image_guest))).content == IMAGE
                link = await client.get(link_route + "/receipt", headers=auth(cedar_staff))
                assert link.status_code == 307 and link.headers["location"] == LINK
                assert (await client.get(
                    f"/r/cedar-grill/v1/transfers/{image_transfer}/receipt", headers=auth(cedar_staff),
                )).status_code == 404
                assert (await client.get(
                    f"/r/nile-table/v1/transfers/{link_transfer}/receipt", headers=auth(nile_staff),
                )).status_code == 404

                # Wrong-key decryption fails even after the dump has been restored.
                async with restored_admin.transaction():
                    conn = restored_admin
                    await conn.execute("SELECT set_config('app.pii_key', $1, true)", WRONG_KEY)
                    with pytest.raises(asyncpg.PostgresError):
                        await conn.fetchval("SELECT decrypt_pii(receipt_url_enc) FROM deposit_transfers WHERE id=$1",
                                            link_transfer)

                assert retention_days() is None
                confirmed = await client.post(image_route + "/confirm", headers=auth(nile_staff))
                assert confirmed.status_code == 200, confirmed.text
                db = restored_admin
                await db.execute("UPDATE deposit_transfers SET reviewed_at=now()-interval '31 days' WHERE id=$1",
                                 image_transfer)
                decision_sql = """SELECT amount_piastres,status,reviewed_at,reviewed_by
                                  FROM deposit_transfers WHERE id=$1"""
                decision = await db.fetchrow(decision_sql, image_transfer)
                monkeypatch.setenv("RECEIPT_RETENTION_DAYS", "30")
                for slug in ("nile-table", "cedar-grill"):
                    await purge_receipts(app.state.repo_for(await app.state.tenants.by_slug(slug)), retention_days())
                assert (await client.get(image_route + "/receipt", headers=auth(nile_staff))).status_code == 404
                assert await db.fetchrow(decision_sql, image_transfer) == decision
                assert (await client.get(link_route + "/receipt", headers=auth(cedar_staff))).headers["location"] == LINK
                rejected = await client.post(link_route + "/reject", json={"reason": "Synthetic review"},
                                             headers=auth(cedar_staff))
                assert rejected.status_code == 200, rejected.text
    finally:
        if restored_admin is not None:
            await restored_admin.close()
        for database in (restored, original):
            await admin.execute(f'DROP DATABASE IF EXISTS "{database}" WITH (FORCE)')
        await admin.close()
