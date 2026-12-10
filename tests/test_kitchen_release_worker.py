import asyncio
import json
from collections import deque
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import httpx
import pytest
import pytest_asyncio
from redis.exceptions import ConnectionError as RedisConnectionError

from backend import main, worker
from backend.core import CHANNEL
from test_tenancy import CEDAR, CEDAR_BRANCH, CEDAR_TABLE, NILE, NILE_BRANCH, NILE_TABLE, auth, foreign_rows, staff_token

pytestmark = pytest.mark.asyncio
START = datetime(2024, 1, 1, tzinfo=UTC)
RELEASE = START + timedelta(seconds=1)


class RedisEvents:
    def __init__(self):
        self.topics = []
        self.fail_once = None

    async def publish(self, channel, message):
        assert channel == CHANNEL
        topic = json.loads(message)["topic"]
        if topic == self.fail_once:
            self.fail_once = None
            raise RedisConnectionError("simulated invalidation failure")
        self.topics.append(topic)
        return 1


class SweepClock:
    def __init__(self, db, ticks):
        self.db = db
        self.ticks = ticks

    async def fetchval(self, query, *args):
        if query == "SELECT clock_timestamp()":
            tick = self.ticks.popleft()
            if isinstance(tick, Exception):
                raise tick
            return START + timedelta(seconds=tick)
        return await self.db.fetchval(query, *args)

    def __getattr__(self, name):
        return getattr(self.db, name)


@pytest_asyncio.fixture
async def client(monkeypatch):
    async def no_background(_app):
        pass

    monkeypatch.setattr(main, "background", no_background)
    async with main.app.router.lifespan_context(main.app):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=main.app), base_url="http://test") as client:
            yield client


@pytest_asyncio.fixture
async def released_order(client):
    db = main.app.state.db
    records = []

    async def create(tenant_id, table_id):
        booking, order = await foreign_rows(tenant_id, table_id)
        records.append((booking, order))
        await db.execute("UPDATE orders SET release_at=$1 WHERE id=$2", RELEASE, order)
        return order

    yield create

    for booking, order in records:
        await db.execute("DELETE FROM orders WHERE id=$1", order)
        await db.execute("DELETE FROM reservations WHERE id=$1", booking)


def kitchen_topic(branch):
    return f"branch.{branch}.kitchen"


async def run_cycles(monkeypatch, schedules, *, redis=None):
    """Drive the real worker and SQL with per-tenant DB clock readings and no sleep."""
    state = main.app.state
    directory = state.tenants
    original_repo = state.repo_for
    redis = redis if redis is not None else RedisEvents()
    snapshots = iter([active for active, _ticks in schedules])
    ticks = deque(tick for _active, cycle_ticks in schedules for tick in cycle_ticks)
    observations = []

    async def active():
        by_slug = {tenant.slug: tenant for tenant in await directory.active()}
        return [by_slug[slug] for slug in next(snapshots)]

    def repo_for(tenant):
        original = original_repo(tenant)

        @asynccontextmanager
        async def scoped():
            async with original.scoped() as db:
                yield SweepClock(db, ticks)

        return SimpleNamespace(scoped=scoped, tenant=tenant)

    async def complete_cycle(_delay):
        observations.append(redis.topics.copy())
        if len(observations) == len(schedules):
            raise asyncio.CancelledError

    test_app = SimpleNamespace(state=SimpleNamespace(
        tenants=SimpleNamespace(active=active), redis=redis, repo_for=repo_for,
    ))
    with monkeypatch.context() as patch:
        patch.delenv("WALLET_ADAPTER_URL", raising=False)
        patch.setattr(worker, "asyncio", SimpleNamespace(sleep=complete_cycle))
        with pytest.raises(asyncio.CancelledError):
            await worker.background(test_app)
    assert not ticks
    return observations


BOTH = ["nile-table", "cedar-grill"]


async def test_release_between_two_tenant_sweeps_reaches_kitchen(client, monkeypatch, released_order):
    order = await released_order(NILE, NILE_TABLE)
    token, _ = await staff_token(NILE, NILE_BRANCH, "kitchen")
    topic = kitchen_topic(NILE_BRANCH)

    # A reads at t=0, its ticket releases at t=1, and B reads at t=2.
    # A must start the next cycle at its own t=0, not B's t=2.
    observations = await run_cycles(monkeypatch, [(BOTH, [0, 2]), (BOTH, [3, 4])])
    assert observations == [[], [topic]]

    response = await client.get(f"/r/nile-table/v1/branches/{NILE_BRANCH}/kitchen/orders", headers=auth(token))
    assert response.status_code == 200, response.text
    assert str(order) in {item["id"] for item in response.json()["items"]}


async def test_startup_and_restart_replay_due_tickets_only(client, monkeypatch, released_order):
    order = await released_order(NILE, NILE_TABLE)
    token, _ = await staff_token(NILE, NILE_BRANCH, "kitchen")
    topic = kitchen_topic(NILE_BRANCH)

    assert await run_cycles(monkeypatch, [(BOTH, [0, 0])]) == [[]]
    # A new worker begins after the release, with no in-memory checkpoint.
    assert await run_cycles(monkeypatch, [(BOTH, [1, 2]), (BOTH, [3, 4])]) == [[topic], [topic]]

    response = await client.get(f"/r/nile-table/v1/branches/{NILE_BRANCH}/kitchen/orders", headers=auth(token))
    assert response.status_code == 200, response.text
    assert str(order) in {row["id"] for row in response.json()["items"]}


async def test_sweep_failure_does_not_skip_next_tenant(client, monkeypatch, released_order):
    await released_order(NILE, NILE_TABLE)
    await released_order(CEDAR, CEDAR_TABLE)
    observations = await run_cycles(monkeypatch, [
        (BOTH, [RuntimeError("Nile sweep failed"), 2]),
        (BOTH, [3, 4]),
    ])
    b = kitchen_topic(CEDAR_BRANCH)
    a = kitchen_topic(NILE_BRANCH)
    assert observations == [[b], [b, a]]


async def test_redis_failure_retries_delivery_without_writing_orders(client, monkeypatch, released_order):
    order = await released_order(NILE, NILE_TABLE)
    await released_order(CEDAR, CEDAR_TABLE)
    a = kitchen_topic(NILE_BRANCH)
    b = kitchen_topic(CEDAR_BRANCH)
    redis = RedisEvents()
    redis.fail_once = a
    db = main.app.state.db

    snapshots = await run_cycles(monkeypatch, [
        (BOTH, [0, 0]),
        (BOTH, [1, 2]),
        (BOTH, [3, 4]),
        (BOTH, [5, 6]),
    ], redis=redis)
    assert snapshots == [[], [b], [b, a], [b, a]]
    rows = await db.fetch(
        """SELECT o.id,o.status,o.release_at FROM orders o
           WHERE o.reservation_id = (SELECT reservation_id FROM orders WHERE id=$1)""",
        order,
    )
    assert [tuple(row) for row in rows] == [(order, "placed", RELEASE)]


async def test_excluded_tenant_not_swept_until_reactivated(client, monkeypatch, released_order):
    await released_order(NILE, NILE_TABLE)
    topic = kitchen_topic(NILE_BRANCH)
    snapshots = await run_cycles(monkeypatch, [
        (BOTH, [0, 0]),
        (["cedar-grill"], [2]),
        (BOTH, [3, 4]),
    ])
    assert snapshots == [[], [], [topic]]
