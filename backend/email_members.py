"""Email-only membership cannot authorize verified-phone bookings."""
import asyncio
import hashlib
import hmac
import os
import smtplib
import ssl
from email.message import EmailMessage
import asyncpg
import re
import secrets

from fastapi import APIRouter, Request
from pydantic import Field

from .core import ContractRoute, Problem, invalid, rate_limit, unauthorized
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
    email, digest = address(body.email)
    if not body.password.strip():
        invalid("Check password.")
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
            row = await db.fetchrow("SELECT id,password_hash,version FROM email_members WHERE email_digest=$1", digest)
        if not row:
            await asyncio.to_thread(hash_password, body.password)
            unauthorized()
        if not await asyncio.to_thread(verify_password, row["password_hash"], body.password):
            unauthorized()
        member = row["id"]
    ticket = secrets.token_urlsafe(32)
    await redis.set(key(ticket), f"{member}:{1 if signup else row['version']}", ex=3600)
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


async def current(db, request, ticket):
    value = await request.app.state.redis.get(key(ticket))
    if not value:
        unauthorized()
    value = value.decode() if isinstance(value, bytes) else value
    row = await db.fetchrow("""
        SELECT id, created_at, confirmed_at, account_id FROM email_members
        WHERE id=$1::text::uuid AND version=$2 FOR UPDATE
    """, value.split(":")[0], int(value.split(":")[1]) if ":" in value else 0)
    if not row:
        unauthorized()
    return row


@router.post("/profile")
async def profile(body: Ticket, request: Request):
    async with request.state.repo.scoped(platform=True) as db:
        row = await current(db, request, body.ticket)
        return {"createdAt": row["created_at"], "phoneVerified": row["account_id"] is not None,
                "emailVerified": row["confirmed_at"] is not None}


class Address(Input):
    email: str = Field(min_length=5, max_length=254)


class Confirmation(Credentials):
    code: str = Field(pattern=r"^[0-9]{8}$")


def deliver(email, code):
    msg = EmailMessage()
    msg["Subject"] = "DineHub | تأكيد البريد وتعيين كلمة المرور"
    msg["From"] = os.environ["SMTP_FROM"]
    msg["To"] = email
    msg.set_content(f"DineHub: {code}\nصالح لمدة ١٠ دقائق. لا تشارك الكود. تجاهل الرسالة لو ما طلبتش تغيير كلمة المرور.")
    with smtplib.SMTP_SSL(os.environ["SMTP_HOST"], 465, timeout=10,
                          context=ssl.create_default_context()) as smtp:
        smtp.login(os.environ["SMTP_USER"], os.environ["SMTP_PASSWORD"])
        smtp.send_message(msg)


def address(raw):
    email = raw.strip().lower()
    if not re.fullmatch(r"[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}", email):
        invalid("Invalid email.")
    return email, hmac.digest(pii_key().encode(), b"email-member-v1:" + email.encode(), "sha256")


def challenge(digest, version, code):
    return "member-code:" + hmac.digest(pii_key().encode(), digest + f":{version}:{code}".encode(), "sha256").hex()


@router.post("/code")
async def send_code(body: Address, request: Request):
    email, digest = address(body.email)
    redis = request.app.state.redis
    await rate_limit(redis, "send:" + digest.hex(), 2)
    await rate_limit(redis, "mail:" + (request.client.host if request.client else "unknown"), 8)
    if not all(os.getenv(k) for k in ("SMTP_HOST", "SMTP_USER", "SMTP_PASSWORD", "SMTP_FROM")):
        raise Problem("SERVICE_UNAVAILABLE", "Mail delivery is not configured.")
    async with request.state.repo.scoped(platform=True) as db:
        version = await db.fetchval("SELECT version FROM email_members WHERE email_digest=$1", digest)
    if version:
        code = f"{secrets.randbelow(100000000):08d}"
        name = challenge(digest, version, code)
        await redis.set(name, "1", ex=600)
        try:
            await asyncio.to_thread(deliver, email, code)
        except (OSError, ValueError, smtplib.SMTPException):
            await redis.delete(name)
            raise Problem("SERVICE_UNAVAILABLE", "Mail delivery failed.") from None
    return {"accepted": True}


@router.post("/verify-code")
async def confirm(body: Confirmation, request: Request):
    _, digest = address(body.email)
    if not body.password.strip():
        invalid("Invalid password.")
    redis = request.app.state.redis
    await rate_limit(redis, "confirm:" + digest.hex(), 5)
    async with request.state.repo.scoped(platform=True) as db:
        version = await db.fetchval("SELECT version FROM email_members WHERE email_digest=$1", digest)
        if not version or not await redis.getdel(challenge(digest, version, body.code)):
            unauthorized()
        hashed = await asyncio.to_thread(hash_password, body.password)
        if not await db.fetchval("""UPDATE email_members SET password_hash=$1, version=version+1,
             confirmed_at=coalesce(confirmed_at,now()) WHERE email_digest=$2 AND version=$3 RETURNING id""",
                                 hashed, digest, version):
            unauthorized()
    return {"confirmed": True}


@router.post("/link")
async def link(body: Ticket, request: Request):
    from .accounts import owned
    async with owned(request) as (db, account):
        await db.execute("SELECT set_config('app.platform','on',true)")
        row = await current(db, request, body.ticket)
        if not row["confirmed_at"] or row["account_id"] not in (None, account):
            unauthorized()
        try:
            await db.execute("UPDATE email_members SET account_id=$1 WHERE id=$2", account, row["id"])
        except asyncpg.UniqueViolationError:
            unauthorized()
    return {"linked": True}
