"""Passwords, access tokens and rotating refresh tokens.

Passwords are argon2id. Access tokens are 15 minute HS256 JWTs carrying the
actor, its role and its tenant. Refresh tokens are opaque, single use, stored
only as a SHA-256 digest, and rotate on every use; replaying a rotated token
revokes the whole family.
"""
import hashlib
import os
import secrets
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError

ACCESS_TTL = timedelta(minutes=15)
REFRESH_TTL = timedelta(days=30)
ALGORITHM = "HS256"
DEVELOPMENT_SECRET = "dinehub-development-jwt-secret-change-me"

HASHER = PasswordHasher(time_cost=3, memory_cost=65536, parallelism=4, hash_len=32, salt_len=16)


class TokenRejected(Exception):
    """Raised when a refresh token is unknown, expired or already used."""


def signing_secret():
    secret = os.environ.get("JWT_SECRET")
    if secret:
        return secret
    if os.getenv("DINEHUB_ENV", "").strip().lower() == "production":
        raise RuntimeError("JWT_SECRET must be set in production.")
    return DEVELOPMENT_SECRET


def hash_password(password):
    return HASHER.hash(password)


def verify_password(password_hash, password):
    try:
        return HASHER.verify(password_hash, password)
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False


def needs_rehash(password_hash):
    try:
        return HASHER.check_needs_rehash(password_hash)
    except InvalidHashError:
        return True


def access_token(subject, role, tenant_id, *, actor_id=None, branch_id=None, phone=None):
    """Mint a 15 minute access token for an authenticated principal."""
    issued = datetime.now(UTC)
    claims = {
        "sub": str(subject),
        "role": role,
        "tenant": str(tenant_id),
        "typ": "access",
        "jti": str(uuid4()),
        "iat": issued,
        "exp": issued + ACCESS_TTL,
    }
    if actor_id is not None:
        claims["actor"] = str(actor_id)
    if branch_id is not None:
        claims["branch"] = str(branch_id)
    if phone is not None:
        claims["phone"] = phone
    return jwt.encode(claims, signing_secret(), algorithm=ALGORITHM)


def decode_access(token):
    return jwt.decode(
        token, signing_secret(), algorithms=[ALGORITHM],
        options={"require": ["exp", "iat", "sub", "role", "tenant", "typ"]},
    )


def new_refresh_token():
    token = secrets.token_urlsafe(32)
    return token, hashlib.sha256(token.encode()).digest()


def refresh_hash(token):
    return hashlib.sha256(token.encode()).digest()


async def store_refresh_token(db, token_hash, *, tenant_id, staff_id=None, platform_admin_id=None):
    await db.execute(
        """INSERT INTO refresh_tokens(tenant_id,token_hash,staff_id,platform_admin_id,expires_at)
           VALUES($1,$2,$3,$4,clock_timestamp()+$5::interval)""",
        tenant_id, token_hash, staff_id, platform_admin_id, REFRESH_TTL,
    )


async def rotate_refresh_token(db, token):
    """Consume a refresh token and return the row it belonged to.

    A token that was already rotated is replayed: the family is revoked and the
    request is rejected, which is how theft is contained.
    """
    row = await db.fetchrow(
        """SELECT id, staff_id, platform_admin_id, expires_at, rotated_at, revoked_at
           FROM refresh_tokens WHERE token_hash = $1 FOR UPDATE""",
        refresh_hash(token),
    )
    if row is None or row["revoked_at"] is not None:
        raise TokenRejected("unknown refresh token")
    if row["rotated_at"] is not None:
        await db.execute(
            """WITH RECURSIVE family(id, replaced_by) AS (
                   SELECT id, replaced_by FROM refresh_tokens WHERE id = $1
                   UNION ALL
                   SELECT t.id, t.replaced_by FROM refresh_tokens t
                   JOIN family f ON t.id = f.replaced_by
               )
               UPDATE refresh_tokens SET revoked_at = clock_timestamp()
               WHERE id IN (SELECT id FROM family) AND revoked_at IS NULL""",
            row["id"],
        )
        raise TokenRejected("refresh token replayed")
    if row["expires_at"] <= datetime.now(UTC):
        raise TokenRejected("expired refresh token")
    return row


async def complete_rotation(db, previous_id, token_hash, tenant_id):
    row = await db.fetchrow(
        """INSERT INTO refresh_tokens(tenant_id,token_hash,staff_id,platform_admin_id,expires_at)
           SELECT $1,$2,staff_id,platform_admin_id,clock_timestamp()+$3::interval
           FROM refresh_tokens WHERE id = $4 RETURNING id""",
        tenant_id, token_hash, REFRESH_TTL, previous_id,
    )
    await db.execute(
        "UPDATE refresh_tokens SET rotated_at = clock_timestamp(), replaced_by = $2 WHERE id = $1",
        previous_id, row["id"],
    )
    return row["id"]
