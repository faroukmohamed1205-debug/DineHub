"""Restaurant onboarding: a platform operator creates a tenant from the product.

A draft is resumable and is *not* a tenant. It lives in its own table with no
``tenant_id``, so a half-finished restaurant never reaches
``active_tenant_directory`` and can never take a booking.

Publishing runs the single privileged database step, ``provision_tenant``, which
creates the tenant, its theme, its first restaurant, its first branch and the
owner's staff row, and stores a single-use activation link. The operator copies
that link to the manager, who picks their own password: nobody types a shared
secret and nobody copies an identity token by hand.
"""
import hashlib
import json
import secrets
from datetime import timedelta
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Request
from pydantic import Field

from .core import ContractRoute, forbidden, invalid, missing, now, unauthorized
from .models import Input
from .security import hash_password

router = APIRouter(prefix="/v1/platform/onboarding", route_class=ContractRoute)
activation_router = APIRouter(prefix="/v1/auth", route_class=ContractRoute)

ACTIVATION_TTL = timedelta(days=3)
SLUG = r"^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$"
MOODS = {"quiet", "family", "friends", "window", "study"}
DEPOSIT_METHODS = {"instapay", "vodafone_cash", "etisalat_cash", "orange_cash"}

DRAFT_COLUMNS = "id, idempotency_key, slug, name, time_zone, status, payload, published_tenant_id, created_at"


def require_platform(request):
    """Onboarding is the platform operator's job, never a tenant's."""
    principal = getattr(request.state, "principal", None)
    if principal is None:
        unauthorized()
    if principal.get("role") != "platform_admin":
        forbidden()
    return principal


class DraftCreate(Input):
    slug: Annotated[str, Field(pattern=SLUG)]
    name: Annotated[str, Field(min_length=1, max_length=120)]
    timeZone: Annotated[str, Field(min_length=1, max_length=64)] = "Africa/Cairo"


class DraftUpdate(Input):
    payload: dict[str, Any] = Field(default_factory=dict)


class PublishInput(Input):
    ownerEmail: Annotated[str, Field(min_length=3, max_length=254)]


class ActivationInput(Input):
    token: Annotated[str, Field(min_length=20, max_length=512)]
    password: Annotated[str, Field(min_length=12, max_length=256)]


def draft_view(row):
    return {
        "id": str(row["id"]),
        "slug": row["slug"],
        "name": row["name"],
        "timeZone": row["time_zone"],
        "status": row["status"],
        "payload": row["payload"] or {},
        "tenantId": str(row["published_tenant_id"]) if row["published_tenant_id"] else None,
        "createdAt": row["created_at"],
    }


def missing_items(draft, payload):
    """What the operator still has to fill in before this restaurant can open."""
    branch = payload.get("branch") or {}
    gaps = []
    if not str(branch.get("name") or "").strip():
        gaps.append("branch name")
    if not str(branch.get("address") or "").strip():
        gaps.append("branch address")
    if not payload.get("tables"):
        gaps.append("at least one table")
    if not payload.get("menu"):
        gaps.append("at least one menu item")
    deposit = payload.get("deposit") or {}
    if isinstance(deposit.get("piastres"), int) and deposit["piastres"] > 0 and not deposit.get("methods"):
        gaps.append("a deposit destination")
    return gaps


def destination(payload):
    """The deposit destination that has to be reviewed before the restaurant opens."""
    deposit = payload.get("deposit") or {}
    return {"piastres": int(deposit.get("piastres") or 0), "methods": deposit.get("methods") or []}


@router.post("/drafts", status_code=201)
async def create_draft(body: DraftCreate, request: Request):
    """Start, or resume, one restaurant setup. Replaying the key is a no-op."""
    principal = require_platform(request)
    raw = request.headers.get("Idempotency-Key")
    if raw is None:
        raise invalid("Provide an Idempotency-Key header.")
    try:
        key = UUID(raw)
    except ValueError:
        invalid("Idempotency-Key must be a UUID.")
    digest = hashlib.sha256(f"{body.slug}:{body.name}:{body.timeZone}".encode()).digest()
    repo = request.state.repo
    async with repo.scoped(platform=True) as db:
        existing = await db.fetchrow(
            f"SELECT {DRAFT_COLUMNS} FROM onboarding_drafts WHERE idempotency_key = $1", key)
        if existing is not None:
            if not secrets.compare_digest(existing["idempotency_key"].bytes, key.bytes):
                invalid("This idempotency key has already been used.")
            return draft_view(existing)
        row = await db.fetchrow(
            f"""INSERT INTO onboarding_drafts (idempotency_key, request_hash, slug, name, time_zone, created_by)
                VALUES ($1, $2, $3, $4, $5, $6) RETURNING {DRAFT_COLUMNS}""",
            key, digest, body.slug, body.name, body.timeZone, principal.get("actor_id"),
        )
    return draft_view(row)


@router.get("/drafts")
async def list_drafts(request: Request):
    """Every restaurant still being set up, newest first."""
    require_platform(request)
    repo = request.state.repo
    async with repo.scoped(platform=True) as db:
        rows = await db.fetch(
            f"SELECT {DRAFT_COLUMNS} FROM onboarding_drafts WHERE status = 'draft' ORDER BY created_at DESC, id LIMIT 100")
    return {"items": [draft_view(row) for row in rows]}


@router.get("/drafts/{draft_id}")
async def get_draft(draft_id: UUID, request: Request):
    require_platform(request)
    repo = request.state.repo
    async with repo.scoped(platform=True) as db:
        row = await db.fetchrow(f"SELECT {DRAFT_COLUMNS} FROM onboarding_drafts WHERE id = $1", draft_id)
    if row is None:
        missing()
    return draft_view(row)


@router.patch("/drafts/{draft_id}")
async def update_draft(draft_id: UUID, body: DraftUpdate, request: Request):
    """Merge the operator's branch, tables, menu and deposit into the draft."""
    require_platform(request)
    repo = request.state.repo
    async with repo.scoped(platform=True) as db:
        row = await db.fetchrow(
            f"""UPDATE onboarding_drafts
                SET payload = payload || $2::jsonb, updated_at = statement_timestamp()
                WHERE id = $1 AND status = 'draft' RETURNING {DRAFT_COLUMNS}""",
            draft_id, json.dumps(body.payload),
        )
    if row is None:
        missing()
    return draft_view(row)


@router.get("/drafts/{draft_id}/readiness")
async def readiness(draft_id: UUID, request: Request):
    """The exact list of what is still missing, plus the guest link to expect."""
    require_platform(request)
    repo = request.state.repo
    async with repo.scoped(platform=True) as db:
        row = await db.fetchrow(f"SELECT {DRAFT_COLUMNS} FROM onboarding_drafts WHERE id = $1", draft_id)
    if row is None:
        missing()
    payload = row["payload"] or {}
    gaps = missing_items(row, payload)
    return {
        "slug": row["slug"],
        "ready": not gaps and row["status"] == "draft",
        "missing": gaps,
        "guestUrl": f"/r/{row['slug']}",
        "deposit": destination(payload),
    }


async def apply_setup(db, payload):
    """Fill the brand-new tenant with the tables, menu and deposit destination.

    Runs after ``provision_tenant`` published the new tenant on this transaction,
    so every forced row level policy is satisfied and no privilege is widened.
    """
    branch_id = await db.fetchval("SELECT id FROM branches WHERE tenant_id = current_tenant() LIMIT 1")
    for table in payload.get("tables") or []:
        mood = str(table.get("mood") or "family")
        if mood not in MOODS:
            invalid("A table mood is not one of the supported moods.")
        await db.execute(
            "INSERT INTO tables (tenant_id, branch_id, label, capacity, mood) VALUES ($1, $2, $3, $4, $5::table_mood)",
            await db.fetchval("SELECT current_tenant()"), branch_id,
            str(table.get("label") or "")[:40], int(table.get("capacity") or 2), mood,
        )
    for item in payload.get("menu") or []:
        tags = [str(tag) for tag in (item.get("moodTags") or []) if str(tag) in MOODS]
        await db.execute(
            """INSERT INTO menu_items (tenant_id, branch_id, name, description, price_piastres,
                      prep_minutes, available, mood_tags)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8::table_mood[])""",
            await db.fetchval("SELECT current_tenant()"), branch_id,
            str(item.get("name") or "")[:120], str(item.get("description") or ""),
            int(item.get("pricePiastres") or 0), int(item.get("prepMinutes") or 15),
            bool(item.get("available", True)), tags,
        )
    deposit = payload.get("deposit") or {}
    for method in deposit.get("methods") or []:
        name = str(method.get("method") or "")
        if name not in DEPOSIT_METHODS:
            invalid("A deposit method is not one of the supported methods.")
        await db.execute(
            """INSERT INTO deposit_methods (tenant_id, method, account_label, account_number,
                      instapay_address, qr_image_url, active)
               VALUES ($1, $2::deposit_method, $3, $4, $5, $6, true)""",
            await db.fetchval("SELECT current_tenant()"), name,
            str(method.get("accountLabel") or "")[:120], method.get("accountNumber"),
            method.get("instapayAddress"), str(method.get("qrImageUrl") or "/assets/logo.svg"),
        )
    hours = payload.get("serviceHours")
    if hours is not None:
        await db.execute(
            "UPDATE branches SET service_hours = $2::jsonb, deposit_piastres = $3 WHERE tenant_id = current_tenant()",
            json.dumps(hours), int(deposit.get("piastres") or 0),
        )
    elif deposit.get("piastres"):
        await db.execute(
            "UPDATE branches SET deposit_piastres = $2 WHERE tenant_id = current_tenant()",
            int(deposit["piastres"]),
        )


@router.post("/drafts/{draft_id}/publish", status_code=201)
async def publish(draft_id: UUID, body: PublishInput, request: Request):
    """Create the restaurant and return the manager's single-use activation link."""
    require_platform(request)
    repo = request.state.repo
    token = secrets.token_urlsafe(32)
    expires = now() + ACTIVATION_TTL
    async with repo.scoped(platform=True) as db:
        row = await db.fetchrow(f"SELECT {DRAFT_COLUMNS} FROM onboarding_drafts WHERE id = $1", draft_id)
        if row is None:
            missing()
        if row["status"] != "draft":
            invalid("This restaurant has already been published.")
        payload = row["payload"] or {}
        gaps = missing_items(row, payload)
        if gaps:
            invalid("Complete the setup first: " + ", ".join(gaps) + ".")
        branch = payload.get("branch") or {}
        tenant_id = await db.fetchval(
            "SELECT provision_tenant($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9)",
            row["slug"], row["name"], row["time_zone"],
            str(branch.get("name")), str(branch.get("address")), body.ownerEmail,
            json.dumps(payload.get("theme") or {}),
            hashlib.sha256(token.encode()).digest(), expires,
        )
        await apply_setup(db, payload)
        await db.execute(
            """UPDATE onboarding_drafts SET status = 'published', published_tenant_id = $2,
                      updated_at = statement_timestamp() WHERE id = $1""",
            draft_id, tenant_id,
        )
    return {
        "tenantId": str(tenant_id),
        "slug": row["slug"],
        "guestUrl": f"/r/{row['slug']}",
        "activationUrl": f"/r/{row['slug']}/staff/activate?token={token}",
        "activationExpiresAt": expires,
    }


@activation_router.post("/activation", status_code=204)
async def activate(body: ActivationInput, request: Request):
    """Spend a one-time activation link: the manager chooses their own password."""
    repo = request.state.repo
    digest = hashlib.sha256(body.token.encode()).digest()
    async with repo.scoped() as db:
        row = await db.fetchrow(
            """SELECT id, staff_id FROM staff_activations
               WHERE token_hash = $1 AND used_at IS NULL AND expires_at > clock_timestamp()""",
            digest,
        )
        if row is None:
            unauthorized()
        await db.execute(
            "UPDATE staff SET password_hash = $2, enabled = true WHERE tenant_id = current_tenant() AND id = $1",
            row["staff_id"], hash_password(body.password),
        )
        await db.execute(
            "UPDATE staff_activations SET used_at = clock_timestamp() WHERE id = $1", row["id"])
