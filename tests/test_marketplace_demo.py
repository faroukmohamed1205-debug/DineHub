from pathlib import Path

import pytest

from backend.directory import listings
from backend.main import app
from test_tenancy import client


@pytest.mark.asyncio
async def test_demo_directory_is_repeatable_and_respects_unpublishing(client, monkeypatch):
    fixtures = (Path(__file__).resolve().parents[1] / "db/demo-marketplace.sql").read_text()
    monkeypatch.setenv("DINEHUB_DIRECTORY", "1")
    async with app.state.db.acquire() as db:
        transaction = db.transaction()
        await transaction.start()
        try:
            await db.execute(fixtures)
            await db.execute(fixtures)
            await db.execute("SET LOCAL ROLE dinehub_app")
            cards = await listings(db)
            assert sorted(c["slug"] for c in cards) == [
                "canal-cafe", "cedar-grill", "golden-jewel", "nile-table",
            ]
            await db.execute("RESET ROLE")
            assert await db.fetchval("""
                SELECT count(*) FROM menu_items WHERE branch_id='23000000-0000-4000-8000-000000000004'
            """) == 1
            await db.execute("""
                UPDATE directory_profiles SET published=false
                WHERE branch_id='23000000-0000-4000-8000-000000000004'
            """)
            await db.execute(fixtures)
            await db.execute("SET LOCAL ROLE dinehub_app")
            assert await listings(db, "canal-cafe") == []
        finally:
            await transaction.rollback()


@pytest.mark.asyncio
async def test_preview_requires_opt_in_and_local_database(client, monkeypatch):
    from backend import preview

    monkeypatch.setenv("DEV_AUTH", "1")
    monkeypatch.setenv("DINEHUB_LOCAL_PREVIEW", "1")
    monkeypatch.setenv("DINEHUB_ENV", "production")
    assert not preview.requested()
    monkeypatch.setenv("DINEHUB_ENV", "local")
    async with app.state.db.acquire() as db:
        with pytest.raises(RuntimeError):
            await preview.check_database(db)
        transaction = db.transaction()
        await transaction.start()
        try:
            await db.execute("CREATE TABLE public.dinehub_preview_marker (id integer PRIMARY KEY)")
            await preview.check_database(db)
            for key in ("DEV_AUTH", "DINEHUB_LOCAL_PREVIEW"):
                monkeypatch.setenv(key, "0")
                with pytest.raises(RuntimeError):
                    await preview.check_database(db)
                monkeypatch.setenv(key, "1")
        finally:
            await transaction.rollback()


@pytest.mark.asyncio
async def test_preview_admin_requires_local_marker_and_never_replaces_admin(client, monkeypatch):
    import secrets

    from backend import preview

    monkeypatch.setenv("DEV_AUTH", "1")
    monkeypatch.setenv("DINEHUB_LOCAL_PREVIEW", "1")
    monkeypatch.setenv("DINEHUB_ENV", "local")
    async with app.state.db.acquire() as db:
        transaction = db.transaction()
        await transaction.start()
        try:
            await db.execute("CREATE TABLE public.dinehub_preview_marker (id integer PRIMARY KEY)")
            await preview.check_database(db)
            # Bootstrap targets an empty installation. Shadow the shared table
            # for this connection only, even if another test created an admin.
            await db.execute("""
                CREATE TEMP TABLE platform_admins
                (LIKE public.platform_admins INCLUDING ALL) ON COMMIT DROP
            """)
            await preview.initialize(db, preview.ADMIN_EMAIL, secrets.token_urlsafe(24))
            with pytest.raises(RuntimeError, match="already exists"):
                await preview.initialize(db, preview.ADMIN_EMAIL, secrets.token_urlsafe(24))
        finally:
            await transaction.rollback()
