"""The production proxy must reach the API for every path the API owns.

The API serves the health probe, the versioned ``/v1`` API, the tenant-prefixed
form of it (``/r/<slug>/v1/...``, which the API resolves from the request path),
and the public ``/assets/`` brand files. The web container serves everything else,
including the storefront page ``/r/<slug>`` itself.

A path that silently falls to the web container answers 404 in production even
though the API implements it, which is how the tenant-prefixed API and the brand
files were unreachable. This test reads the Caddyfile's matcher and asserts both
directions.
"""
from fnmatch import fnmatchcase
from pathlib import Path

import pytest

CADDYFILE = Path(__file__).resolve().parents[1] / "deploy" / "Caddyfile"

# Paths the API must answer behind the proxy.
API_OWNED_PATHS = [
    "/health",
    "/v1/theme",
    "/v1/reservations/00000000-0000-4000-8000-000000000001/transfer",
    "/r/golden-jewel/v1/theme",
    "/r/golden-jewel/v1/tables",
    "/assets/golden-jewel.svg",
]

# Paths that belong to the web service and must not be captured by the API matcher.
WEB_ONLY_PATHS = [
    "/",
    "/reception",
    "/dashboard",
    "/r/golden-jewel",
    "/r/golden-jewel/menu",
]


def api_patterns():
    """The path patterns of the Caddyfile's ``@api`` matcher."""
    for line in CADDYFILE.read_text(encoding="utf-8").splitlines():
        stripped = line.strip()
        if stripped.startswith("@api path"):
            return stripped.split()[2:]
    raise AssertionError("the Caddyfile defines no `@api path` matcher")


def matches(pattern, request_path):
    """Caddy's path matcher: an exact name, or a ``*`` wildcard."""
    if pattern.endswith("/*"):
        return request_path == pattern[:-2] or fnmatchcase(request_path, pattern)
    return fnmatchcase(request_path, pattern)


def routed_to_api(request_path):
    return any(matches(pattern, request_path) for pattern in api_patterns())


@pytest.mark.parametrize("request_path", API_OWNED_PATHS)
def test_api_owned_paths_reach_the_api(request_path):
    assert routed_to_api(request_path), (
        f"{request_path} falls through to the web container in production"
    )


@pytest.mark.parametrize("request_path", WEB_ONLY_PATHS)
def test_storefront_paths_stay_on_the_web_service(request_path):
    assert not routed_to_api(request_path), (
        f"{request_path} is captured by the API matcher but belongs to the web service"
    )
