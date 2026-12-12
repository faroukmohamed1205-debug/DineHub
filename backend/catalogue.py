"""Trusted menu choices, branch editing and immutable quote material."""

import json
from typing import Literal
from uuid import UUID

import asyncpg
from fastapi import APIRouter, Request
from pydantic import Field, StrictBool, StrictInt, TypeAdapter, ValidationError

from .core import ContractRoute, Problem, forbidden, invalid, missing, representation
from .directory import Text
from .models import Input, MAX_MONEY, Money, Timestamp

router = APIRouter(prefix="/v1", route_class=ContractRoute)


class Label(Input):
    id: str = Field(pattern=r"^[a-z0-9_-]{1,64}$")
    labelEn: Text
    labelAr: Text


class Choice(Label):
    pricePiastres: Money | None = None
    extraPiastres: Money = 0


class Group(Label):
    required: StrictBool
    maxSelections: StrictInt = Field(1, ge=1, le=50)
    choices: list[Choice] = Field(min_length=1, max_length=50)


class Category(Input):
    revision: StrictInt | None = None
    nameAr: Text
    nameEn: Text
    section: Literal["food", "drinks", "dessert"]
    sortOrder: StrictInt = Field(ge=0, le=32767)


class Dish(Input):
    revision: StrictInt | None = None
    categorySlug: str = Field(pattern=r"^[a-z][a-z0-9-]*$")
    name: Text
    nameAr: Text
    description: str
    descriptionAr: str
    imageUrl: str | None = Field(None, pattern=r"^(https://[^\s]+|/[^/\s][^\s]*)$")
    pricePiastres: Money
    prepMinutes: StrictInt = Field(ge=1, le=240)
    available: StrictBool
    soldOutUntil: Timestamp | None = None
    choiceGroups: list[Group] = Field(max_length=30)


GROUPS = TypeAdapter(list[Group])


def validate_groups(groups, price):
    if len({g.id for g in groups}) != len(groups):
        invalid("Group identifiers must be unique.")
    sizes = None
    for group in groups:
        ids = {c.id for c in group.choices}
        if len(ids) != len(group.choices) or group.maxSelections > len(ids):
            invalid("Check option identifiers and selection bounds.")
        prices = [c.pricePiastres for c in group.choices if c.pricePiastres is not None]
        if prices:
            if (
                sizes
                or len(prices) != len(ids)
                or group.maxSelections != 1
                or not group.required
                or min(prices) != price
            ):
                invalid("One required single-select price group must include the advertised minimum.")
            sizes = prices
    return max(sizes) if sizes else None


def quote(item, line):
    try:
        groups = GROUPS.validate_json(item["choice_groups"])
    except ValidationError:
        raise Problem("MENU_ITEM_UNAVAILABLE", "The menu options need review.") from None
    validate_groups(groups, item["price_piastres"])
    if set(line.selections) - {g.id for g in groups}:
        invalid("Unknown choice group.")
    price = item["price_piastres"]
    extra = 0
    selected = []
    for group in groups:
        ids = line.selections.get(group.id, [])
        requested = set(ids)
        if len(ids) != len(requested) or not int(group.required) <= len(ids) <= group.maxSelections:
            invalid("Check required choices and selection count.")
        if requested - {c.id for c in group.choices}:
            invalid("Unknown menu choice.")
        for choice in group.choices:
            if choice.id in requested:
                if choice.pricePiastres is not None:
                    price = choice.pricePiastres
                extra += choice.extraPiastres
                selected.append(
                    dict(
                        groupId=group.id, groupAr=group.labelAr, groupEn=group.labelEn, **choice.model_dump()
                    )
                )
    unit = price + extra
    if unit * line.quantity > MAX_MONEY:
        invalid("Line total exceeds the supported amount.")
    return (
        item["id"],
        item["name"],
        line.quantity,
        unit,
        item["prep_minutes"],
        item["name_ar"],
        json.dumps(selected),
        extra,
        line.notes,
    )


async def editor(db, request, branch):
    p = request.state.principal
    if p["role"] not in ("owner", "manager"):
        forbidden()
    if p["role"] == "manager" and p["branch_id"] != branch:
        missing()
    if not await db.fetchval("SELECT id FROM branches WHERE id=$1 FOR UPDATE", branch):
        missing()
    return p


async def audited(db, p, action, row):
    if not row:
        raise Problem("INVALID_STATE", "Reload the catalogue revision.")
    await db.execute(
        """INSERT INTO audit_events(tenant_id,actor_id,role,action,object,result)
        VALUES(current_tenant(),$1,$2,$3,$4,'allow')""",
        p["actor_id"],
        p["role"],
        action,
        json.dumps({"id": str(row["id"])}),
    )
    return representation(row)


@router.get("/branches/{branch}/categories")
async def categories(branch: UUID, request: Request):
    async with request.state.repo.scoped() as db:
        if not await db.fetchval("SELECT id FROM branches WHERE id=$1", branch):
            missing()
        rows = await db.fetch(
            """SELECT id,slug,name_ar,name_en,section,sort_order,xmin::text::bigint AS revision
            FROM menu_categories WHERE branch_id=$1 ORDER BY sort_order,slug""",
            branch,
        )
        return {"items": [representation(row) for row in rows]}


@router.put("/menu/{branch}/categories/{slug}")
async def write_category(branch: UUID, slug: str, body: Category, request: Request):
    import re

    if not re.fullmatch("[a-z][a-z0-9-]{0,63}", slug):
        invalid("Invalid category slug.")
    async with request.state.repo.scoped() as db:
        p = await editor(db, request, branch)
        args = (branch, slug, body.nameAr, body.nameEn, body.section, body.sortOrder)
        if body.revision is None:
            row = await db.fetchrow(
                """INSERT INTO menu_categories(branch_id,slug,name_ar,name_en,section,sort_order)
                VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING id,xmin::text::bigint AS revision""",
                *args
            )
        else:
            row = await db.fetchrow(
                """UPDATE menu_categories SET name_ar=$3,name_en=$4,section=$5,sort_order=$6
                WHERE branch_id=$1 AND slug=$2 AND xmin::text::bigint=$7 RETURNING id,xmin::text::bigint AS revision""",
                *args,
                body.revision
            )
        return await audited(db, p, "menu.category", row)


@router.get("/menu/{branch}/items/{item}")
async def read_item(branch: UUID, item: UUID, request: Request):
    async with request.state.repo.scoped() as db:
        await editor(db, request, branch)
        row = await db.fetchrow(
            "SELECT *,xmin::text::bigint AS revision FROM menu_items WHERE branch_id=$1 AND id=$2",
            branch,
            item,
        )
        if not row:
            missing()
        return representation(row)


@router.put("/menu/{branch}/items/{item}")
async def write_item(branch: UUID, item: UUID, body: Dish, request: Request):
    maximum = validate_groups(body.choiceGroups, body.pricePiastres)
    async with request.state.repo.scoped() as db:
        p = await editor(db, request, branch)
        if not await db.fetchval(
            "SELECT id FROM menu_categories WHERE branch_id=$1 AND slug=$2", branch, body.categorySlug
        ):
            invalid("Choose a category in this branch.")
        args = (
            branch,
            item,
            body.categorySlug,
            body.name,
            body.nameAr,
            body.description,
            body.descriptionAr,
            body.imageUrl,
            body.pricePiastres,
            maximum,
            body.prepMinutes,
            body.available,
            body.soldOutUntil,
            GROUPS.dump_json(body.choiceGroups, exclude_none=True).decode(),
        )
        if body.revision is None:
            try:
                row = await db.fetchrow(
                    """INSERT INTO menu_items(branch_id,id,category_slug,name,name_ar,description,
                    description_ar,image_url,price_piastres,price_max_piastres,prep_minutes,available,sold_out_until,choice_groups)
                    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id,xmin::text::bigint AS revision""",
                    *args
                )
            except asyncpg.UniqueViolationError:
                raise Problem("INVALID_STATE", "Choose a new item identifier.") from None
        else:
            row = await db.fetchrow(
                """UPDATE menu_items SET category_slug=$3,name=$4,name_ar=$5,description=$6,
                description_ar=$7,image_url=$8,price_piastres=$9,price_max_piastres=$10,prep_minutes=$11,available=$12,
                sold_out_until=$13,choice_groups=$14 WHERE branch_id=$1 AND id=$2 AND xmin::text::bigint=$15
                RETURNING id,xmin::text::bigint AS revision""",
                *args,
                body.revision
            )
        return await audited(db, p, "menu.item", row)
