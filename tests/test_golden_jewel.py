"""Golden Jewel is the tenant the demo opens on, with an identity of its own.

These tests are the automated evidence for the change: a bare host name resolves to
Golden Jewel, every seeded tenant serves real dark-mode colours instead of leaving
the clients on their own fallbacks, and the logo is published as an absolute url
that the API actually serves as a vector.
"""
import os
import re
from urllib.parse import urlparse

import httpx
import pytest
import pytest_asyncio

from backend.main import app
from backend.theme import DEFAULT_THEME

pytestmark = pytest.mark.asyncio
SLUG = "golden-jewel"
LOGO_PATH = "/assets/golden-jewel.svg"
HEX = re.compile(r"^#[0-9a-f]{6}$")
# The three tenants the seed ships: the two placeholders and the real one.
TENANTS = ("nile-table", "cedar-grill", SLUG)
# The palette the already-merged clients validate against.
CONTRACT = {
    "logoUrl", "primary", "secondary", "accent", "bg", "surface", "text",
    "bgDark", "surfaceDark", "textDark", "fontAr", "fontEn", "radius",
}


@pytest_asyncio.fixture
async def client():
    assert os.getenv("PGDATABASE") or os.getenv("DATABASE_URL"), "Set an isolated seeded test database."
    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as http:
            yield http


async def test_a_bare_host_opens_on_golden_jewel(client, monkeypatch):
    """No subdomain, no /r/<slug>, no configuration: the real tenant answers."""
    # The code's own fallback is under test, not whatever the runner exports.
    monkeypatch.delenv("DEFAULT_TENANT_SLUG", raising=False)
    response = await client.get("/v1/theme")
    assert response.status_code == 200, response.text
    body = response.json()
    assert (body["slug"], body["name"]) == (SLUG, "Golden Jewel")
    assert body["default"] is False, "Golden Jewel has a theme row of its own"

    # The placeholders stay tenants: each still answers on its own host name, so the
    # deployment is multi-tenant rather than renamed.
    for slug, name in (("nile-table", "Nile Table"), ("cedar-grill", "Cedar Grill")):
        other = await client.get("/v1/theme", headers={"Host": f"{slug}.test"})
        assert other.status_code == 200, other.text
        assert (other.json()["slug"], other.json()["name"]) == (slug, name)


async def test_every_tenant_serves_real_dark_mode_colours(client):
    """bgDark, surfaceDark and textDark are values, not nulls the clients fall back on."""
    assert set(DEFAULT_THEME) == CONTRACT
    for slug in TENANTS:
        response = await client.get(f"/r/{slug}/v1/theme")
        assert response.status_code == 200, response.text
        theme = response.json()["theme"]
        assert set(theme) == CONTRACT, slug
        for key in ("bgDark", "surfaceDark", "textDark"):
            value = theme[key]
            assert isinstance(value, str) and HEX.fullmatch(value), (slug, key, value)
        # A dark scheme, not the light one served twice.
        assert theme["bgDark"] != theme["bg"], slug
        assert theme["surfaceDark"] != theme["surface"], slug
        assert theme["textDark"] != theme["text"], slug

    # Golden Jewel's identity is the one the operator asked for: dark green and gold.
    jewel = (await client.get(f"/r/{SLUG}/v1/theme")).json()["theme"]
    assert (jewel["primary"], jewel["accent"], jewel["bg"]) == ("#0b3d2e", "#c9a227", "#f5f1e8")
    assert (jewel["fontAr"], jewel["fontEn"]) == ("Cairo", "Inter")


async def test_the_logo_is_published_absolute_and_actually_served(client):
    """A path in the database becomes a url both clients can load, and the file exists."""
    response = await client.get(f"/r/{SLUG}/v1/theme")
    assert response.status_code == 200, response.text
    logo = response.json()["theme"]["logoUrl"]
    parsed = urlparse(logo)
    assert parsed.scheme in {"http", "https"} and parsed.netloc, logo
    assert parsed.path == LOGO_PATH

    # The bare host publishes the same address, built from the request it answered.
    bare = await client.get("/v1/theme")
    assert bare.json()["theme"]["logoUrl"] == logo

    # No tenant hands a client a bare path it cannot resolve from its own origin.
    for slug in TENANTS:
        value = (await client.get(f"/r/{slug}/v1/theme")).json()["theme"]["logoUrl"]
        resolved = urlparse(value)
        assert resolved.scheme and resolved.netloc, (slug, value)

    # The logo is a real file, served to an unauthenticated image request.
    served = await client.get(LOGO_PATH)
    assert served.status_code == 200, served.text
    assert served.headers["content-type"].startswith("image/svg+xml")
    assert b"<svg" in served.content
    assert b"#0b3d2e" in served.content and b"#c9a227" in served.content
