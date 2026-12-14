"""Versioned, recorded migrations.

Every file in ``db/migrations`` is a migration. The runner records the ones it
applies in ``schema_migrations`` together with a checksum of the file, so a
database can say which migrations it is at, and refuses a file that changed
after it was applied.

Ordering
--------
A file named ``0007_add_thing.sql`` is numbered. A file with no number sorts
before every numbered file, alphabetically, so the migrations written before
this tool existed keep their place and new ones append after them.

Usage
-----
    python -m backend.migrations status     # what is applied, pending, drifted
    python -m backend.migrations up         # apply everything pending
    python -m backend.migrations baseline   # record without executing

``baseline`` is for a database that already has the schema but no ledger. It
records every migration up to ``--through`` (or all of them) as applied and
executes nothing, so a fresh schema and an old hand-migrated one both end up
with an honest ledger.
"""
from __future__ import annotations

import argparse
import asyncio
import hashlib
from functools import wraps
import os
import re
import sys
from dataclasses import dataclass
from pathlib import Path

import asyncpg

MIGRATIONS_DIR = Path(__file__).resolve().parent.parent / "db" / "migrations"
LEDGER = "schema_migrations"
_NUMBERED = re.compile(r"^(\d+)[-_]")
_ROLE = re.compile(r"^[a-z_][a-z0-9_]*$")


@dataclass(frozen=True)
class Migration:
    version: str
    name: str
    path: Path
    checksum: str

    def sql(self) -> str:
        data = self.path.read_bytes()
        if hashlib.sha256(data).hexdigest() != self.checksum:
            raise MigrationError(f"{self.name} changed during discovery")
        sql = data.decode("utf8")
        # Existing psql files wrap their body in a transaction.
        wrapper = re.fullmatch(
            r"(?:\s|--[^\n]*\n)*BEGIN\s*;(.*)COMMIT\s*;\s*", sql, re.I | re.S
        )
        return wrapper[1] if wrapper else sql


def _checksum(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def sort_key(version: str) -> tuple[int, int, str]:
    numbered = _NUMBERED.match(version)
    if numbered:
        return (1, int(numbered.group(1)), version)
    return (0, 0, version)


def discover(directory: Path | str = MIGRATIONS_DIR) -> list[Migration]:
    """Every migration on disk, in the order it must be applied."""
    directory = Path(directory)
    found = [
        Migration(version=path.stem, name=path.name, path=path, checksum=_checksum(path))
        for path in directory.glob("*.sql")
    ]
    return sorted(found, key=lambda migration: sort_key(migration.version))


def plan(migrations: list[Migration], applied: dict[str, str]):
    """What ``up`` would do: pending, drifted, and unknown versions.

    ``drifted`` is a migration whose file changed after it was applied.
    ``unknown`` is a version the ledger records but the repository no longer
    has, which means the ledger belongs to a different tree.
    """
    pending = [m for m in migrations if m.version not in applied]
    drifted = [m for m in migrations if m.version in applied and applied[m.version] != m.checksum]
    known = {m.version for m in migrations}
    unknown = sorted(version for version in applied if version not in known)
    return pending, drifted, unknown


class MigrationError(RuntimeError):
    """Safe to show operators without exposing SQL or row contents."""


def serialized(operation):
    @wraps(operation)
    async def run(db, *args, **kwargs):
        async with db.transaction():
            await db.execute("SELECT pg_advisory_xact_lock(179021, 1)")
            role = kwargs.get("role")
            if role:
                if not _ROLE.fullmatch(role):
                    raise MigrationError("role must be a plain identifier")
                await db.execute(f"SET LOCAL ROLE {role}")
            await ensure_ledger(db)
            return await operation(db, *args, **kwargs)
    return run


async def ensure_ledger(db) -> None:
    await db.execute(
        f"""
        CREATE TABLE IF NOT EXISTS {LEDGER} (
            version    text PRIMARY KEY,
            name       text NOT NULL,
            checksum   text NOT NULL,
            applied_at timestamptz NOT NULL DEFAULT now(),
            applied_by text NOT NULL DEFAULT current_user
        )
        """
    )


async def recorded(db) -> dict[str, str]:
    if await db.fetchval("SELECT to_regrole('dinehub_app') IS NOT NULL"):
        await db.execute(f"REVOKE ALL ON {LEDGER} FROM PUBLIC, dinehub_app")
    rows = await db.fetch(f"SELECT version, checksum FROM {LEDGER}")
    return {row["version"]: row["checksum"] for row in rows}


async def record(db, migration: Migration) -> None:
    await db.execute(
        f"INSERT INTO {LEDGER} (version, name, checksum) VALUES ($1, $2, $3)",
        migration.version,
        migration.name,
        migration.checksum,
    )


async def apply(db, migration: Migration) -> None:
    # PL/pgSQL EXECUTE forbids transaction control even inside multi-statement
    # scripts. Quote both layers on the server (scripts may contain DO $$).
    try:
        sql = await db.fetchval(
            "SELECT 'DO ' || quote_literal('BEGIN EXECUTE ' || quote_literal($1::text) || '; END')",
            migration.sql(),
        )
        await db.execute(sql)
        await record(db, migration)
    except asyncpg.PostgresError as exc:
        raise MigrationError(f"{migration.name}: {type(exc).__name__} (SQLSTATE {exc.sqlstate})") from exc


async def checked_pending(db, migrations):
    pending, drifted, unknown = plan(migrations, await recorded(db))
    if drifted:
        raise MigrationError(
            "These migrations changed after they were applied: "
            + ", ".join(m.name for m in drifted)
        )
    if unknown:
        raise MigrationError(
            "The ledger records migrations that are not on disk: " + ", ".join(unknown)
        )
    return pending


@serialized
async def up(db, migrations=None, *, role=None):
    migrations = discover() if migrations is None else migrations
    pending = await checked_pending(db, migrations)
    for migration in pending:
        await apply(db, migration)
    return pending


@serialized
async def baseline(
    db,
    migrations: list[Migration] | None = None,
    *,
    through: str | None = None,
    role: str | None = None,
):
    """Record migrations as applied without executing them.

    For a database that already has the schema. ``through`` stops at that
    version inclusive; without it every migration is recorded.
    """
    migrations = discover() if migrations is None else migrations
    if through is not None and through not in {m.version for m in migrations}:
        raise MigrationError(f"Unknown baseline version: {through}")
    migrations = await checked_pending(db, migrations)
    limit = sort_key(through) if through else None
    marked = []
    for migration in migrations:
        if limit is not None and sort_key(migration.version) > limit:
            break
        migration.sql()
        await record(db, migration)
        marked.append(migration)
    return marked


@serialized
async def _status(db, directory, stream, *, role=None) -> int:
    migrations = discover(directory)
    pending, drifted, unknown = plan(migrations, await recorded(db))
    print(f"{len(migrations) - len(pending)} applied, {len(pending)} pending", file=stream)
    for migration in pending:
        print(f"  pending  {migration.name}", file=stream)
    for migration in drifted:
        print(f"  DRIFTED  {migration.name}", file=stream)
    for version in unknown:
        print(f"  unknown  {version}", file=stream)
    return 1 if (drifted or unknown) else 0


async def _run(args) -> int:
    db = await asyncpg.connect(os.getenv("DATABASE_URL"))
    try:
        if args.command == "status":
            return await _status(db, args.directory, sys.stdout, role=args.role)
        if args.command == "up":
            applied = await up(db, discover(args.directory), role=args.role)
            print(f"{len(applied)} migration(s) applied")
            return 0
        marked = await baseline(db, discover(args.directory), through=args.through, role=args.role)
        print(f"{len(marked)} migration(s) recorded")
        return 0
    finally:
        await db.close()


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Apply and record DineHub migrations.")
    parser.add_argument("command", choices=["status", "up", "baseline"])
    parser.add_argument("--directory", default=str(MIGRATIONS_DIR))
    parser.add_argument("--through", default=None, help="baseline: stop at this version, inclusive")
    parser.add_argument("--role", default=None, help="SET LOCAL ROLE before accessing the ledger")
    args = parser.parse_args(argv)
    try:
        return asyncio.run(_run(args))
    except MigrationError as exc:
        raise SystemExit(f"Migrations failed: {exc}") from None
    except Exception as exc:
        # Driver errors and their details can carry connection strings and rows.
        raise SystemExit(f"Migrations failed ({type(exc).__name__}).") from None


if __name__ == "__main__":
    raise SystemExit(main())
