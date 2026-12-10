"""Tenant theming for the guest app and the staff dashboard."""
from fastapi import APIRouter, Request

from .core import ContractRoute

router = APIRouter(prefix="/v1", route_class=ContractRoute)

# Used only when a tenant has no theme of its own. The dark trio repeats the values
# the clients fall back to themselves, so a tenant without a palette still switches
# between light and dark cleanly.
DEFAULT_THEME = {
    "logoUrl": None,
    "primary": "#245344",
    "secondary": "#0b6754",
    "accent": "#c9a227",
    "bg": "#f8f3ea",
    "surface": "#fffcf6",
    "text": "#212a24",
    "bgDark": "#0f1613",
    "surfaceDark": "#17211c",
    "textDark": "#f2ede2",
    "fontAr": "Noto Sans Arabic",
    "fontEn": "Noto Sans",
    "radius": 18,
}


def absolute_logo(logo_url, base_url):
    """Publish a stored logo path as an address the client can load.

    The guest app, the staff dashboard and this API are served from three
    different origins, so a stored path such as ``/assets/golden-jewel.svg``
    means nothing to an image tag on either client. It is published absolute,
    built from the base url of the request that asked for the theme; a value that
    is already absolute is passed through untouched.
    """
    if not logo_url or "//" in logo_url:
        return logo_url
    return f"{base_url.rstrip('/')}/{logo_url.lstrip('/')}"


def theme_json(row, base_url=None):
    return {
        "logoUrl": absolute_logo(row["logo_url"], base_url) if base_url else row["logo_url"],
        "primary": row["primary"],
        "secondary": row["secondary"],
        "accent": row["accent"],
        "bg": row["bg"],
        "surface": row["surface"],
        "text": row["text"],
        "bgDark": row["bg_dark"],
        "surfaceDark": row["surface_dark"],
        "textDark": row["text_dark"],
        "fontAr": row["font_ar"],
        "fontEn": row["font_en"],
        "radius": row["radius"],
    }


@router.get("/theme")
async def current_theme(request: Request):
    """The resolved tenant's identity and palette.

    The clients read this on load and publish it as CSS variables, so no
    restaurant colour is ever hardcoded in the apps.
    """
    repo = request.state.repo
    async with repo.scoped() as db:
        row = await db.fetchrow("SELECT * FROM tenant_theme WHERE tenant_id = $1", repo.tenant.id)
    return {
        "slug": repo.tenant.slug,
        "name": repo.tenant.name,
        "theme": theme_json(row, str(request.base_url)) if row else dict(DEFAULT_THEME),
        "default": row is None,
    }
