import asyncio
import json
from collections import deque
from contextlib import suppress
from uuid import UUID, uuid4

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from . import audit
from .authorization import audit_role, role_of
from .core import CHANNEL, Problem, authenticate, error_response, forbidden, invalid, log, missing, now, unique_fields
from .reservations import exists, reservation, reservation_access

router = APIRouter()
PROTOCOL = "dinehub.v1"


async def command(ws):
    frame = await ws.receive()
    if frame["type"] == "websocket.disconnect":
        raise WebSocketDisconnect(frame["code"])
    if frame.get("bytes") is not None:
        await ws.close(1003)
        raise WebSocketDisconnect(1003)
    raw = frame["text"]
    if len(raw.encode()) > 16384:
        await ws.close(1009)
        raise WebSocketDisconnect(1009)
    try:
        payload = json.loads(raw, object_pairs_hook=unique_fields)
        if not isinstance(payload, dict):
            raise ValueError()
        UUID(payload["id"])
        return payload
    except (ValueError, TypeError, KeyError, AttributeError, RecursionError):
        invalid("Send a JSON command with a UUID id.")


async def send_error(ws, problem, command_id=None):
    payload = {"type": "error", "code": problem.code, "message": problem.message}
    if command_id:
        payload["id"] = command_id
    await ws.send_json(payload)


async def topic_access(db, principal, topic):
    if len(topic) > 100:
        invalid("Invalid topic.")
    parts = topic.split(".")
    try:
        resource = UUID(parts[1])
        if str(resource) != parts[1]:
            raise ValueError()
    except (ValueError, IndexError):
        invalid("Invalid topic.")
    if len(parts) == 2 and parts[0] == "reservation":
        reservation_access(principal, await reservation(db, resource))
        return
    if len(parts) != 3 or parts[0] != "branch" or parts[2] not in {"availability", "kitchen", "reservations"}:
        invalid("Invalid topic.")
    await exists(db, "branches", resource)
    if parts[2] == "availability":
        return
    if principal["branch_id"] and principal["branch_id"] != resource:
        missing()
    roles = {"kitchen", "manager"} if parts[2] == "kitchen" else {"reception", "manager"}
    if principal["role"] not in roles:
        forbidden()


def ip_of(ws):
    for key, value in ws.scope.get("headers", ()):
        if key == b"x-forwarded-for":
            return value.decode("latin-1").split(",", 1)[0].strip()
    client = ws.scope.get("client") or ()
    return client[0] if client else None


async def principal_of(ws, repo, token):
    """Authenticate inside the tenant boundary and refuse another tenant's token."""
    async with repo.scoped() as db:
        principal = await authenticate(db, token)
        if str(principal.get("tenant_id")) != str(repo.tenant.id):
            # A socket is not an HTTP request, so the authorization middleware
            # never sees it; the cross-tenant attempt is appended here instead.
            await audit.record(
                db, tenant_id=repo.tenant.id, actor_id=principal.get("actor_id"),
                role=audit_role(role_of(principal)), ip=ip_of(ws),
                action="WS /v1/ws -> authenticate",
                obj={"crossTenant": True, "tokenTenantId": str(principal.get("tenant_id"))},
                result="deny",
            )
            forbidden()
        return principal


async def authorised_topic(ws, repo, token, topic):
    """Authenticate and authorise a topic on one scoped connection."""
    async with repo.scoped() as db:
        principal = await authenticate(db, token)
        if str(principal.get("tenant_id")) != str(repo.tenant.id):
            await audit.record(
                db, tenant_id=repo.tenant.id, actor_id=principal.get("actor_id"),
                role=audit_role(role_of(principal)), ip=ip_of(ws),
                action=f"WS /v1/ws {topic} -> read",
                obj={"crossTenant": True, "tokenTenantId": str(principal.get("tenant_id"))},
                result="deny",
            )
            forbidden()
        await topic_access(db, principal, topic)


async def require_active_tenant(ws, tenant):
    active = await ws.app.state.tenants.by_slug(tenant.slug)
    if active is None or active.id != tenant.id:
        raise Problem("UNAUTHENTICATED", "The restaurant is unavailable.")


@router.websocket("/v1/ws")
async def websocket(ws: WebSocket):
    if PROTOCOL not in ws.scope.get("subprotocols", []):
        await ws.send_denial_response(error_response(
            Problem("INVALID_REQUEST", "The dinehub.v1 subprotocol is required."), str(uuid4()),
        ))
        return
    tenant = getattr(ws.state, "tenant", None)
    if tenant is None:
        await ws.close(4401)
        return
    await ws.accept(subprotocol=PROTOCOL)
    repo, redis = ws.app.state.repo_for(tenant), ws.app.state.redis
    command_id = None
    reader = None
    try:
        async with asyncio.timeout(5):
            first = await command(ws)
            command_id = first["id"]
            if set(first) != {"type", "id", "sessionToken"} or first["type"] != "authenticate":
                invalid("Authenticate with the first frame.")
            token = first["sessionToken"]
            if not isinstance(token, str):
                invalid("The session token must be a string.")
            principal = await principal_of(ws, repo, token)
        async with redis.pubsub() as pubsub:
            await pubsub.subscribe(CHANNEL)
            await require_active_tenant(ws, tenant)
            await ws.send_json({"type": "authenticated", "id": command_id, "expiresAt": principal["expires_at"].isoformat()})
            topics = set()
            recent = deque([now().timestamp()])
            violations = 0
            reader = asyncio.create_task(command(ws))
            while True:
                await require_active_tenant(ws, tenant)
                await principal_of(ws, repo, token)
                event = await pubsub.get_message(ignore_subscribe_messages=True, timeout=0.25)
                if event:
                    payload = json.loads(event["data"])
                    topic = payload["topic"]
                    if topic in topics:
                        try:
                            await authorised_topic(ws, repo, token, topic)
                        except Problem as exc:
                            if exc.code == "UNAUTHENTICATED":
                                raise
                            topics.discard(topic)
                        else:
                            await require_active_tenant(ws, tenant)
                            await ws.send_json(payload)
                if not reader.done():
                    continue
                command_id = None
                try:
                    body = reader.result()
                    command_id = body["id"]
                    current = now().timestamp()
                    while recent and recent[0] <= current - 60:
                        recent.popleft()
                    if len(recent) >= 60:
                        violations += 1
                        if violations >= 3:
                            await ws.close(4408)
                            return
                        raise Problem("RATE_LIMITED", "Too many commands.")
                    recent.append(current)
                    violations = 0
                    if set(body) != {"type", "id", "topic"} or body["type"] not in {"subscribe", "unsubscribe"}:
                        invalid("Expected a subscribe or unsubscribe command.")
                    topic = body["topic"]
                    if not isinstance(topic, str):
                        invalid("Invalid topic.")
                    await require_active_tenant(ws, tenant)
                    await authorised_topic(ws, repo, token, topic)
                    if body["type"] == "subscribe":
                        if topic not in topics and len(topics) >= 50:
                            raise Problem("RATE_LIMITED", "The connection already has 50 subscriptions.")
                        topics.add(topic)
                        reply = "subscribed"
                    else:
                        topics.discard(topic)
                        reply = "unsubscribed"
                    await ws.send_json({"type": reply, "id": command_id, "topic": topic})
                except Problem as exc:
                    if exc.code == "UNAUTHENTICATED":
                        raise
                    await send_error(ws, exc, command_id)
                reader = asyncio.create_task(command(ws))
    except WebSocketDisconnect:
        pass
    except TimeoutError:
        await ws.close(4401)
    except Problem as exc:
        await send_error(ws, exc, command_id)
        await ws.close(4401)
    except Exception:
        log.exception("WebSocket failed")
        with suppress(RuntimeError):
            await ws.close(1011)
    finally:
        if reader:
            reader.cancel()
            with suppress(asyncio.CancelledError, WebSocketDisconnect, Problem):
                await reader
