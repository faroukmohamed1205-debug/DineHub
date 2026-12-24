"""Verified customer account operations. All scope changes are transaction local."""
import asyncio
import hmac
import os
from contextlib import asynccontextmanager
from typing import Literal
from uuid import UUID

import asyncpg
from fastapi import APIRouter, Depends, Query, Request
from pydantic import Field

from .core import ContractRoute, Problem, invalid, missing, unauthorized
from .models import Input, PHONE
from .repository import pii_key
from .reservations import cancel_booking, changed_reservations, reservation

router = APIRouter(prefix="/v1/me", route_class=ContractRoute)


def enabled():
    return os.getenv("DINEHUB_ACCOUNTS") == "1"


class ProfilePatch(Input):
    name: str | None = Field(None, max_length=100)
    locale: Literal["ar", "en"] | None = None


class Favorite(Input):
    restaurantId: UUID


async def link_verified(db, customer, phone):
    if not PHONE.fullmatch(phone):
        unauthorized()
    digest = hmac.digest(pii_key().encode(), b"dinehub-account-v1:" + phone.encode(), "sha256")
    await db.execute("SELECT set_config('app.account_digest',$1,true)", digest.hex())
    account = await db.fetchval("""
        INSERT INTO customer_accounts(phone_digest,phone_enc)
        VALUES ($1,pgp_sym_encrypt($2,current_setting('app.pii_key')))
        ON CONFLICT(phone_digest) DO UPDATE SET phone_digest=EXCLUDED.phone_digest RETURNING id
    """, digest, phone)
    linked = await db.fetchval("""
        UPDATE customers SET verified_at=coalesce(verified_at,now()), account_id=$1
        WHERE id=$2 AND phone_hash=phone_lookup($3,current_tenant())
          AND (account_id IS NULL OR account_id=$1) RETURNING id
    """, account, customer, phone)
    if not linked:
        unauthorized()


async def tenant_scope(db, tenant):
    await db.execute("SELECT set_config('app.tenant_id',$1,true)", str(tenant))


async def backfill_batch(db, tenant, limit=100):
    """Only independently attested legacy records are eligible."""
    async with db.transaction():
        await db.execute("SET LOCAL ROLE dinehub_app")
        await tenant_scope(db, tenant)
        await db.execute("SELECT set_config('app.pii_key',$1,true)", pii_key())
        rows = await db.fetch("""
            SELECT id,decrypt_pii(phone_enc) AS phone FROM customers
            WHERE verified_at IS NOT NULL AND account_id IS NULL
            ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED
        """, limit)
        for row in rows:
            await link_verified(db, row["id"], row["phone"])
        return len(rows)


async def backfill():
    if not enabled():
        raise RuntimeError("Enable DINEHUB_ACCOUNTS before backfill")
    db = await asyncpg.connect(os.getenv("DATABASE_URL"))
    try:
        for row in await db.fetch("SELECT id FROM active_tenant_directory ORDER BY id"):
            while await backfill_batch(db, row["id"]):
                pass
    finally:
        await db.close()


@asynccontextmanager
async def owned(request):
    if not enabled():
        missing()
    async with request.state.repo.scoped() as db:
        account = await db.fetchval("""
            SELECT c.account_id FROM sessions s JOIN customers c
              ON (c.tenant_id,c.id)=(s.tenant_id,s.customer_id)
            WHERE s.id=$1 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
              AND c.verified_at IS NOT NULL AND s.phone_verified_at IS NOT NULL
        """, request.state.principal["id"])
        if not account:
            unauthorized()
        await db.execute("SELECT set_config('app.account_id',$1,true)", str(account))
        if not await db.fetchval("SELECT id FROM customer_accounts WHERE id=$1 AND deleted_at IS NULL FOR UPDATE", account):
            unauthorized()
        yield db, account


async def profile(db, account):
    return dict(await db.fetchrow("""
        SELECT id,decrypt_pii(phone_enc) AS phone,decrypt_pii(name_enc) AS name,locale
        FROM customer_accounts WHERE id=$1
    """, account))


@router.get("")
async def me(request: Request):
    async with owned(request) as (db, account):
        return await profile(db, account)


@router.patch("")
async def edit_me(body: ProfilePatch, request: Request):
    fields = body.model_fields_set
    if not fields or ("locale" in fields and not body.locale) or (body.name is not None and not body.name.strip()):
        invalid("Supply a name or locale.")
    async with owned(request) as (db, account):
        await db.execute("""
            UPDATE customer_accounts SET locale=coalesce($2,locale),
                name_enc=CASE WHEN $3 THEN pgp_sym_encrypt($4,current_setting('app.pii_key')) ELSE name_enc END
            WHERE id=$1
        """, account, body.locale, "name" in fields, body.name)
        return await profile(db, account)


def pagination(page: int = Query(1, ge=1), pageSize: int = Query(20, ge=1, le=100)):
    def render(items):
        return {"items": items[(page-1)*pageSize:page*pageSize], "total": len(items),
                "page": page, "pageSize": pageSize}
    return render


async def memberships(db, account):
    # Include suspended venues for erasure and private history only.
    for tenant in await db.fetch("SELECT id,slug FROM tenants ORDER BY id"):
        await tenant_scope(db, tenant["id"])
        customer = await db.fetchval("SELECT id FROM customers WHERE account_id=$1", account)
        if customer:
            yield tenant["slug"], customer


BOOKINGS = """
    SELECT id,party_size AS "partySize",lower(slot) AS "startsAt",created_at AS "createdAt",
        CASE WHEN (status='held' AND expires_at<=now()) OR
            (status='awaiting_transfer' AND transfer_expires_at<=now())
            THEN 'expired' ELSE status::text END AS status
    FROM reservations WHERE customer_id=$1
"""
ORDERS = """
    SELECT o.id,o.status,o.reservation_id AS "reservationId",o.total_piastres AS "totalPiastres",
           o.created_at AS "createdAt" FROM orders o
    JOIN reservations r ON (r.tenant_id,r.id)=(o.tenant_id,o.reservation_id) WHERE r.customer_id=$1
"""


async def history(request, query, render):
    items = []
    async with owned(request) as (db, account):
        async for slug, customer in memberships(db, account):
            items.extend(dict(row, slug=slug) for row in await db.fetch(query, customer))
    items.sort(key=lambda row: row["id"])
    items.sort(key=lambda row: row["createdAt"], reverse=True)
    return render(items)


@router.get("/bookings")
async def my_bookings(request: Request, render=Depends(pagination)):
    return await history(request, BOOKINGS, render)


@router.get("/orders")
async def my_orders(request: Request, render=Depends(pagination)):
    return await history(request, ORDERS, render)


async def visible(request, db):
    listings = getattr(request.app.state, "directory_listings", None)
    if not listings or os.getenv("DINEHUB_DIRECTORY") != "1":
        missing()
    return {item["restaurantId"]: item["slug"] for item in await listings(db)}


@router.get("/favorites")
async def my_favorites(request: Request, render=Depends(pagination)):
    async with owned(request) as (db, account):
        slugs = await visible(request, db)
        rows = await db.fetch("SELECT restaurant_id FROM customer_favorites WHERE account_id=$1 ORDER BY 1", account)
        return render([{"restaurantId": rid, "slug": slugs[rid]} for rid, in rows if rid in slugs])


@router.post("/favorites")
async def save_favorite(body: Favorite, request: Request):
    async with owned(request) as (db, account):
        slug = (await visible(request, db)).get(body.restaurantId)
        if not slug:
            missing()
        await db.execute("INSERT INTO customer_favorites VALUES ($1,$2) ON CONFLICT DO NOTHING",
                         account, body.restaurantId)
        return {"restaurantId": body.restaurantId, "slug": slug}


@router.delete("/favorites/{restaurantId}", status_code=204)
async def remove_favorite(restaurantId: UUID, request: Request):
    async with owned(request) as (db, account):
        await db.execute("DELETE FROM customer_favorites WHERE account_id=$1 AND restaurant_id=$2",
                         account, restaurantId)


@router.delete("/account", status_code=204)
async def erase_account(request: Request):
    changed = []
    async with owned(request) as (db, account):
        async for _, customer in memberships(db, account):
            await db.execute("SELECT id FROM customers WHERE id=$1 FOR UPDATE", customer)
            bookings = await db.fetch("""
                SELECT id,status FROM reservations WHERE customer_id=$1
                AND status IN ('held','awaiting_transfer','awaiting_review','confirmed','seated')
                ORDER BY id FOR UPDATE
            """, customer)
            for booking in bookings:
                if booking["status"] == "seated":
                    raise Problem("INVALID_STATE", "Finish the current sitting before deleting the account.")
                rid = booking["id"]
                await cancel_booking(db, rid)
                await db.execute("UPDATE reservations SET status='cancelled' WHERE id=$1", rid)
                changed.append(await reservation(db, rid))
            await db.execute("""
                UPDATE deposit_transfers SET receipt_url_enc=NULL,receipt_image_enc=NULL,
                    receipt_content_type=NULL,transfer_reference_enc=pgp_sym_encrypt('',current_setting('app.pii_key')),
                    rejection_reason=CASE WHEN status='rejected' THEN 'Redacted' END
                WHERE reservation_id IN (SELECT id FROM reservations WHERE customer_id=$1)
            """, customer)
            await db.execute("UPDATE sessions SET revoked_at=now() WHERE customer_id=$1 AND revoked_at IS NULL", customer)
            await db.execute("""
                UPDATE customers SET account_id=NULL,verified_at=NULL,erased_at=now(),
                    phone_hash=gen_random_bytes(32),phone_enc=NULL,name_enc=NULL,email_enc=NULL WHERE id=$1
            """, customer)
        await db.execute("SELECT set_config('app.platform','on',true)")
        await db.execute("DELETE FROM email_members WHERE account_id=$1", account)
        await db.execute("SELECT set_config('app.platform','off',true)")
        await db.execute("DELETE FROM customer_favorites WHERE account_id=$1", account)
        await db.execute("""
            UPDATE customer_accounts SET phone_digest=NULL,phone_enc=NULL,name_enc=NULL,deleted_at=now()
            WHERE id=$1
        """, account)
    await changed_reservations(request.app.state.redis, changed)


if __name__ == "__main__":
    asyncio.run(backfill())
