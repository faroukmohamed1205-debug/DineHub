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
