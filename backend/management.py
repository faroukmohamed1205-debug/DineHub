"""Branch management with tenant RLS, branch checks and optimistic concurrency."""

import json
import secrets
from typing import Literal
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, Request
from pydantic import Field, StrictBool, StrictInt

from .core import ContractRoute, Problem, forbidden, invalid, missing, now, page, token_hash, unauthorized
from .directory import Profile, Text
from .models import Input, Money, Mood, ServiceHours, Timestamp
from .security import hash_password

router = APIRouter(prefix="/v1", route_class=ContractRoute)
BASE = "/management/branches"
Role = Literal["manager", "kitchen", "reception"]


class Branch(Input):
    name: Text
    address: Text
    timeZone: Text
    serviceHours: ServiceHours


class New(Branch):
    restaurantId: UUID


class Table(Input):
    id: UUID | None = None
    capacity: StrictInt = Field(ge=1, le=32767)
    mood: Mood
    label: Text


class Dish(Input):
    id: UUID | None = None
    name: Text
    nameAr: Text
    description: str
    descriptionAr: str
    pricePiastres: Money
    prepMinutes: StrictInt = Field(ge=1, le=240)
    available: StrictBool


class Invite(Input):
    email: str = Field(pattern=r"^[^@\s]+@[^@\s]+$", max_length=254)
    role: Role


class Access(Input):
    id: UUID
    role: Role
    enabled: StrictBool
    branchId: UUID


class Update(Input):
    revision: StrictInt
    branch: Branch | None = None
    profile: Profile | None = None
    published: StrictBool | None = None
    accepting: StrictBool | None = None
    pausedUntil: Timestamp | None = None
    depositPiastres: Money | None = None
    table: Table | None = None
    item: Dish | None = None
    invite: Invite | None = None
    staff: Access | None = None


class Accept(Input):
    token: str = Field(min_length=32, max_length=100)
    password: str = Field(min_length=12, max_length=256)


def conflict():
    raise Problem("INVALID_STATE", "Reload the current configuration.")


async def audit(db, p, action, resource):
    await db.execute(
        """INSERT INTO audit_events(tenant_id,actor_id,role,action,object,result)
        VALUES(current_tenant(),$1,$2,$3,$4,'allow')""",
        p["actor_id"],
        p["role"],
        "management." + action,
        json.dumps({"id": str(resource)}),
    )


async def authorize(db, request, branch_id=None):
    p = request.state.principal
    if p["role"] == "platform_admin":
        if not await db.fetchval("SELECT enabled FROM platform_admins WHERE id=$1", p["actor_id"]):
            forbidden()
    elif p["role"] not in ("manager", "owner") or not await db.fetchval(
        """SELECT enabled FROM staff WHERE id=$1 AND role=$2 AND branch_id IS NOT DISTINCT FROM $3::uuid FOR SHARE""",
        p["staff_id"],
        p["role"],
        p["branch_id"],
    ):
        forbidden()
    if branch_id and p["role"] == "manager" and branch_id != p["branch_id"]:
        missing()
    return p


def settings(data):
    try:
        ZoneInfo(data.timeZone)
    except (ValueError, ZoneInfoNotFoundError):
        invalid("Unknown time zone.")
    if not any(data.serviceHours.days or []):
        invalid("At least one service window is required.")
    return data.name, data.address, data.timeZone, json.dumps(data.serviceHours.model_dump()["days"])


@router.get(BASE)
async def management_list(request: Request):
    async with request.state.repo.scoped() as db:
        p = await authorize(db, request)
        return await page(
            db,
            request,
            """SELECT id,name,address,restaurant_id,time_zone,deposit_piastres,
            paused_until,xmin::text::bigint AS revision FROM branches WHERE ($1::uuid IS NULL OR id=$1)""",
            (p["branch_id"] if p["role"] == "manager" else None,),
        )


@router.post(BASE, status_code=201)
async def create_branch(body: New, request: Request):
    async with request.state.repo.scoped() as db:
        p = await authorize(db, request)
        if p["role"] != "owner":
            forbidden()
        if not await db.fetchval("SELECT id FROM restaurants WHERE id=$1 FOR UPDATE", body.restaurantId):
            missing()
        if await db.fetchval(
            "SELECT id FROM branches WHERE restaurant_id=$1 AND name=$2", body.restaurantId, body.name
        ):
            conflict()
        row = await db.fetchrow(
            """INSERT INTO branches(restaurant_id,name,address,time_zone,service_hours)
            VALUES($1,$2,$3,$4,$5) RETURNING id,xmin::text::bigint AS revision""",
            body.restaurantId,
            *settings(body),
        )
        await audit(db, p, "create", row["id"])
        return dict(row)


@router.get(BASE + "/{branch_id}")
async def configuration(branch_id: UUID, request: Request):
    async with request.state.repo.scoped() as db:
        p = await authorize(db, request, branch_id)
        row = await db.fetchrow(
            """SELECT b.id,b.name,b.address,b.time_zone,b.service_hours,b.deposit_piastres,
            b.paused_until,b.xmin::text::bigint AS revision,d.published,d.accepting_reservations,d.profile
            FROM branches b LEFT JOIN directory_profiles d ON d.branch_id=b.id WHERE b.id=$1""",
            branch_id,
        )
        if not row:
            missing()
        return dict(
            id=row["id"],
            revision=row["revision"],
            name=row["name"],
            address=row["address"],
            timeZone=row["time_zone"],
            serviceHours={"days": json.loads(row["service_hours"] or "null")},
            profile=json.loads(row["profile"] or "null"),
            published=row["published"],
            accepting=row["accepting_reservations"],
            depositPiastres=row["deposit_piastres"],
            pausedUntil=row["paused_until"],
        )


@router.get(BASE + "/{branch_id}/{collection}")
async def resources(branch_id: UUID, collection: Literal["tables", "menu", "staff"], request: Request):
    async with request.state.repo.scoped() as db:
        p = await authorize(db, request, branch_id)
        if collection == "staff" and p["role"] != "owner":
            forbidden()
        if not await db.fetchval("SELECT id FROM branches WHERE id=$1", branch_id):
            missing()
        sql = {
            "tables": "SELECT id,label,capacity,mood FROM tables WHERE branch_id=$1",
            "menu": "SELECT * FROM menu_items WHERE branch_id=$1",
            "staff": "SELECT id,email,role,enabled,branch_id FROM staff WHERE branch_id=$1",
        }
        return await page(db, request, sql[collection], (branch_id,))


async def staff_change(db, branch, body):
    if body.invite:
        invite = body.invite
        await db.execute("SELECT pg_advisory_xact_lock(hashtextextended(lower($1),31))", invite.email)
        prior = await db.fetchrow("SELECT * FROM staff WHERE lower(email)=lower($1) FOR UPDATE", invite.email)
        token = secrets.token_urlsafe(32)
        if prior:
            if (
                prior["branch_id"] != branch
                or prior["enabled"]
                or prior["password_hash"]
                or not prior["identity_subject"].startswith("staff:")
                or prior["role"] != invite.role
                or (prior["invite_until"] and prior["invite_until"] > now())
            ):
                conflict()
            until = await db.fetchval(
                """UPDATE staff SET invite_digest=$2,invite_until=now()+interval '24 hours'
                WHERE id=$1 RETURNING invite_until""",
                prior["id"],
                token_hash(token),
            )
            return dict(id=prior["id"], token=token, expiresAt=until)
        row = await db.fetchrow(
            """INSERT INTO staff(branch_id,email,role,identity_subject,enabled,invite_digest,invite_until)
            VALUES($1,$2,$3,$4,false,$5,now()+interval '24 hours') RETURNING id,invite_until""",
            branch,
            invite.email,
            invite.role,
            "staff:" + str(uuid4()),
            token_hash(token),
        )
        return dict(id=row["id"], token=token, expiresAt=row["invite_until"])
    data = body.staff
    if not await db.fetchval("SELECT id FROM branches WHERE id=$1", data.branchId):
        missing()
    row = await db.fetchrow(
        """SELECT id,password_hash,email,enabled,identity_subject FROM staff WHERE branch_id=$1 AND id=$2
        AND role<>'owner' FOR UPDATE""",
        branch,
        data.id,
    )
    if not row:
        missing()
    if not row["password_hash"] and row["identity_subject"].startswith("invite:"):
        # Only platform onboarding may manage pending first-owner invitations.
        conflict()
    if data.enabled and not row["password_hash"] and not row["enabled"]:
        conflict()
    await db.execute(
        """UPDATE staff SET branch_id=$2,role=$3,enabled=$4,auth_version=auth_version+1,
        invite_digest=NULL,invite_until=NULL WHERE id=$1""",
        data.id,
        data.branchId,
        data.role,
        data.enabled,
    )
    for table in ("sessions", "refresh_tokens"):
        await db.execute(
            f"UPDATE {table} SET revoked_at=now() WHERE staff_id=$1 AND revoked_at IS NULL", data.id
        )
    return {"id": data.id}


async def inventory(db, branch, body):
    if body.table:
        t = body.table
        if t.id:
            if await db.fetchval(
                """SELECT EXISTS(SELECT FROM reservations WHERE table_id=$1
                AND status IN ('held','confirmed','awaiting_review','awaiting_transfer','seated')
                AND upper(service_slot)>now() AND party_size>$2)""",
                t.id,
                t.capacity,
            ):
                conflict()
            rid = await db.fetchval(
                """UPDATE tables SET capacity=$3,mood=$4,label=$5
                WHERE id=$1 AND branch_id=$2 RETURNING id""",
                t.id,
                branch,
                t.capacity,
                t.mood,
                t.label,
            )
        else:
            rid = await db.fetchval(
                "INSERT INTO tables(branch_id,capacity,mood,label) VALUES($1,$2,$3,$4) RETURNING id",
                branch,
                t.capacity,
                t.mood,
                t.label,
            )
    else:
        m = body.item
        args = (
            branch,
            m.name,
            m.nameAr,
            m.description,
            m.descriptionAr,
            m.pricePiastres,
            m.prepMinutes,
            m.available,
        )
        if m.id:
            rid = await db.fetchval(
                """UPDATE menu_items SET name=$2,name_ar=$3,description=$4,description_ar=$5,
                price_piastres=$6,prep_minutes=$7,available=$8 WHERE branch_id=$1 AND id=$9
                AND (choice_groups='[]' OR price_piastres=$6) RETURNING id""",
                *args,
                m.id,
            )
        else:
            rid = await db.fetchval(
                """INSERT INTO menu_items(branch_id,name,name_ar,description,description_ar,
                price_piastres,prep_minutes,available) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id""",
                *args,
            )
    if not rid:
        missing()
    return {"id": rid}


@router.patch(BASE + "/{branch_id}")
async def configure(branch_id: UUID, body: Update, request: Request):
    fields = body.model_fields_set - {"revision"}
    if len(fields) != 1:
        invalid("Supply one change per revision.")
    action = fields.pop()
    if action != "pausedUntil" and getattr(body, action) is None:
        invalid("A change value is required.")
    async with request.state.repo.scoped(platform=request.state.role == "platform_admin") as db:
        p = await authorize(db, request, branch_id)
        if (p["role"] == "platform_admin") != (action == "published"):
            forbidden()
        if action in ("profile", "depositPiastres", "invite", "staff") and p["role"] != "owner":
            forbidden()
        current = await db.fetchval(
            "SELECT xmin::text::bigint FROM branches WHERE id=$1 FOR UPDATE", branch_id
        )
        if current is None:
            missing()
        if current != body.revision:
            conflict()
        result = {"id": branch_id}
        if action in ("profile", "published", "accepting"):
            if not body.profile and not await db.fetchval(
                "SELECT branch_id FROM directory_profiles WHERE branch_id=$1", branch_id
            ):
                conflict()
            await db.execute(
                "SELECT manage_directory($1,$2,$3,$4,$5)",
                p["actor_id"],
                branch_id,
                body.profile.model_dump_json() if body.profile else None,
                body.published,
                body.accepting,
            )
        elif body.branch:
            await db.execute(
                "UPDATE branches SET name=$2,address=$3,time_zone=$4,service_hours=$5 WHERE id=$1",
                branch_id,
                *settings(body.branch),
            )
        elif action == "pausedUntil":
            if body.pausedUntil and body.pausedUntil <= now():
                invalid("Pause end must be in the future.")
            await db.execute("UPDATE branches SET paused_until=$2 WHERE id=$1", branch_id, body.pausedUntil)
        elif action == "depositPiastres":
            if body.depositPiastres and not await db.fetchval(
                "SELECT EXISTS(SELECT FROM deposit_methods WHERE active)"
            ):
                conflict()
            await db.execute(
                "UPDATE branches SET deposit_piastres=$2 WHERE id=$1", branch_id, body.depositPiastres
            )
        elif action in ("staff", "invite"):
            result = await staff_change(db, branch_id, body)
        else:
            result = await inventory(db, branch_id, body)
        await audit(db, p, action, result["id"])
        result["revision"] = await db.fetchval(
            "UPDATE branches SET name=name WHERE id=$1 RETURNING xmin::text::bigint", branch_id
        )
        return result


@router.post("/staff/accept", status_code=204)
async def accept_staff(body: Accept, request: Request):
    async with request.state.repo.scoped() as db:
        row = await db.fetchrow(
            """UPDATE staff SET invite_digest=NULL,invite_until=NULL WHERE invite_digest=$1
            AND invite_until>clock_timestamp() AND NOT enabled AND password_hash IS NULL RETURNING id,role""",
            token_hash(body.token),
        )
        if not row:
            unauthorized()
        await db.execute(
            "UPDATE staff SET enabled=true,password_hash=$1 WHERE id=$2",
            hash_password(body.password),
            row["id"],
        )
        await audit(db, {"actor_id": row["id"], "role": row["role"]}, "accept", row["id"])
