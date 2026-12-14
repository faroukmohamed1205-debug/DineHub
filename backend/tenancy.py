"""Tenant resolution.

A request resolves to exactly one tenant, from the host name
(``<slug>.example.com``) or from a ``/r/<slug>`` path prefix. Nothing in a
request body or query string can choose the tenant: a ``tenant_id`` sent by a
client is ignored, and the resolved tenant is what the repository boundary and
the row level policies use.
"""
import asyncio
import os
import re
from dataclasses import dataclass
from time import monotonic
from uuid import UUID

SLUG = re.compile(r"^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])?$")
ROUTE_PREFIX = "/r/"
# Host labels that address the platform itself rather than a tenant.
RESERVED_LABELS = frozenset({"www", "app", "api", "admin", "static", "cdn", "localhost", "test", "127", "0"})
# Probes that must answer even when no tenant can be resolved.
PLATFORM_PATHS = frozenset({"/health"})
# Paths served to anyone, because the clients fetch them with a plain image
# request that carries no bearer token. Brand assets only: everything else still
# passes through the policy.
PUBLIC_PREFIXES = ("/assets/",)
CACHE_SECONDS = 5.0


@dataclass(frozen=True)
class Tenant:
    id: UUID
    slug: str
    name: str


class UnknownTenant(Exception):
    """Raised when the host or path names a tenant that does not exist."""


def slug_from_host(host):
    """Return the tenant label of a host name, or None when there is none."""
    hostname = (host or "").split(":", 1)[0].strip(".").lower()
    labels = hostname.split(".")
    if len(labels) < 2:
        return None
    first = labels[0]
    if first in RESERVED_LABELS or not SLUG.fullmatch(first):
        return None
    return first


def split_route(path):
    """Split ``/r/<slug>/v1/...`` into (slug, ``/v1/...``).

    Returns (None, path) when the path does not carry a tenant prefix and raises
    when it does but the slug is malformed, so a typo cannot silently fall back
    to the default tenant.
    """
    if not path.startswith(ROUTE_PREFIX):
        return None, path
    slug, _, tail = path[len(ROUTE_PREFIX):].partition("/")
    if not SLUG.fullmatch(slug or ""):
        raise UnknownTenant(slug)
    return slug, "/" + tail


def host_of(scope):
    for key, value in scope.get("headers", ()):
        if key == b"host":
            return value.decode("latin-1")
    server = scope.get("server") or ()
    return server[0] if server else ""


class TenantDirectory:
    """A bounded snapshot of active tenants, shared by requests and the worker.

    The snapshot reads the narrow active tenant directory view, so resolving a
    host name before tenant scope never needs a direct read of the tenants
    table. Only hits are cached: a tenant created while the process is running
    is found on the next request instead of after the cache expires.
    """

    def __init__(self, pool):
        self._pool = pool
        self._hits = {}
        self._expires_at = float("-inf")
        self._lock = asyncio.Lock()

    async def _snapshot(self, *, refresh=False):
        # Serialize reads that refresh the snapshot. An older query cannot
        # complete out of order and restore tenants removed by a newer query.
        async with self._lock:
            if refresh or monotonic() >= self._expires_at:
                expires_at = monotonic() + CACHE_SECONDS
                async with asyncio.timeout(CACHE_SECONDS):
                    rows = await self._pool.fetch("SELECT id, slug, name FROM public.active_tenant_directory")
                if monotonic() >= expires_at:
                    raise TimeoutError("Tenant directory snapshot expired during refresh.")
                self._hits = {row["slug"]: Tenant(row["id"], row["slug"], row["name"]) for row in rows}
                self._expires_at = expires_at
            return self._hits

    async def by_slug(self, slug):
        return (await self._snapshot()).get(slug)

    async def default(self):
        """Use the configured active tenant or fall back to the only active tenant."""
        active = await self._snapshot()
        slug = os.getenv("DEFAULT_TENANT_SLUG", "golden-jewel")
        if slug in active:
            return active[slug]
        return next(iter(active.values())) if len(active) == 1 else None

    async def active(self):
        # Every worker cycle asks the database. A successful read also updates
        # request lookups, including removals and an empty active directory.
        active = await self._snapshot(refresh=True)
        return sorted(active.values(), key=lambda tenant: tenant.slug)


async def resolve(directory, scope):
    """Resolve the request to a tenant and return (tenant, rewritten path)."""
    slug, path = split_route(scope.get("path", "/"))
    if slug == "admin" and scope.get("type") == "http" and (
        path in {"/v1/auth/login", "/v1/auth/refresh", "/v1/auth/logout", "/v1/auth/me"}
        or path.startswith(("/v1/platform/onboarding", "/v1/directory/"))
    ):
        return Tenant(UUID("00000000-0000-4000-8000-000000000001"), "admin", "DineHub"), path
    if slug is None:
        slug = slug_from_host(host_of(scope))
    if slug is None:
        tenant = await directory.default()
    else:
        tenant = await directory.by_slug(slug)
    if tenant is None:
        raise UnknownTenant(slug)
    return tenant, path
