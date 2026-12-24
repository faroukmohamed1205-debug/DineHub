"""Platform review workflow. Drafts have no bookable tenant until activation."""

import json
import secrets
from typing import Literal
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, Request
from pydantic import Field, StrictInt, ValidationError

from .core import ContractRoute, Problem, forbidden, invalid, missing, token_hash, unauthorized
from .directory import Profile, Text
from .models import DepositMethodType, Input, Money, Mood, ServiceHours, Timestamp
from .security import hash_password
from .tenancy import RESERVED_LABELS, SLUG
from .theme import DEFAULT_THEME

router = APIRouter(prefix="/v1", route_class=ContractRoute)
ROOT = "/platform/onboarding"


class Table(Input):
    label: Text
    capacity: StrictInt = Field(ge=1, le=32767)
    mood: Mood


class Dish(Input):
    name: Text
    nameAr: Text
    pricePiastres: Money


class Destination(Input):
    method: DepositMethodType
    accountLabel: Text
    destination: Text
    qrImageUrl: str = Field(pattern=r"^https://[^\s]+$")


class Closure(Input):
    startAt: Timestamp
    endAt: Timestamp


class Setup(Input):
    profile: Profile
    address: Text
    contact: Text
    ownerEmail: str = Field(pattern=r"^[^@\s]+@[^@\s]+$", max_length=254)
    managerEmail: str = Field(pattern=r"^[^@\s]+@[^@\s]+$", max_length=254)
    defaultLanguage: Literal["ar", "en"] = "ar"
    timeZone: Text
    branchName: Text
    branchAddress: Text
    serviceHours: ServiceHours
    closures: list[Closure] = []
    durationMinutes: StrictInt = Field(ge=15, le=480)
    capacity: StrictInt = Field(ge=1, le=100000)
    cancellationNoticeMinutes: StrictInt = Field(ge=0, le=525600)
    tables: list[Table] = Field(min_length=1)
    menu: list[Dish] = Field(min_length=1)
    depositPiastres: Money
    payment: Destination | None = None


class Create(Input):
    slug: str
    payload: dict = {}


class Change(Input):
    revision: StrictInt
    action: Literal[
        "save",
        "submit",
        "reject",
        "reopen",
        "approveDestination",
        "approve",
        "activate",
        "suspend",
        "resume",
        "revoke",
        "reissue",
    ]
    payload: dict | None = None
    role: Literal["owner", "manager"] = "manager"


class Activate(Input):
    token: str = Field(min_length=32, max_length=100)
    password: str = Field(min_length=12, max_length=256)


def validate(payload):
    import re

    try:
        data = Setup.model_validate(payload)
        ZoneInfo(data.timeZone)
    except (ValidationError, ValueError, ZoneInfoNotFoundError):
        invalid("Complete the restaurant, branch, hours, menu and payment configuration.")
    if not any(data.serviceHours.days or []) or any(c.startAt >= c.endAt for c in data.closures):
        invalid("Invalid service schedule.")
    if data.managerEmail.casefold() == data.ownerEmail.casefold():
        invalid("Owner and manager require distinct logins.")
    if len({t.label for t in data.tables}) != len(data.tables) or data.capacity > sum(
        t.capacity for t in data.tables
    ):
        invalid("Check seating capacity and unique table labels.")
    if data.depositPiastres and not data.payment:
        invalid("A deposit requires a destination.")
    if data.payment:
        pattern = r"[^@\s]+@[^@\s]+" if data.payment.method == "instapay" else r"[0-9]{6,32}"
        if not re.fullmatch(pattern, data.payment.destination):
            invalid("Invalid payment destination.")
    return data


def view(row):
    return dict(
        id=row["id"],
        slug=row["slug"],
        revision=row["revision"],
        state=row["state"],
        destinationApproved=row["destination_approved"],
        payload=json.loads(row["payload"]),
    )


async def audit(db, actor, action, resource, role="platform_admin"):
    await db.execute(
        """INSERT INTO audit_events(tenant_id,actor_id,role,action,object,result)
        VALUES(current_tenant(),$1,$2,$3,$4,'allow')""",
        actor,
        role,
        "onboarding." + action,
        json.dumps({"id": str(resource)}),
    )


async def admin(db, request):
    principal = request.state.principal
    actor = principal["platform_admin_id"]
    if not actor or not await db.fetchval("SELECT enabled FROM platform_admins WHERE id=$1", actor):
        forbidden()
    return actor


@router.post(ROOT, status_code=201)
async def create_draft(body: Create, request: Request):
    if not SLUG.fullmatch(body.slug) or body.slug in RESERVED_LABELS:
        invalid("Invalid or reserved slug.")
    async with request.state.repo.scoped(platform=True) as db:
        actor = await admin(db, request)
        if await db.fetchval("SELECT EXISTS(SELECT FROM tenants WHERE slug=$1)", body.slug):
            raise Problem("SLUG_TAKEN", "That slug is reserved.")
        row = await db.fetchrow(
            """INSERT INTO onboarding_drafts(slug,payload,created_by)
            VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING *""",
            body.slug,
            json.dumps(body.payload),
            actor,
        )
        if not row:
            raise Problem("SLUG_TAKEN", "That slug is reserved.")
        await audit(db, actor, "create", row["id"])
        return view(row)


@router.get(ROOT)
async def onboarding_list(request: Request, after: UUID | None = None):
    async with request.state.repo.scoped(platform=True) as db:
        await admin(db, request)
        rows = await db.fetch(
            """SELECT id,slug,revision,state FROM onboarding_drafts
            WHERE $1::uuid IS NULL OR id>$1 ORDER BY id LIMIT 51""",
            after,
        )
        stats = await db.fetchrow(
            """SELECT count(*) AS total, count(*) FILTER (WHERE created_at >= now()-interval '24 hours') AS recent,
               max(created_at) AS latest FROM email_members""")
        return {"members": dict(stats), "items": [dict(r) for r in rows[:50]], "next": rows[49]["id"] if len(rows) > 50 else None}


@router.get(ROOT + "/{draft}")
async def draft_detail(draft: UUID, request: Request):
    async with request.state.repo.scoped(platform=True) as db:
        await admin(db, request)
        row = await db.fetchrow("SELECT * FROM onboarding_drafts WHERE id=$1", draft)
        if not row:
            missing()
        return view(row)


async def provision(db, data):
    branch = await db.fetchval("SELECT id FROM branches WHERE tenant_id=current_tenant()")
    await db.executemany(
        "INSERT INTO tables(branch_id,label,capacity,mood) VALUES($1,$2,$3,$4)",
        [(branch, t.label, t.capacity, t.mood) for t in data.tables],
    )
    await db.executemany(
        "INSERT INTO menu_items(branch_id,name,name_ar,price_piastres) VALUES($1,$2,$3,$4)",
        [(branch, m.name, m.nameAr, m.pricePiastres) for m in data.menu],
    )
    if data.payment:
        p = data.payment
        insta = p.method == "instapay"
        await db.execute(
            """INSERT INTO deposit_methods(method,account_label,account_number,instapay_address,qr_image_url)
            VALUES($1,$2,$3,$4,$5)""",
            p.method,
            p.accountLabel,
            None if insta else p.destination,
            p.destination if insta else None,
            p.qrImageUrl,
        )
    theme = DEFAULT_THEME
    await db.execute(
        """INSERT INTO tenant_theme(tenant_id,logo_url,"primary",secondary,accent,bg,surface,text,font_ar,font_en,radius)
        VALUES(current_tenant(),$1,$2,$3,$4,$5,$6,$7,$8,$9,$10)""",
        str(data.profile.logoUrl),
        *(
            theme[k]
            for k in ("primary", "secondary", "accent", "bg", "surface", "text", "fontAr", "fontEn", "radius")
        ),
    )
    for role, email in [("owner", data.ownerEmail), ("manager", data.managerEmail)]:
        await db.execute(
            """INSERT INTO staff(identity_subject,email,role,branch_id,enabled)
            VALUES($1,$2,$3,$4,false)""",
            "invite:" + str(uuid4()),
            email,
            role,
            branch if role == "manager" else None,
        )


async def invite(db, actor, role, email, slug, revoke=False):
    token = secrets.token_urlsafe(32)
    row = await db.fetchrow(
        """UPDATE staff SET activation_digest=$1,activation_expires=
        CASE WHEN $1::bytea IS NULL THEN NULL ELSE now()+interval '24 hours' END
        WHERE role=$2 AND email=$3 AND NOT enabled AND password_hash IS NULL
        RETURNING id,activation_expires""",
        None if revoke else token_hash(token),
        role,
        email,
    )
    if not row:
        raise Problem("INVALID_STATE", "Only pending invitations can change.")
    await audit(db, actor, "revoke" if revoke else "invite", row["id"])
    if not revoke:
        return {
            "role": role,
            "link": f"/r/{slug}/activate#token={token}",
            "expiresAt": row["activation_expires"],
        }


NEXT = {
    ("draft", "submit"): "pending_review",
    ("pending_review", "reject"): "rejected",
    ("rejected", "reopen"): "draft",
    ("pending_review", "approve"): "approved",
    ("approved", "activate"): "active",
    ("active", "suspend"): "suspended",
    ("suspended", "resume"): "active",
    ("draft", "save"): "draft",
    ("pending_review", "approveDestination"): "pending_review",
    ("active", "reissue"): "active",
    ("active", "revoke"): "active",
}


@router.patch(ROOT + "/{draft}")
async def decide(draft: UUID, body: Change, request: Request):
    result = await transition(draft, body, request)
    if body.action in ("activate", "suspend", "resume"):
        await request.app.state.tenants.active()
    return result


async def transition(draft, body, request):
    async with request.state.repo.scoped(platform=True) as db:
        actor = await admin(db, request)
        row = await db.fetchrow("SELECT * FROM onboarding_drafts WHERE id=$1 FOR UPDATE", draft)
        if not row:
            missing()
        action = body.action
        state = NEXT.get((row["state"], action))
        if not state or row["revision"] != body.revision:
            raise Problem("INVALID_STATE", "Reload the draft before changing state.")
        payload = json.loads(row["payload"])
        approved = row["destination_approved"]
        venue = row["venue"]
        links = []
        if body.payload is not None and action != "save":
            invalid("Only save can change draft data.")
        if action == "save":
            payload.update(body.payload or {})
            approved = False
        elif action == "submit":
            payload = validate(payload).model_dump(mode="json")
        elif action == "approveDestination":
            approved = True
        elif action == "approve" and not approved:
            raise Problem("INVALID_STATE", "Explicitly approve the destination or no-deposit setup first.")
        elif action in ("activate", "resume", "suspend"):
            venue = await db.fetchval("SELECT onboard_transition($1,$2,$3)", draft, actor, state)
            if action == "activate":
                await provision(db, validate(payload))
                for role in ("owner", "manager"):
                    links.append(await invite(db, actor, role, payload[role + "Email"], row["slug"]))
        elif action in ("revoke", "reissue"):
            await db.execute("SELECT set_config('app.tenant_id',$1,true)", str(venue))
            link = await invite(
                db, actor, body.role, payload[body.role + "Email"], row["slug"], action == "revoke"
            )
            if link:
                links.append(link)
        elif action == "reopen":
            approved = False
        updated = await db.fetchrow(
            """UPDATE onboarding_drafts SET revision=revision+1,state=$2,payload=$3,
            destination_approved=$4,venue=$5 WHERE id=$1 RETURNING *""",
            draft,
            state,
            json.dumps(payload),
            approved,
            venue,
        )
        await audit(db, actor, action, draft)
        return dict(view(updated), invitations=links)


@router.post("/activation", status_code=204)
async def activate(body: Activate, request: Request):
    async with request.state.repo.scoped() as db:
        row = await db.fetchrow(
            """UPDATE staff SET activation_digest=NULL,activation_expires=NULL
            WHERE EXISTS (SELECT FROM tenants WHERE id=current_tenant() AND status='active') AND activation_digest=$1 AND activation_expires>clock_timestamp() AND NOT enabled AND password_hash IS NULL
            RETURNING id,role""",
            token_hash(body.token),
        )
        if not row:
            unauthorized()
        await db.execute(
            "UPDATE staff SET enabled=true,password_hash=$1 WHERE id=$2",
            hash_password(body.password),
            row["id"],
        )
        await audit(db, row["id"], "accepted", row["id"], row["role"])
