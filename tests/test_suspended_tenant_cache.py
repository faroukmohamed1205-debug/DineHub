import asyncio
import json
from contextlib import asynccontextmanager
from types import SimpleNamespace
from uuid import UUID, uuid4

import httpx
import pytest
import pytest_asyncio

from backend import main, tenancy, worker
from backend.core import CHANNEL
from test_tenancy import CEDAR, NILE, NILE_BRANCH, staff_token

pytestmark = pytest.mark.asyncio
ROWS = [
    {"id": UUID(NILE), "slug": "nile-table", "name": "Nile Table"},
    {"id": UUID(CEDAR), "slug": "cedar-grill", "name": "Cedar Grill"},
]


@pytest.fixture
def clock(monkeypatch):
    clock = SimpleNamespace(value=100.0)
    monkeypatch.setattr(tenancy, "monotonic", lambda: clock.value)
    return clock


@pytest_asyncio.fixture
async def client(monkeypatch, clock):
    async def no_background(_app):
        pass

    monkeypatch.setattr(main, "background", no_background)
    async with main.app.router.lifespan_context(main.app):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=main.app), base_url="http://test") as client:
            try:
                yield client
            finally:
                await set_nile_status("active")


async def set_nile_status(status):
    await main.app.state.db.execute("UPDATE tenants SET status=$1 WHERE id=$2", status, UUID(NILE))


async def test_explicit_http_lookups_expire_without_sliding(client, clock, monkeypatch):
    monkeypatch.setenv("DEFAULT_TENANT_SLUG", "cedar-grill")

    async def nile_by_host():
        return await client.get("/v1/theme", headers={"Host": "nile-table.example"})

    async def nile_by_path():
        return await client.get("/r/nile-table/v1/theme")

    started = clock.value
    for request in (nile_by_host, nile_by_path):
        assert (await request()).json()["slug"] == "nile-table"
    assert (await client.get("/v1/theme")).json()["slug"] == "cedar-grill"
    await set_nile_status("suspended")
    for offset in (1, 2, 3, 4, tenancy.CACHE_SECONDS - 0.001):
        clock.value = started + offset
        for request in (nile_by_host, nile_by_path):
            assert (await request()).json()["slug"] == "nile-table"

    clock.value = started + tenancy.CACHE_SECONDS
    for request in (nile_by_host, nile_by_path):
        response = await request()
        assert response.status_code == 404
        assert response.json()["error"]["code"] == "NOT_FOUND"
    assert (await client.get("/r/cedar-grill/v1/theme")).json()["slug"] == "cedar-grill"
    assert (await client.get("/v1/theme")).json()["slug"] == "cedar-grill"

    await set_nile_status("active")
    clock.value += tenancy.CACHE_SECONDS
    for request in (nile_by_host, nile_by_path):
        assert (await request()).json()["slug"] == "nile-table"


async def test_worker_rescans_and_replaces_snapshot_before_ttl(client, monkeypatch):
    directory = main.app.state.tenants
    assert (await directory.by_slug("nile-table")).slug == "nile-table"
    await set_nile_status("suspended")
    swept = []

    async def sweep(_app, tenant, _redis, _last_release):
        swept.append(tenant.slug)

    async def stop_after_one_cycle(_seconds):
        raise asyncio.CancelledError

    monkeypatch.delenv("WALLET_ADAPTER_URL", raising=False)
    monkeypatch.setattr(worker, "tenant_sweep", sweep)
    monkeypatch.setattr(main.app.state, "repo_for", lambda tenant: tenant)
    monkeypatch.setattr(worker, "asyncio", SimpleNamespace(sleep=stop_after_one_cycle))
    with pytest.raises(asyncio.CancelledError):
        await worker.background(main.app)

    assert "cedar-grill" in swept
    assert "nile-table" not in swept
    assert await directory.by_slug("nile-table") is None
    assert (await client.get("/r/nile-table/v1/theme")).status_code == 404


async def test_bare_host_uses_only_a_valid_default_or_single_tenant(monkeypatch, clock):
    rows = ROWS.copy()

    async def fetch(_query):
        return rows.copy()

    directory = tenancy.TenantDirectory(SimpleNamespace(fetch=fetch))
    monkeypatch.setenv("DEFAULT_TENANT_SLUG", "nile-table")
    assert (await directory.default()).slug == "nile-table"
    monkeypatch.setenv("DEFAULT_TENANT_SLUG", "unknown-tenant")
    assert await directory.default() is None
    rows.pop(0)
    clock.value += tenancy.CACHE_SECONDS
    assert (await directory.default()).slug == "cedar-grill"
    rows.clear()
    assert await directory.active() == []
    assert await directory.default() is None
    assert await directory.by_slug("cedar-grill") is None


async def test_concurrent_worker_refresh_cannot_be_undone_by_an_older_read(clock):
    oldest_started = asyncio.Event()
    finish_oldest = asyncio.Event()
    worker_started = asyncio.Event()
    rows = ROWS.copy()
    calls = []

    async def fetch(_query):
        calls.append(1)
        snapshot = rows.copy()
        if len(calls) == 2:
            oldest_started.set()
            await finish_oldest.wait()
        return snapshot

    directory = tenancy.TenantDirectory(SimpleNamespace(fetch=fetch))
    assert await directory.by_slug("nile-table") is not None
    clock.value += tenancy.CACHE_SECONDS

    async def worker_refresh():
        worker_started.set()
        return await directory.active()

    async with asyncio.timeout(2):
        async with asyncio.TaskGroup() as tasks:
            old = tasks.create_task(directory.by_slug("nile-table"))
            await oldest_started.wait()
            rows.pop(0)
            newer = tasks.create_task(worker_refresh())
            await worker_started.wait()
            assert len(calls) == 2 and not newer.done()
            finish_oldest.set()
    assert old.result().slug == "nile-table"
    assert [tenant.slug for tenant in newer.result()] == ["cedar-grill"]
    assert await directory.by_slug("nile-table") is None
    assert len(calls) == 3


async def test_slow_snapshot_does_not_get_a_fresh_ttl_at_completion(clock):
    async def fetch(_query):
        clock.value += tenancy.CACHE_SECONDS
        return ROWS

    directory = tenancy.TenantDirectory(SimpleNamespace(fetch=fetch))
    with pytest.raises(TimeoutError):
        await directory.by_slug("nile-table")


@asynccontextmanager
async def websocket():
    inbox, outbox = asyncio.Queue(), asyncio.Queue()

    async def receive():
        return await inbox.get()

    async def send(frame):
        await outbox.put(frame)

    scope = {
        "type": "websocket", "path": "/r/nile-table/v1/ws", "root_path": "",
        "headers": [(b"host", b"test")], "query_string": b"", "subprotocols": ["dinehub.v1"],
    }
    await inbox.put({"type": "websocket.connect"})
    task = asyncio.create_task(main.app(scope, receive, send))
    try:
        yield inbox, outbox
    finally:
        await inbox.put({"type": "websocket.disconnect", "code": 1000})
        await asyncio.wait_for(task, 2)


@pytest.mark.parametrize("event_after_expiry", [False, True], ids=["idle", "event-in-flight"])
async def test_existing_websocket_stops_delivery_after_ttl(client, clock, event_after_expiry):
    token, _ = await staff_token(NILE, NILE_BRANCH, "manager")
    topic = f"branch.{NILE_BRANCH}.availability"
    event = {"topic": topic, "type": "updated"}

    async def next_frame(outbox):
        return await asyncio.wait_for(outbox.get(), 2)

    async with websocket() as (inbox, outbox):
        assert (await next_frame(outbox))["type"] == "websocket.accept"
        await inbox.put({"type": "websocket.receive", "text": json.dumps({
            "type": "authenticate", "id": str(uuid4()), "sessionToken": token,
        })})
        assert json.loads((await next_frame(outbox))["text"])["type"] == "authenticated"
        await inbox.put({"type": "websocket.receive", "text": json.dumps({
            "type": "subscribe", "id": str(uuid4()), "topic": topic,
        })})
        assert json.loads((await next_frame(outbox))["text"])["type"] == "subscribed"
        await main.app.state.redis.publish(CHANNEL, json.dumps(event))
        assert json.loads((await next_frame(outbox))["text"]) == event

        await set_nile_status("suspended")
        clock.value += tenancy.CACHE_SECONDS
        # Even if the socket is already waiting in Redis, an event arriving
        # after expiry must trigger revalidation before it reaches the client.
        if event_after_expiry:
            await main.app.state.redis.publish(CHANNEL, json.dumps(event))
        assert json.loads((await next_frame(outbox))["text"])["code"] == "UNAUTHENTICATED"
        closed = await next_frame(outbox)
        assert closed["type"] == "websocket.close" and closed["code"] == 4401
