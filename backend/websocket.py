import asyncio
import json
from collections import deque
from contextlib import suppress
from uuid import UUID, uuid4

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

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


@router.websocket("/v1/ws")
async def websocket(ws: WebSocket):
    if PROTOCOL not in ws.scope.get("subprotocols", []):
        await ws.send_denial_response(error_response(
            Problem("INVALID_REQUEST", "The dinehub.v1 subprotocol is required."), str(uuid4()),
        ))
        return
    await ws.accept(subprotocol=PROTOCOL)
    db, redis = ws.app.state.db, ws.app.state.redis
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
            principal = await authenticate(db, token)
        async with redis.pubsub() as pubsub:
            await pubsub.subscribe(CHANNEL)
            await ws.send_json({"type": "authenticated", "id": command_id, "expiresAt": principal["expires_at"].isoformat()})
            topics = set()
            recent = deque([now().timestamp()])
            violations = 0
            reader = asyncio.create_task(command(ws))
            while True:
                principal = await authenticate(db, token)
                event = await pubsub.get_message(ignore_subscribe_messages=True, timeout=0.25)
                if event:
                    payload = json.loads(event["data"])
                    topic = payload["topic"]
                    if topic in topics:
                        try:
                            await topic_access(db, await authenticate(db, token), topic)
                        except Problem as exc:
                            if exc.code == "UNAUTHENTICATED":
                                raise
                            topics.discard(topic)
                        else:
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
                    await topic_access(db, await authenticate(db, token), topic)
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
