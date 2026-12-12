import asyncio
import base64
import hashlib
import json
import logging
import os
import secrets
from datetime import UTC, datetime
from uuid import UUID, uuid4

import asyncpg
import jwt
from fastapi import Request
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from redis.exceptions import RedisError

from .security import decode_access

log = logging.getLogger(__name__)
CHANNEL = "dinehub:changes"

STATUS = {
    "INVALID_REQUEST": 400, "IDEMPOTENCY_KEY_REQUIRED": 400,
    "UNAUTHENTICATED": 401, "FORBIDDEN": 403, "NOT_FOUND": 404,
    "METHOD_NOT_ALLOWED": 405, "PAYLOAD_TOO_LARGE": 413,
    "UNSUPPORTED_MEDIA_TYPE": 415, "RATE_LIMITED": 429,
    "OUTSIDE_SERVICE_HOURS": 409, "TABLE_OCCUPIED": 409, "EXTENSION_CONFLICT": 409,
    "INTERNAL_ERROR": 500, "SERVICE_UNAVAILABLE": 503,
}


class Problem(Exception):
    def __init__(self, code, message):
        self.code = code
        self.message = message


def error_response(problem, request_id, headers=None):
    headers = dict(headers or {})
    if problem.code == "UNAUTHENTICATED":
        headers["WWW-Authenticate"] = "Bearer"
    elif problem.code == "RATE_LIMITED":
        headers["Retry-After"] = "60"
    return JSONResponse(
        {"error": {"code": problem.code, "message": problem.message, "requestId": request_id}},
        status_code=STATUS.get(problem.code, 409), headers=headers,
    )


def invalid(message):
    raise Problem("INVALID_REQUEST", message)


def missing():
    raise Problem("NOT_FOUND", "The resource was not found.")


def forbidden():
    raise Problem("FORBIDDEN", "Your role cannot perform this operation.")


def unauthorized():
    raise Problem("UNAUTHENTICATED", "Valid credentials are required.")


def now():
    return datetime.now(UTC)


def token_hash(value):
    return hashlib.sha256(value.encode()).digest()


async def rate_limit(redis, identity, maximum):
    key = f"dinehub:rate:{identity}:{int(now().timestamp()) // 60}"
    async with redis.pipeline(transaction=True) as pipe:
        count, _ = await pipe.incr(key).expire(key, 61).execute()
    if count > maximum:
        raise Problem("RATE_LIMITED", "Too many requests. Try again shortly.")


class ContractRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()
        has_body = self.body_field is not None

        async def run(request: Request):
            request.state.request_id = str(uuid4())
            seen = set()
            for key, _ in request.query_params.multi_items():
                if key in seen:
                    invalid("Query parameters must occur at most once.")
                seen.add(key)
            allowed_query = {
                "onboarding_list": {"after"},
                "restaurants": {"limit", "cursor"},
                "branches": {"limit", "cursor"},
                "branch_tables": {"limit", "cursor"},
                "directory_restaurants": {"page", "pageSize", "area", "cuisine", "priceRange",
                                          "q", "available", "openNow", "sort"},
                "directory_areas": {"page", "pageSize"},
                "directory_cuisines": {"page", "pageSize"},
                "menu": {"limit", "cursor"},
                "availability": {"limit", "cursor", "startAt", "endAt", "partySize", "mood", "nowOnly"},
                "reservations": {"limit", "cursor", "status"},
                "reservation_orders": {"limit", "cursor"},
                "management_list": {"limit", "cursor"},
                "resources": {"limit", "cursor"},
                "kitchen": {"limit", "cursor"},
                "reservation_payments": {"limit", "cursor"},
                "transfers": {"limit", "cursor", "status"},
                "my_bookings": {"page", "pageSize"},
                "my_orders": {"page", "pageSize"},
                "my_favorites": {"page", "pageSize"},
            }.get(self.endpoint.__name__, set())
            if seen - allowed_query:
                invalid("Unexpected query parameter.")

            body = bytearray()
            async for chunk in request.stream():
                body.extend(chunk)
                if len(body) > 65536:
                    raise Problem("PAYLOAD_TOO_LARGE", "JSON bodies are limited to 64 KiB.")
            if body and not has_body:
                invalid("This route does not accept a body.")
            if has_body and request.headers.get("content-type", "").split(";", 1)[0].strip().lower() != "application/json":
                raise Problem("UNSUPPORTED_MEDIA_TYPE", "Use Content-Type: application/json.")
            if body:
                try:
                    json.loads(body, object_pairs_hook=unique_fields, parse_constant=reject_constant)
                except (ValueError, UnicodeError, RecursionError):
                    invalid("The JSON body is invalid.")
            # Starlette's cached body is reused by FastAPI and the webhook verifier.
            request._body = bytes(body)
            ip = request.client.host if request.client else "unknown"
            maximum = 30 if self.endpoint.__name__ in {"create_session", "create_demo_session", "login"} else 300
            await rate_limit(request.app.state.redis, f"{maximum}:{ip}", maximum)
            return await handler(request)

        return run


def unique_fields(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("Duplicate fields")
    return result


def reject_constant(value):
    raise ValueError(value)


# Opaque session tokens stay supported so a session minted before Stage 10 keeps
# working; new clients carry a 15 minute JWT instead. The join is tenant-scoped
# like every other tenant-owned read.
SESSION_SQL = """
SELECT s.id, decrypt_pii(c.phone_enc) AS phone, s.customer_id, s.staff_id, s.platform_admin_id, s.tenant_id,
       s.expires_at, st.branch_id,
       CASE WHEN s.platform_admin_id IS NOT NULL THEN 'platform_admin'::text
            ELSE st.role::text END AS role,
       (s.platform_admin_id IS NOT NULL) AS platform,
       COALESCE(s.staff_id, s.platform_admin_id) AS actor_id
FROM sessions s LEFT JOIN staff st ON st.tenant_id = s.tenant_id AND st.id = s.staff_id
LEFT JOIN customers c ON c.tenant_id = s.tenant_id AND c.id = s.customer_id
WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > clock_timestamp()
AND (s.staff_id IS NULL OR st.enabled)
"""


def principal_from_claims(claims):
    """Shape a JWT claim set like a session row, so callers see one principal."""
    role = claims.get("role")
    actor = UUID(claims["actor"]) if claims.get("actor") else None
    return {
        "id": None,
        "phone": claims.get("phone"),
        "staff_id": actor if role in {"owner", "manager", "reception", "kitchen"} else None,
        "platform_admin_id": actor if role == "platform_admin" else None,
        "tenant_id": UUID(claims["tenant"]),
        "expires_at": datetime.fromtimestamp(claims["exp"], UTC),
        "branch_id": UUID(claims["branch"]) if claims.get("branch") else None,
        "role": role,
        "platform": role == "platform_admin",
        "actor_id": actor,
    }


async def authenticate(db, token):
    """Resolve a bearer token to a principal: a 15 minute JWT or a session token."""
    if not token or len(token) > 4096:
        unauthorized()
    if token.count(".") == 2:
        try:
            claims = decode_access(token)
        except jwt.PyJWTError:
            unauthorized()
        if claims.get("typ") != "access":
            unauthorized()
        principal = principal_from_claims(claims)
        if principal["staff_id"] and not await db.fetchval(
            """SELECT enabled FROM staff WHERE id=$1 AND role=$2
               AND branch_id IS NOT DISTINCT FROM $3::uuid AND auth_version=$4""",
            principal["staff_id"], principal["role"], principal["branch_id"], claims.get("ver", 0),
        ):
            unauthorized()
        return principal
    principal = await db.fetchrow(SESSION_SQL, token_hash(token))
    if principal is None:
        unauthorized()
    return principal


async def actor(request, db):
    """The authenticated principal, resolved once by the authorization middleware."""
    principal = getattr(request.state, "principal", None)
    if principal is not None:
        return principal
    auth = request.headers.get("authorization", "").split()
    if len(auth) != 2 or auth[0].lower() != "bearer":
        unauthorized()
    return await authenticate(db, auth[1])


def scope(principal):
    return principal["phone"] or str(principal["staff_id"] or principal["actor_id"])


async def verify_identity(app, proof):
    issuer = os.environ.get("IDENTITY_ISSUER")
    audience = os.environ.get("IDENTITY_AUDIENCE")
    if not issuer or not audience or not app.state.jwks:
        raise Problem("SERVICE_UNAVAILABLE", "Identity verification is unavailable.")
    try:
        signing_key = await asyncio.to_thread(app.state.jwks.get_signing_key_from_jwt, proof)
        return jwt.decode(
            proof, signing_key.key, algorithms=["RS256"], issuer=issuer, audience=audience,
            options={"require": ["exp", "iss", "aud", "sub"]},
        )
    except jwt.PyJWKClientConnectionError as exc:
        raise Problem("SERVICE_UNAVAILABLE", "Identity verification is temporarily unavailable.") from exc
    except jwt.PyJWTError:
        unauthorized()


def fingerprint(*values):
    payload = json.dumps(jsonable_encoder(values), separators=(",", ":"), sort_keys=True)
    return token_hash(payload)


async def keyed(db, request, principal, resource, body):
    raw = request.headers.get("Idempotency-Key")
    if raw is None:
        raise Problem("IDEMPOTENCY_KEY_REQUIRED", "Provide an Idempotency-Key header.")
    try:
        key = UUID(raw)
    except ValueError:
        invalid("Idempotency-Key must be a UUID.")
    digest = fingerprint(scope(principal), request.url.path, body)
    await db.execute(
        "SELECT pg_advisory_xact_lock(hashtextextended($1 || ':' || current_tenant()::text || ':' || $2::uuid::text, 9))",
        resource, key,
    )
    # Resource is selected by the caller from fixed internal table names.
    existing = await db.fetchrow(
        f"SELECT id, request_hash FROM {resource} WHERE tenant_id=current_tenant() AND idempotency_key=$1", key,
    )
    if existing and not secrets.compare_digest(existing["request_hash"], digest):
        raise Problem("IDEMPOTENCY_CONFLICT", "This idempotency key has already been used.")
    return key, digest, existing["id"] if existing else None


# A jsonb column arrives from the driver as text, and a client cannot render text as
# the structure it describes: the guest app draws a dish's choice groups as pickers
# from the array itself. The columns named here are decoded on the way out.
#
# The list is explicit rather than a pool-wide jsonb type codec because
# branches.service_hours is jsonb too and is written with json.dumps; a codec would
# encode it twice on write and change what service_hours.py receives on read.
JSON_COLUMNS = {"choice_groups", "selected_options"}


def representation(row, *omit):
    return {
        parts[0] + "".join(part.title() for part in parts[1:]):
            json.loads(value) if key in JSON_COLUMNS and isinstance(value, str) else value
        for key, value in row.items() if key not in omit
        for parts in [key.split("_")]
    }


async def page(db, request, sql, args=(), *, sort="id", descending=False, identity=None, render=representation):
    query = request.query_params
    try:
        limit = int(query.get("limit", "50"))
        if not 1 <= limit <= 100:
            raise ValueError()
        filters = dict(query)
        filters.pop("cursor", None)
        filters.pop("limit", None)
        signature = fingerprint(request.url.path, filters, identity).hex()
        where = ""
        values = list(args)
        if "cursor" in query:
            cursor = query["cursor"]
            decoded = json.loads(base64.b64decode(cursor, altchars=b"-_", validate=True))
            if not isinstance(decoded, list) or len(decoded) != 3 or decoded[0] != signature:
                raise ValueError()
            marker = UUID(decoded[1])
            operator = "<" if descending else ">"
            if sort == "id":
                where = f"WHERE id {operator} ${len(values) + 1}"
                values.append(marker)
            else:
                where = f"WHERE ({sort}, id) {operator} (${len(values) + 1}, ${len(values) + 2})"
                stamp = datetime.fromisoformat(decoded[2])
                if stamp.tzinfo is None:
                    raise ValueError()
                values.extend((stamp, marker))
    except (ValueError, TypeError, AttributeError, OverflowError):
        invalid("The page limit or cursor is invalid.")

    direction = "DESC" if descending else "ASC"
    order = f"{sort} {direction}" if sort == "id" else f"{sort} {direction}, id {direction}"
    rows = await db.fetch(
        f"SELECT * FROM ({sql}) AS results {where} ORDER BY {order} LIMIT ${len(values) + 1}",
        *values, limit + 1,
    )
    cursor = None
    if len(rows) > limit:
        last = rows[limit - 1]
        stamp = last[sort].isoformat() if sort != "id" else None
        cursor = base64.urlsafe_b64encode(json.dumps([signature, str(last["id"]), stamp]).encode()).decode()
    items = []
    for row in rows[:limit]:
        item = render(row)
        if hasattr(item, "__await__"):
            item = await item
        items.append(item)
    return {"items": items, "nextCursor": cursor}


def check_interval(start, end):
    if start <= now() or end <= start:
        invalid("Choose a future start and an end after the start.")


async def publish(redis, topics):
    """Report whether Redis accepted every invalidation in this batch."""
    try:
        for topic in sorted(set(topics)):
            message = {"type": "changed", "topic": topic, "occurredAt": now().isoformat()}
            await redis.publish(CHANNEL, json.dumps(message))
    except RedisError:
        log.warning("Unable to publish an invalidation", exc_info=True)
        return False
    return True


def reservation_topics(row):
    return [
        f"branch.{row['branch_id']}.availability",
        f"branch.{row['branch_id']}.reservations",
        f"reservation.{row['id']}",
    ]


def kitchen_topic(row):
    return f"branch.{row['branch_id']}.kitchen"


async def release_lock(redis, key, owner):
    try:
        await redis.eval(
            "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end",
            1, key, str(owner),
        )
    except RedisError:
        log.warning("Redis lock will clear through its TTL", exc_info=True)


async def acquire_table_lock(redis, key, owner):
    for _ in range(40):
        if await redis.set(key, str(owner), nx=True, ex=20):
            return
        await asyncio.sleep(0.05)
    raise Problem("SERVICE_UNAVAILABLE", "The table is busy. Retry shortly with the same key.")
