"""Tenant resolution.

A request resolves to exactly one tenant, from the host name
(``<slug>.example.com``) or from a ``/r/<slug>`` path prefix. Nothing in a
request body or query string can choose the tenant: a ``tenant_id`` sent by a
client is ignored, and the resolved tenant is what the repository boundary and
the row level policies use.
"""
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
    """Read-through cache over the active tenant directory.

    Only hits are cached: a tenant created while the process is running is found
    on the next request instead of after the cache expires.
    """

    def __init__(self, pool):
        self._pool = pool
        self._hits = {}
        self._loaded = 0.0

    async def _refresh(self, slug=None):
        if slug is None:
            rows = await self._pool.fetch("SELECT id, slug, name FROM public.active_tenant_directory")
        else:
            rows = await self._pool.fetch(
                "SELECT id, slug, name FROM tenants WHERE slug = $1 AND status = 'active'", slug,
            )
        found = {row["slug"]: Tenant(row["id"], row["slug"], row["name"]) for row in rows}
        self._hits.update(found)
        return found

    async def by_slug(self, slug):
        tenant = self._hits.get(slug)
        if tenant is not None:
            return tenant
        return (await self._refresh(slug)).get(slug)

    async def default(self):
        """The tenant used when the request names none.

        ``DEFAULT_TENANT_SLUG`` wins - Golden Jewel unless a deployment says
        otherwise - and otherwise the only active tenant is used, so a
        single-tenant deployment keeps working on a bare host name.
        """
        if monotonic() - self._loaded > CACHE_SECONDS:
            self._hits = await self._refresh()
            self._loaded = monotonic()
        slug = os.getenv("DEFAULT_TENANT_SLUG", "golden-jewel")
        tenant = self._hits.get(slug)
        if tenant is not None:
            return tenant
        active = list(self._hits.values())
        return active[0] if len(active) == 1 else None

    async def active(self):
        await self._refresh()
        return sorted(self._hits.values(), key=lambda tenant: tenant.slug)


async def resolve(directory, scope):
    """Resolve the request to a tenant and return (tenant, rewritten path)."""
    slug, path = split_route(scope.get("path", "/"))
    if slug is None:
        slug = slug_from_host(host_of(scope))
    if slug is None:
        tenant = await directory.default()
    else:
        tenant = await directory.by_slug(slug)
    if tenant is None:
        raise UnknownTenant(slug)
    return tenant, path
