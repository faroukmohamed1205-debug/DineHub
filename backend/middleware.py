"""Request middleware: tenant resolution and ABAC enforcement.

``TenantMiddleware`` resolves every request to exactly one tenant and rewrites a
``/r/<slug>`` prefix away before routing, so the same routes serve every tenant.
``AuthorizationMiddleware`` then consults the single Casbin policy file and
appends every denial to ``audit_events``. Nothing else decides tenancy.
"""
import json
from uuid import uuid4

from .core import Problem, error_response, log
from .tenancy import PLATFORM_PATHS, PUBLIC_PREFIXES, UnknownTenant, resolve

MAX_BODY = 65536


class TenantMiddleware:
    """Resolve the tenant from the subdomain or ``/r/<slug>`` and expose it."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] not in {"http", "websocket"}:
            return await self.app(scope, receive, send)
        application = scope["app"]
        directory = getattr(application.state, "tenants", None)
        if directory is None:
            return await self._fail(scope, receive, send, Problem("SERVICE_UNAVAILABLE", "Tenants are not loaded."))
        try:
            tenant, path = await resolve(directory, scope)
        except UnknownTenant:
            return await self._fail(scope, receive, send, Problem("NOT_FOUND", "The resource was not found."))
        scope = dict(scope)
        scope["path"] = path
        scope["raw_path"] = path.encode()
        scope.setdefault("state", {})["tenant"] = tenant
        return await self.app(scope, receive, send)

    async def _fail(self, scope, receive, send, problem):
        if scope["type"] == "websocket":
            await send({"type": "websocket.close", "code": 4401})
            return
        await error_response(problem, str(uuid4()))(scope, receive, send)


class Replay:
    """Feed an already-read request body back to the application."""

    def __init__(self, body):
        self._body = body

    async def __call__(self):
        body, self._body = self._body, None
        return {"type": "http.request", "body": body or b"", "more_body": False}


async def read_body(receive):
    chunks = []
    size = 0
    while True:
        message = await receive()
        if message["type"] != "http.request":
            break
        chunk = message.get("body", b"")
        chunks.append(chunk)
        size += len(chunk)
        if size > MAX_BODY or not message.get("more_body", False):
            break
    return b"".join(chunks), size


def payload_of(body):
    if not body:
        return {}
    try:
        parsed = json.loads(body)
    except (ValueError, UnicodeError, RecursionError):
        return {}
    return parsed if isinstance(parsed, dict) else {}


__all__ = ["MAX_BODY", "PLATFORM_PATHS", "PUBLIC_PREFIXES", "Replay", "TenantMiddleware", "payload_of", "read_body"]
