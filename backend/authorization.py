"""ABAC authorization, enforced once for every request.

The policy lives in one file, ``backend/policies/policy.csv``, and is evaluated
by Casbin. ``AuthorizationMiddleware`` is the only caller: endpoints never filter
by tenant themselves, and every denial - including every cross-tenant attempt -
is appended to ``audit_events``.
"""
import json
from pathlib import Path
from uuid import uuid4

import casbin

from . import audit
from .core import Problem, error_response, log
from .middleware import PLATFORM_PATHS, PUBLIC_PREFIXES, Replay, read_body
from .tenancy import UnknownTenant  # noqa: F401 - re-exported for callers

POLICY_DIR = Path(__file__).with_name("policies")
READ_METHODS = frozenset({"GET", "HEAD"})
MAX_BODY = 65536
MAX_MONEY = 9007199254740991

# Per-role discount ceiling in piastres, published to the policy as an attribute.
DISCOUNT_CEILINGS = {
    "platform_admin": 0,
    "owner": MAX_MONEY,
    "manager": 20000,
    "reception": 5000,
    "kitchen": 0,
    "customer": 0,
    "anonymous": 0,
}


def load_enforcer():
    """Load the single model and policy pair that every request is checked against."""
    return casbin.Enforcer(str(POLICY_DIR / "model.conf"), str(POLICY_DIR / "policy.csv"))


class Attributes:
    """Attribute bag handed to Casbin; ``r.sub.role`` style access reads these."""

    def __init__(self, **values):
        self.__dict__.update(values)

    def __repr__(self):
        return f"Attributes({self.__dict__})"


def action_of(method, path):
    """Map an HTTP request onto the action vocabulary used by the policy."""
    if method in READ_METHODS:
        return "read"
    if method == "DELETE":
        return "delete"
    if path.endswith("/refund"):
        return "refund"
    if path.endswith("/discount"):
        return "discount"
    # Reception's deposit decisions are their own action: a role that may edit a
    # reservation still may not rule on a transfer unless the policy says so.
    if path.endswith("/confirm") or path.endswith("/reject"):
        return "review"
    if method == "POST" and (path.endswith("/payments") or path == "/v1/webhooks/wallet"):
        return "pay"
    if path in {"/v1/sessions", "/v1/auth/login", "/v1/auth/refresh", "/v1/auth/logout"}:
        return "login"
    if method in {"PATCH", "PUT"}:
        return "update"
    return "create"


def role_of(principal):
    if principal is None:
        return "anonymous"
    role = principal.get("role")
    if role:
        return role
    # Legacy guest sessions carry a phone and no staff role.
    return "customer" if principal.get("phone") else "anonymous"


def audit_role(role):
    """audit_events.role is the app_role enum, which has no anonymous member."""
    return "customer" if role == "anonymous" else role


def forged_tenant(payload, tenant_id):
    """Return the forged value when the body tries to pick another tenant."""
    for key in ("tenantId", "tenant_id"):
        if key in payload and str(payload[key]) != str(tenant_id):
            return payload[key]
    return None


def discount_of(payload):
    value = payload.get("discountPiastres", 0)
    return value if isinstance(value, int) and not isinstance(value, bool) else 0


class AuthorizationMiddleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        path = scope.get("path", "/")
        # Health probes and the brand assets the clients load with a plain image
        # request are served without a credential; every other path is checked.
        if path in PLATFORM_PATHS or path.startswith(PUBLIC_PREFIXES):
            return await self.app(scope, receive, send)
        state = scope.setdefault("state", {})
        tenant = state.get("tenant")
        application = scope["app"]
        body, size = await read_body(receive)
        if size > MAX_BODY:
            return await self._reject(scope, send, Problem("PAYLOAD_TOO_LARGE", "JSON bodies are limited to 64 KiB."))
        if tenant is None:
            return await self._reject(scope, send, Problem("SERVICE_UNAVAILABLE", "The tenant could not be resolved."))
        repo = application.state.repo_for(tenant)
        state["repo"] = repo
        method = scope.get("method", "GET")
        action = action_of(method, path)
        try:
            principal = await self._principal(repo, scope)
        except Problem as problem:
            await self._note(repo, None, scope, path, action, {"reason": problem.code})
            return await self._reject(scope, send, problem)
        state["principal"] = principal
        role = role_of(principal)
        state["role"] = role

        if principal is not None and str(principal.get("tenant_id")) != str(tenant.id):
            await self._note(repo, principal, scope, path, action, {"crossTenant": True, "reason": "token for another tenant"})
            return await self._reject(scope, send, Problem("FORBIDDEN", "Your role cannot perform this operation."))

        payload = self._payload(body)
        foreign = forged_tenant(payload, tenant.id)
        if foreign is not None:
            await self._note(repo, principal, scope, path, action, {"crossTenant": True, "reason": "tenant override"})
            return await self._reject(scope, send, Problem("FORBIDDEN", "Your role cannot perform this operation."))

        shift_open = action == "refund" and await self._shift_open(repo, principal)
        subject = Attributes(
            role=role,
            tenantId=str(tenant.id),
            branchId=str(principal.get("branch_id") or "") if principal else "",
            discountCeilingPiastres=DISCOUNT_CEILINGS.get(role, 0),
            shiftOpen=shift_open,
            platform=bool(principal and principal.get("platform")),
            authenticated=principal is not None,
        )
        obj = Attributes(
            path=path,
            tenantId=str(tenant.id),
            discountPiastres=discount_of(payload),
            method=method,
        )
        try:
            allowed = application.state.enforcer.enforce(subject, obj, action)
        except Exception:  # a broken policy must never silently allow
            log.exception("ABAC evaluation failed")
            allowed = False
        if not allowed:
            await self._note(repo, principal, scope, path, action, {"role": role})
            if principal is None:
                # No credential at all is a missing login, not a forbidden role.
                return await self._reject(scope, send, Problem("UNAUTHENTICATED", "Valid credentials are required."))
            return await self._reject(scope, send, Problem("FORBIDDEN", "Your role cannot perform this operation."))
        return await self.app(scope, Replay(body), send)

    # -- helpers ---------------------------------------------------------------
    @staticmethod
    def _payload(body):
        if not body:
            return {}
        try:
            parsed = json.loads(body)
        except (ValueError, UnicodeError, RecursionError):
            return {}
        return parsed if isinstance(parsed, dict) else {}

    async def _principal(self, repo, scope):
        from .core import authenticate

        header = ""
        for key, value in scope.get("headers", ()):
            if key == b"authorization":
                header = value.decode("latin-1")
                break
        if not header:
            return None
        parts = header.split()
        if len(parts) != 2 or parts[0].lower() != "bearer":
            return None
        async with repo.scoped() as db:
            return await authenticate(db, parts[1])

    async def _shift_open(self, repo, principal):
        staff_id = principal.get("staff_id") if principal else None
        if not staff_id:
            return False
        async with repo.scoped() as db:
            return bool(await db.fetchval(
                "SELECT EXISTS(SELECT 1 FROM shifts WHERE tenant_id = $1 AND staff_id = $2 AND closed_at IS NULL)",
                repo.tenant.id, staff_id,
            ))

    async def _note(self, repo, principal, scope, path, action, obj):
        role = role_of(principal)
        async with repo.scoped() as db:
            await audit.record(
                db,
                tenant_id=repo.tenant.id,
                actor_id=(principal or {}).get("actor_id"),
                role=audit_role(role),
                ip=_ip(scope),
                action=f"{scope.get('method', 'GET')} {path} -> {action}",
                obj=obj,
                result="deny",
            )

    async def _reject(self, scope, send, problem):
        await error_response(problem, str(uuid4()))(scope, _noop_receive, send)


def _ip(scope):
    for key, value in scope.get("headers", ()):
        if key == b"x-forwarded-for":
            return value.decode("latin-1").split(",", 1)[0].strip()
    client = scope.get("client") or ()
    return client[0] if client else None


async def _noop_receive():
    return {"type": "http.disconnect"}
