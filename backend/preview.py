"""Explicit opt-in to synthetic identities on the dedicated local preview database."""
import asyncio
import os
import sys

import asyncpg

from .bootstrap_admin import initialize
from .config import is_production

PREVIEW_PHONE = "+12025550147"
ADMIN_EMAIL = "admin@dinehub.invalid"


def requested():
    return (not is_production() and os.getenv("DEV_AUTH") == "1"
            and os.getenv("DINEHUB_LOCAL_PREVIEW") == "1")


async def check_database(db):
    if not requested() or not await db.fetchval(
        "SELECT to_regclass('public.dinehub_preview_marker') IS NOT NULL"
    ):
        raise RuntimeError("Dedicated local preview database required.")


async def setup_admin():
    if not requested():
        raise RuntimeError("Local preview only.")
    db = await asyncpg.connect()
    try:
        await check_database(db)
        await initialize(db, ADMIN_EMAIL, sys.stdin.readline().rstrip("\r\n"))
    finally:
        await db.close()
    print("Local platform administrator initialized:", ADMIN_EMAIL)


if __name__ == "__main__":
    asyncio.run(setup_admin())
