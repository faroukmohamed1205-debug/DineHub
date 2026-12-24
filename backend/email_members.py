"""Email-only membership cannot authorize verified-phone bookings."""
import asyncio
import hashlib
import hmac
import re
import secrets

from fastapi import APIRouter, Request
from pydantic import Field

from .core import ContractRoute, invalid, rate_limit, unauthorized
from .models import Input
from .repository import pii_key
from .security import hash_password, verify_password

router = APIRouter(prefix="/v1/member", route_class=ContractRoute)


class Credentials(Input):
    email: str = Field(min_length=5, max_length=254)
    password: str = Field(min_length=12, max_length=128)


class Ticket(Input):
    ticket: str = Field(min_length=40, max_length=64)


def key(ticket):
    return "dinehub:email:" + hashlib.sha256(ticket.encode()).hexdigest()


async def identify(body, request, signup):
    email = body.email.strip().lower()
    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email) or not body.password.strip():
        invalid("Check email and password.")
    digest = hmac.digest(pii_key().encode(), b"email-member-v1:" + email.encode(), "sha256")
    redis = request.app.state.redis
    await rate_limit(redis, "member:" + digest.hex(), 8)
    await rate_limit(redis, "member-ip:" + (request.client.host if request.client else "unknown"), 20)
    repo = request.state.repo
    if signup:
        hashed = await asyncio.to_thread(hash_password, body.password)
        async with repo.scoped(platform=True) as db:
            member = await db.fetchval(
                """INSERT INTO email_members(email_digest,password_hash) VALUES($1,$2)
                ON CONFLICT DO NOTHING RETURNING id""", digest, hashed)
        if not member:
            unauthorized()
    else:
        async with repo.scoped(platform=True) as db:
            row = await db.fetchrow("SELECT id,password_hash FROM email_members WHERE email_digest=$1", digest)
        if not row:
            await asyncio.to_thread(hash_password, body.password)
            unauthorized()
        if not await asyncio.to_thread(verify_password, row["password_hash"], body.password):
            unauthorized()
        member = row["id"]
    ticket = secrets.token_urlsafe(32)
    await redis.set(key(ticket), str(member), ex=3600)
    return {"ticket": ticket, "email": email, "expiresIn": 3600}


@router.post("/signup", status_code=201)
async def signup(body: Credentials, request: Request):
    return await identify(body, request, True)


@router.post("/signin")
async def signin(body: Credentials, request: Request):
    return await identify(body, request, False)


@router.post("/logout")
async def logout(body: Ticket, request: Request):
    await request.app.state.redis.delete(key(body.ticket))
    return {"signedOut": True}


@router.post("/profile")
async def profile(body: Ticket, request: Request):
    member = await request.app.state.redis.get(key(body.ticket))
    if not member:
        unauthorized()
    async with request.state.repo.scoped(platform=True) as db:
        created = await db.fetchval("SELECT created_at FROM email_members WHERE id=$1::text::uuid",
                                    member.decode() if isinstance(member, bytes) else member)
    if not created:
        unauthorized()
    return {"createdAt": created, "phoneVerified": False}
