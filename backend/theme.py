"""Tenant theming for the guest app and the staff dashboard."""
from fastapi import APIRouter, Request

from .core import ContractRoute

router = APIRouter(prefix="/v1", route_class=ContractRoute)

# Used only when a tenant has no theme of its own.
DEFAULT_THEME = {
    "logoUrl": None,
    "primary": "#245344",
    "secondary": "#0b6754",
    "accent": "#c9a227",
    "bg": "#f8f3ea",
    "surface": "#fffcf6",
    "text": "#212a24",
    "fontAr": "Noto Sans Arabic",
    "fontEn": "Noto Sans",
    "radius": 18,
}


def theme_json(row):
    return {
        "logoUrl": row["logo_url"],
        "primary": row["primary"],
        "secondary": row["secondary"],
        "accent": row["accent"],
        "bg": row["bg"],
        "surface": row["surface"],
        "text": row["text"],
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
        "theme": theme_json(row) if row else dict(DEFAULT_THEME),
        "default": row is None,
    }
