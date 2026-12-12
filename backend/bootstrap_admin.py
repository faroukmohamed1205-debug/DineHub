"""Run interactively as migration login, never expose bootstrap over HTTP."""

import asyncio
import getpass
import os
import re
import secrets

import asyncpg

from .security import hash_password


async def initialize(db, email, password):
    if not re.fullmatch(r"[^@\s]+@[^@\s]+", email) or not 16 <= len(password) <= 256:
        raise ValueError("Supply a valid email and a 16-256 character password.")
    async with db.transaction():
        await db.execute("LOCK TABLE platform_admins IN EXCLUSIVE MODE")
        if await db.fetchval("SELECT EXISTS(SELECT FROM platform_admins)"):
            raise RuntimeError("An administrator already exists.")
        await db.execute(
            "INSERT INTO platform_admins(identity_subject,email,password_hash) VALUES($1,$2,$3)",
            secrets.token_hex(32),
            email,
            hash_password(password),
        )


async def main():
    db = await asyncpg.connect(os.getenv("DATABASE_URL"))
    try:
        await db.execute("SET ROLE dinehub_migrator")
        await initialize(db, input("Admin email ").strip(), getpass.getpass("Password "))
    finally:
        await db.close()


if __name__ == "__main__":
    asyncio.run(main())
