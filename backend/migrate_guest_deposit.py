"""One-time offline upgrade. Run with migration credentials and the current PII_KEY."""
import asyncio
import os
from pathlib import Path

import asyncpg

from .repository import pii_key


async def upgrade(db, key):
    async with db.transaction():
        await db.execute("SET LOCAL ROLE dinehub_migrator")
        await db.execute("SELECT set_config('app.pii_key', $1, true)", key)
        await db.execute(Path(__file__).with_name("guest_deposit_upgrade.sql").read_text())


async def main():
    # Require an explicit key for this operation, even on development databases.
    if not os.getenv("PII_KEY", "").strip():
        raise RuntimeError("PII_KEY is required for the guest deposit upgrade.")
    key = pii_key()
    db = await asyncpg.connect(os.getenv("DATABASE_URL"))
    try:
        await upgrade(db, key)
    finally:
        await db.close()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except Exception as exc:
        # Driver error messages and details can contain sensitive data.
        raise SystemExit(f"Guest deposit upgrade failed ({type(exc).__name__}).") from None
    print("Guest deposit upgrade complete.")
