"""The migration ledger: ordering, what it records, and what it refuses."""
import asyncio
import os
from pathlib import Path
from uuid import uuid4

import asyncpg
import pytest

from backend.migrations import baseline, discover, plan, sort_key, up

pytestmark = pytest.mark.asyncio


def write(directory, name, sql="SELECT 1;"):
    path = Path(directory) / name
    path.write_text(sql)
    return path


async def test_ordering_keeps_unnumbered_migrations_first(tmp_path):
    write(tmp_path, "tenant-scoped-idempotency.sql")
    write(tmp_path, "branch-service-occupancy.sql")
    write(tmp_path, "0010_later.sql")
    write(tmp_path, "0002_earlier.sql")

    assert [m.name for m in discover(tmp_path)] == [
        "branch-service-occupancy.sql",
        "tenant-scoped-idempotency.sql",
        "0002_earlier.sql",
        "0010_later.sql",
    ]
    # Numbers sort as numbers, not as text: 0010 comes after 0002.
    assert sort_key("0010_later") > sort_key("0002_earlier")
    assert sort_key("0002_earlier") > sort_key("tenant-scoped-idempotency")


async def test_plan_reports_pending_drift_and_unknown(tmp_path):
    first = write(tmp_path, "0001_one.sql")
    write(tmp_path, "0002_two.sql")
    migrations = discover(tmp_path)
    one, two = migrations[0], migrations[1]

    assert plan(migrations, {}) == (migrations, [], [])
    assert plan(migrations, {one.version: one.checksum}) == ([two], [], [])

    # Applied, but the file changed underneath it.
    pending, drifted, unknown = plan(migrations, {one.version: "not-the-checksum", two.version: two.checksum})
    assert pending == [] and [m.name for m in drifted] == [one.name] and unknown == []

    # Recorded, but no longer in the repository.
    pending, drifted, unknown = plan(migrations, {one.version: one.checksum, two.version: two.checksum, "0009_gone": "x"})
    assert pending == [] and drifted == [] and unknown == ["0009_gone"]

    # A rewrite that keeps the checksum honest is not drift.
    first.write_text("SELECT 1;")
    assert plan(discover(tmp_path), {one.version: one.checksum}) == ([two], [], [])
    assert plan(discover(tmp_path), {one.version: one.checksum, two.version: two.checksum}) == ([], [], [])


async def test_ledger_records_applies_once_and_refuses_drift(tmp_path):
    if not os.getenv("PGDATABASE"):
        pytest.skip("Requires the isolated CI PostgreSQL server.")
    admin = await asyncpg.connect()
    database = f"migrations_test_{uuid4().hex}"
    await admin.execute(f'CREATE DATABASE "{database}"')
    first = write(tmp_path, "0001_probe.sql", "CREATE TABLE migration_probe(id integer);")

    try:
        db = await asyncpg.connect(database=database)
        try:
            applied = await up(db, discover(tmp_path))
            assert [m.name for m in applied] == ["0001_probe.sql"]
            assert await db.fetchval("SELECT to_regclass('migration_probe')") is not None
            assert await db.fetchval("SELECT checksum FROM schema_migrations WHERE version = '0001_probe'") == \
                discover(tmp_path)[0].checksum

            # Running again changes nothing and executes nothing.
            assert await up(db, discover(tmp_path)) == []

            # A migration that changed after it was applied is refused.
            first.write_text("CREATE TABLE migration_probe(id integer, extra integer);")
            with pytest.raises(RuntimeError):
                await up(db, discover(tmp_path))

            # Put it back, then ask about a ledger that names a missing file.
            first.write_text("CREATE TABLE migration_probe(id integer);")
            with pytest.raises(RuntimeError):
                await up(db, [])

            # Baseline records without executing, and stops at --through.
            write(tmp_path, "0002_second.sql", "CREATE TABLE migration_probe_two(id integer);")
            marked = await baseline(db, discover(tmp_path), through="0001_probe")
            assert marked == []
            assert await db.fetchval("SELECT to_regclass('migration_probe_two')") is None
            marked = await baseline(db, discover(tmp_path))
            assert [m.name for m in marked] == ["0002_second.sql"]
            assert await db.fetchval("SELECT to_regclass('migration_probe_two')") is None
            assert await up(db, discover(tmp_path)) == []

            with pytest.raises(RuntimeError, match="Unknown baseline"):
                await baseline(db, discover(tmp_path), through="typo")

            await db.execute("INSERT INTO migration_probe VALUES (42)")
            write(tmp_path, "0003_retry.sql",
                          "-- legacy\nBEGIN; CREATE TABLE retry(id int); COMMIT;")
            await db.execute("ALTER TABLE schema_migrations ADD CHECK (version <> '0003_retry')")
            with pytest.raises(RuntimeError, match="0003_retry.sql"):
                await up(db, discover(tmp_path))
            assert await db.fetchval("SELECT to_regclass('retry')") is None
            assert await db.fetchval("SELECT count(*) FROM schema_migrations") == 2
            await db.execute("ALTER TABLE schema_migrations DROP CONSTRAINT schema_migrations_version_check")
            other = await asyncpg.connect(database=database)
            try:
                results = await asyncio.gather(up(db, discover(tmp_path)), up(other, discover(tmp_path)))
                assert sorted(map(len, results)) == [0, 1]
                assert await db.fetchval("SELECT id FROM migration_probe") == 42
                assert await db.fetchval("SELECT to_regclass('retry')") is not None
            finally:
                await other.close()
        finally:
            await db.close()
    finally:
        await admin.execute(f'DROP DATABASE "{database}" WITH (FORCE)')
        await admin.close()
