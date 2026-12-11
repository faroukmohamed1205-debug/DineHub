import asyncio
import secrets
from datetime import UTC, datetime, time, timedelta
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

import asyncpg
import httpx
import pytest
import pytest_asyncio

from backend import main, reservations
from test_postgres_runtime_role import run_sql
from test_tenancy import NILE, NILE_BRANCH, auth, guest_token, staff_token

pytestmark = pytest.mark.asyncio
BASE = "/r/nile-table/v1"
TENANT = UUID(NILE)
BRANCH = UUID(NILE_BRANCH)


@pytest_asyncio.fixture
async def client():
    async with main.app.router.lifespan_context(main.app):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=main.app), base_url="http://test") as client:
            yield client


async def table(db, branch=BRANCH):
    return await db.fetchval(
        """INSERT INTO tables(tenant_id,branch_id,label,capacity,mood)
           VALUES($1,$2,$3,4,'quiet') RETURNING id""", TENANT, branch, uuid4().hex[:12],
    )


async def another_branch(db):
    return await db.fetchval(
        """INSERT INTO branches(tenant_id,restaurant_id,name,address,time_zone,deposit_piastres)
           SELECT tenant_id,restaurant_id,'Hours Test','Test','UTC',0 FROM branches WHERE id=$1 RETURNING id""",
        BRANCH,
    )


async def guest(client, monkeypatch):
    main.app.state.jwks = object()
    with monkeypatch.context() as patch:
        return await guest_token(client, patch)


async def availability(client, branch, start, end, *, immediate=False):
    return await client.get(f"{BASE}/branches/{branch}/availability", params={
        "startAt": start.isoformat(), "endAt": end.isoformat(), "partySize": 2,
        "nowOnly": str(immediate).lower(),
    })


async def book(client, token, table_id, start):
    return await client.post(f"{BASE}/reservations", headers=auth(token, uuid4()), json={
        "tableId": str(table_id), "partySize": 2, "slot": {"startAt": start.isoformat()},
    })


def window(opens, closes):
    return {"opensAt": opens, "closesAt": closes}


async def test_branch_hours_search_and_booking(client, monkeypatch):
    db = main.app.state.db
    # Use disposable branches so the suite's existing Nile fixtures remain unrestricted.
    cairo = await another_branch(db)
    utc = await another_branch(db)
    await db.execute("UPDATE branches SET time_zone='Africa/Cairo' WHERE id=$1", cairo)
    cairo_table = await table(db, cairo)
    utc_table = await table(db, utc)
    manager, _ = await staff_token(NILE, str(cairo), "manager")
    other, _ = await staff_token(NILE, str(utc), "manager")
    receptionist, _ = await staff_token(NILE, str(cairo), "reception")
    token, _ = await guest(client, monkeypatch)
    path = f"{BASE}/branches/{cairo}/service-hours"
    assert (await client.get(path, headers=auth(manager))).json()["days"] is None
    monday = datetime.now(UTC).date() + timedelta(days=7)
    monday += timedelta(days=(-monday.weekday()) % 7)
    tuesday = monday + timedelta(days=1)
    overnight_end = datetime.combine(tuesday, time(3), ZoneInfo("Africa/Cairo"))
    at = overnight_end - timedelta(minutes=90)
    assert (await availability(client, cairo, at, overnight_end)).status_code == 200

    schedule = {"days": [window("22:00", "03:00"), *([None] * 6)]}
    assert (await client.patch(path, headers=auth(receptionist), json=schedule)).status_code == 403
    assert (await client.patch(path, headers=auth(other), json=schedule)).status_code == 404
    assert (await client.patch(path, headers=auth(manager), json=schedule)).json()["days"] == schedule["days"]
    noon = {"days": [None, window("12:00", "18:00"), *([None] * 5)]}
    assert (await client.patch(f"{BASE}/branches/{utc}/service-hours", headers=auth(other), json=noon)).status_code == 200

    overnight = await availability(client, cairo, at, overnight_end)
    assert overnight.status_code == 200
    assert str(cairo_table) in {row["id"] for row in overnight.json()["items"]}
    assert (await book(client, token, cairo_table, at)).status_code == 201
    for table_id, branch, start in ((cairo_table, cairo, at + timedelta(minutes=1)),
                                    (cairo_table, cairo, at + timedelta(hours=12)),
                                    (utc_table, utc, at)):
        end = start + timedelta(minutes=90)
        for response in (await availability(client, branch, start, end), await book(client, token, table_id, start)):
            assert response.status_code == 409 and response.json()["error"]["code"] == "OUTSIDE_SERVICE_HOURS"
    noon_start = datetime.combine(tuesday, time(16, 30), UTC)
    assert (await availability(client, utc, noon_start, noon_start + timedelta(minutes=90))).status_code == 200
    assert (await book(client, token, utc_table, noon_start)).status_code == 201


async def seated_walk_in(db, table_id, start):
    return await db.fetchval(
        """INSERT INTO reservations(tenant_id,table_id,party_size,slot,status,idempotency_key,request_hash,deposit_piastres)
           VALUES($1,$2,2,tstzrange($3,$4),'seated',$5,sha256('fixture'::bytea),0) RETURNING id""",
        TENANT, table_id, start, start + timedelta(minutes=90), uuid4(),
    )


async def confirm_booking(client, guest_token, manager, table_id, start):
    response = await book(client, guest_token, table_id, start)
    assert response.status_code == 201, response.text
    row = response.json()
    if row["status"] == "held":
        paid = await client.post(f"{BASE}/reservations/{row['id']}/payments", headers=auth(manager, uuid4()),
                                 json={"purpose": "deposit", "method": "cash"})
        assert paid.status_code == 201, paid.text
    return row["id"]


async def test_overrun_extension_move_release_and_balance(client, monkeypatch):
    db = main.app.state.db
    source = await table(db)
    destination = await table(db)
    clock = datetime.now(UTC).replace(microsecond=0)
    monkeypatch.setattr(reservations, "now", lambda: clock)
    seat = await seated_walk_in(db, source, clock - timedelta(hours=2))
    await db.execute(
        """INSERT INTO orders(tenant_id,reservation_id,status,idempotency_key,request_hash,total_piastres,release_at)
           VALUES($1,$2,'served',$3,sha256('fixture'::bytea),9000,now()-interval '2 hours')""",
        TENANT, seat, uuid4(),
    )
    manager, _ = await staff_token(NILE, NILE_BRANCH, "manager")
    guest_token, _ = await guest(client, monkeypatch)
    next_booking = await confirm_booking(client, guest_token, manager, source, clock + timedelta(hours=1))
    current = await availability(client, BRANCH, clock, clock + timedelta(minutes=1), immediate=True)
    assert str(source) not in {row["id"] for row in current.json()["items"]}
    future = await availability(client, BRANCH, clock + timedelta(hours=4), clock + timedelta(hours=5))
    assert str(source) in {row["id"] for row in future.json()["items"]}
    duplicate = await client.post(f"{BASE}/reservations/walk-in", headers=auth(manager, uuid4()),
                                  json={"tableId": str(source), "partySize": 2, "durationMinutes": 15})
    assert duplicate.status_code == 409

    path = f"{BASE}/reservations/{seat}"
    extension = {"minutes": 15}
    retry_key = uuid4()
    extended = await client.post(path + "/extend", headers=auth(manager, retry_key), json=extension)
    assert extended.status_code == 200, extended.text
    replay = await client.post(path + "/extend", headers=auth(manager, retry_key), json=extension)
    assert replay.json()["extendedUntil"] == extended.json()["extendedUntil"]
    assert datetime.fromisoformat(extended.json()["extendedUntil"]) == clock + timedelta(minutes=15)
    conflict = await client.post(path + "/extend", headers=auth(manager, uuid4()), json={"minutes": 90})
    assert conflict.status_code == 409 and conflict.json()["error"]["code"] == "EXTENSION_CONFLICT"
    assert (await client.get(path, headers=auth(manager))).json()["extendedUntil"] == extended.json()["extendedUntil"]

    clock += timedelta(hours=1, minutes=1)
    waiting = f"{BASE}/reservations/{next_booking}"
    blocked = await client.patch(waiting, headers=auth(manager), json={"status": "seated"})
    assert blocked.status_code == 409 and blocked.json()["error"]["code"] == "TABLE_OCCUPIED"
    assert (await client.get(waiting, headers=auth(manager))).json()["status"] == "confirmed"
    foreign = await another_branch(db)
    other, _ = await staff_token(NILE, str(foreign), "reception")
    assert (await client.post(path + "/release", headers=auth(other, uuid4()))).status_code == 404

    moved = await client.post(f"{BASE}/tables/{source}/move", headers=auth(manager, uuid4()),
                              json={"reservationId": str(seat), "destinationTableId": str(destination)})
    assert moved.status_code == 200 and moved.json()["tableId"] == str(destination)
    assert moved.json()["balanceDuePiastres"] == 9000
    assert (await client.patch(waiting, headers=auth(manager), json={"status": "seated"})).status_code == 200
    released = await client.post(path + "/release", headers=auth(manager, uuid4()))
    assert released.status_code == 200 and released.json()["releasedAt"]
    assert released.json()["status"] == "seated" and released.json()["balanceDuePiastres"] == 9000
    assert await db.fetchval("SELECT status::text FROM orders WHERE reservation_id=$1", seat) == "served"
    assert (await client.patch(path, headers=auth(manager), json={"status": "completed"})).json()["error"]["code"] == "BALANCE_DUE"
    balance = await client.post(path + "/payments", headers=auth(manager, uuid4()),
                                json={"purpose": "balance", "method": "cash"})
    assert balance.status_code == 201 and balance.json()["amountPiastres"] == 9000
    completed = await client.patch(path, headers=auth(manager), json={"status": "completed"})
    assert completed.status_code == 200 and completed.json()["balanceDuePiastres"] == 0
    assert not await db.fetchval("SELECT EXISTS(SELECT FROM reservations WHERE table_id=$1 AND status='seated' AND released_at IS NULL)",
                                 destination)


async def test_two_staff_cannot_seat_two_parties_at_once(client, monkeypatch):
    db = main.app.state.db
    table_id = await table(db)
    staff = [(await staff_token(NILE, NILE_BRANCH, "manager"))[0] for _ in range(2)]
    token, _ = await guest(client, monkeypatch)
    booking_ids = [await confirm_booking(client, token, staff[i], table_id, datetime.now(UTC) + timedelta(hours=2 + 2*i))
                   for i in range(2)]
    barrier = asyncio.Barrier(2)

    async def seat(i):
        await barrier.wait()
        return await client.patch(f"{BASE}/reservations/{booking_ids[i]}", headers=auth(staff[i]), json={"status": "seated"})

    results = await asyncio.gather(seat(0), seat(1))
    assert sorted(response.status_code for response in results) == [200, 409]
    assert sorted(row["status"] for row in await db.fetch(
        "SELECT status::text FROM reservations WHERE id=ANY($1::uuid[])", list(map(UUID, booking_ids)),
    )) == ["confirmed", "seated"]


async def test_upgrade_preserves_existing_occupant_and_future_booking():
    admin = await asyncpg.connect()
    database = f"service_occupancy_{uuid4().hex}"
    await admin.execute(f'CREATE DATABASE "{database}"')
    try:
        run_sql(database, "db/postgres-roles.sql")
        run_sql(database, "db/schema.sql")
        run_sql(database, "db/seed.sql")
        old = await asyncpg.connect(database=database)
        try:
            await old.execute("""
                ALTER TABLE branches DROP COLUMN service_hours;
                DROP INDEX reservations_one_occupant;
                DROP INDEX reservations_unique_table_slot;
                ALTER TABLE reservations DROP CONSTRAINT reservations_no_overlap,
                    DROP COLUMN service_slot, DROP COLUMN extended_until, DROP COLUMN released_at,
                    ADD CONSTRAINT reservations_no_overlap EXCLUDE USING gist
                       (tenant_id WITH =, table_id WITH =, slot WITH &&)
                       WHERE (status IN ('held','awaiting_transfer','awaiting_review','confirmed','seated'));
                CREATE UNIQUE INDEX reservations_unique_table_slot ON reservations (tenant_id,table_id,slot)
                    WHERE status IN ('held','awaiting_transfer','awaiting_review','confirmed','seated');
            """)
            table_id = await table(old)
            past = datetime.now(UTC) - timedelta(hours=2)
            occupied = await seated_walk_in(old, table_id, past)
            guest_id = await old.fetchval(
                """INSERT INTO customers(phone_hash,phone_enc)
                   VALUES(sha256('synthetic'::bytea),pgp_sym_encrypt('+201234567890','synthetic')) RETURNING id""",
            )
            start = datetime.now(UTC) + timedelta(hours=2)
            future = await old.fetchval(
                """INSERT INTO reservations(table_id,customer_id,party_size,slot,status,idempotency_key,request_hash,deposit_piastres)
                   VALUES($1,$2,2,tstzrange($3,$4),'held',$5,sha256('fixture'::bytea),0) RETURNING id""",
                table_id, guest_id, start, start + timedelta(minutes=90), uuid4(),
            )
            await old.execute("UPDATE reservations SET status='confirmed' WHERE id=$1", future)
            expected = await old.fetch("SELECT id,status,slot FROM reservations ORDER BY id")
            migration_password = secrets.token_hex(24)
            await admin.execute(f"ALTER ROLE dinehub_migration PASSWORD '{migration_password}'")
            run_sql(database, "db/postgres-access.sql")
            for _ in range(2):
                run_sql(database, "db/migrations/branch-service-occupancy.sql",
                        user="dinehub_migration", password=migration_password)
            assert await old.fetch("SELECT id,status,slot FROM reservations ORDER BY id") == expected
            assert await old.fetchval("SELECT released_at FROM reservations WHERE id=$1", occupied) is None
            assert await old.fetchval("SELECT service_hours FROM branches WHERE id=$1", BRANCH) is None
            with pytest.raises(asyncpg.UniqueViolationError, match="reservations_one_occupant"):
                await old.execute("UPDATE reservations SET status='seated' WHERE id=$1", future)
        finally:
            await old.close()
    finally:
        await admin.execute(f'DROP DATABASE "{database}" WITH (FORCE)')
        await admin.close()
