"""Public projection of reviewed, tenant-owned directory profiles."""
import os
from datetime import timedelta
from typing import Annotated, Literal
from zoneinfo import ZoneInfoNotFoundError

from fastapi import APIRouter, Depends, Query, Request
from pydantic import Field, HttpUrl, StrictInt, StringConstraints, ValidationError, field_validator

from .core import ContractRoute, Problem, missing, now
from .models import Input, ServiceHours
from .service_hours import check_service_hours, schedule

router = APIRouter(prefix="/v1/directory", route_class=ContractRoute)
Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]


class Bilingual(Input):
    ar: Text
    en: Text


class Tag(Bilingual):
    slug: str = Field(pattern=r"^[a-z0-9][a-z0-9-]{0,63}$")


class Coordinates(Input):
    latitude: float = Field(strict=True, ge=-90, le=90)
    longitude: float = Field(strict=True, ge=-180, le=180)


class Profile(Input):
    name: Bilingual
    description: Bilingual
    city: Bilingual
    area: Tag
    cuisine: Tag
    logoUrl: HttpUrl
    coverUrl: HttpUrl
    priceRange: StrictInt = Field(ge=1, le=4)
    coordinates: Coordinates | None = None

    @field_validator("logoUrl", "coverUrl")
    @classmethod
    def public_image(cls, value):
        if value.scheme != "https" or value.username or value.password:
            raise ValueError("Expected public HTTPS image")
        return value


PUBLIC = """
    SELECT t.slug,b.restaurant_id,b.id,b.service_hours,b.time_zone,b.deposit_piastres,
           d.profile,(d.accepting_reservations AND (b.paused_until IS NULL OR b.paused_until<=now())) AS accepting_reservations
    FROM directory_profiles d
    JOIN tenants t ON t.id=d.tenant_id
    JOIN branches b ON (b.tenant_id,b.id)=(d.tenant_id,d.branch_id)
    WHERE t.status='active' AND d.published AND b.service_hours IS NOT NULL
      AND btrim(b.address)<>'' AND btrim(b.name)<>''
      AND EXISTS (SELECT FROM tables WHERE branch_id=b.id)
      AND EXISTS (SELECT FROM menu_items WHERE branch_id=b.id AND available AND (sold_out_until IS NULL OR sold_out_until<=now()))
      AND (b.deposit_piastres=0 OR EXISTS (SELECT FROM deposit_methods WHERE active))
"""


def project(row, instant):
    data = Profile.model_validate_json(row["profile"]).model_dump(mode="json")
    days = ServiceHours(days=schedule(row)).days
    if not days or not any(days):
        return None
    try:
        check_service_hours(row, instant, instant + timedelta(microseconds=1))
        opened = True
    except Problem as exc:
        if exc.code != "OUTSIDE_SERVICE_HOURS":
            raise
        opened = False
    return dict(data, restaurantId=row["restaurant_id"], branchId=row["id"], slug=row["slug"],
                timeZone=row["time_zone"], hours=schedule(row), openNow=opened,
                available=row["accepting_reservations"], depositPiastres=row["deposit_piastres"], rating=None)


async def listings(db, slug=None):
    """Called inside a scoped transaction, including from the favorites provider."""
    if os.getenv("DINEHUB_DIRECTORY") != "1":
        missing()
    instant = now()
    results = []
    tenants = await db.fetch("""
        SELECT id FROM tenants WHERE status='active' AND ($1::text IS NULL OR slug=$1) ORDER BY slug
    """, slug)
    for tenant in tenants:
        await db.execute("SELECT set_config('app.tenant_id',$1,true)", str(tenant["id"]))
        row = await db.fetchrow(PUBLIC)
        if row:
            try:
                item = project(row, instant)
            except (ValidationError, ZoneInfoNotFoundError, ValueError):
                continue
            if item:
                results.append(item)
    return results


async def collection(request: Request):
    async with request.state.repo.scoped() as db:
        return await listings(db)


def paginate(page: int = Query(1, ge=1), pageSize: int = Query(20, ge=1, le=100)):
    def render(items):
        start = (page-1)*pageSize
        return {"items": items[start:start+pageSize], "page": page, "pageSize": pageSize, "total": len(items)}
    return render


@router.get("/restaurants")
async def directory_restaurants(
    items=Depends(collection), render=Depends(paginate),
    q: str | None = Query(None, min_length=1, max_length=100),
    area: str | None = None, cuisine: str | None = None,
    priceRange: int | None = Query(None, ge=1, le=4),
    available: Literal["true", "false"] | None = None, openNow: Literal["true", "false"] | None = None,
    sort: Literal["nameAr", "nameEn", "priceRange"] = "nameAr",
):
    def matches(item):
        return (
            (q is None or any(q.casefold() in value.casefold()
                              for key in ("name", "description") for value in item[key].values()))
            and (area is None or item["area"]["slug"] == area)
            and (cuisine is None or item["cuisine"]["slug"] == cuisine)
            and (priceRange is None or item["priceRange"] == priceRange)
            and (available is None or item["available"] == (available == "true"))
            and (openNow is None or item["openNow"] == (openNow == "true"))
        )

    def order(item):
        value = item["priceRange"] if sort == "priceRange" else item["name"][sort[-2:].lower()].casefold()
        return value, item["slug"]

    return render(sorted(filter(matches, items), key=order))


@router.get("/restaurants/{slug}")
async def directory_detail(slug: str, request: Request):
    async with request.state.repo.scoped() as db:
        items = await listings(db, slug)
    if not items:
        missing()
    return items[0]


def tags(items, key):
    values = {item[key]["slug"]: item[key] for item in items}
    return [values[slug] for slug in sorted(values)]


@router.get("/areas")
async def directory_areas(items=Depends(collection), render=Depends(paginate)):
    return render(tags(items, "area"))


@router.get("/cuisines")
async def directory_cuisines(items=Depends(collection), render=Depends(paginate)):
    return render(tags(items, "cuisine"))
