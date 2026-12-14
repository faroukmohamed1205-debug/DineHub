"""Authentication: argon2id passwords, 15 minute access tokens, rotating refresh."""
import hashlib
from typing import Annotated, Literal

from fastapi import APIRouter, Request, Response
from pydantic import Field

from .core import ContractRoute, unauthorized
from .models import Input
from .security import (
    TokenRejected, access_token, complete_rotation, decode_access, new_refresh_token,
    rotate_refresh_token, store_refresh_token, verify_password,
)

router = APIRouter(prefix="/v1", route_class=ContractRoute)
STAFF_ROLES = {"owner", "manager", "reception", "kitchen"}


class Credentials(Input):
    email: Annotated[str, Field(min_length=3, max_length=254)]
    password: Annotated[str, Field(min_length=1, max_length=256)]
    scope: Literal["staff", "platform"] = "staff"


class RefreshInput(Input):
    refreshToken: Annotated[str, Field(min_length=1, max_length=512)]


@router.post("/auth/login", status_code=201)
async def login(body: Credentials, request: Request):
    """Exchange a password for a 15 minute access token and a refresh token."""
    repo = request.state.repo
    platform = body.scope == "platform"
    async with repo.scoped(platform=platform) as db:
        if platform:
            member = await db.fetchrow(
                "SELECT id, password_hash FROM platform_admins WHERE email = $1 AND enabled", body.email,
            )
        else:
            member = await db.fetchrow(
                """SELECT id, password_hash, role, branch_id, auth_version FROM staff
                   WHERE tenant_id = $1 AND email = $2 AND enabled FOR SHARE""",
                repo.tenant.id, body.email,
            )
        if member is None or not member["password_hash"]:
            unauthorized()
        if not verify_password(member["password_hash"], body.password):
            unauthorized()
        if platform:
            role, branch_id = "platform_admin", None
        else:
            role, branch_id = member["role"], member["branch_id"]
        refresh, digest = new_refresh_token()
        await store_refresh_token(
            db, digest, tenant_id=repo.tenant.id,
            staff_id=None if platform else member["id"],
            platform_admin_id=member["id"] if platform else None,
        )
        access = access_token(
            member["id"], role, repo.tenant.id,
            actor_id=member["id"], branch_id=branch_id, auth_version=0 if platform else member["auth_version"],
        )
    return {
        "accessToken": access,
        "refreshToken": refresh,
        "expiresIn": 900,
        "principal": {
            "type": "platform_admin" if platform else "staff",
            "role": role,
            "tenantId": str(repo.tenant.id),
        },
    }


@router.post("/auth/refresh", status_code=201)
async def refresh(body: RefreshInput, request: Request):
    """Rotate a refresh token. Replaying a rotated token revokes the family."""
    repo = request.state.repo
    try:
        async with repo.scoped() as db:
            previous = await rotate_refresh_token(db, body.refreshToken)
            replacement, digest = new_refresh_token()
            await complete_rotation(db, previous["id"], digest, repo.tenant.id)
            if previous["staff_id"]:
                member = await db.fetchrow(
                    "SELECT id, role, branch_id, auth_version FROM staff WHERE tenant_id = $1 AND id = $2 AND enabled FOR SHARE",
                    repo.tenant.id, previous["staff_id"],
                )
                if member is None:
                    unauthorized()
                role, branch_id, subject = member["role"], member["branch_id"], member["id"]
            else:
                role, branch_id, subject = "platform_admin", None, previous["platform_admin_id"]
            access = access_token(
                subject, role, repo.tenant.id, actor_id=subject, branch_id=branch_id, auth_version=member["auth_version"] if previous["staff_id"] else 0,
            )
    except TokenRejected:
        unauthorized()
    return {"accessToken": access, "refreshToken": replacement, "expiresIn": 900}


@router.post("/auth/logout", status_code=204)
async def logout(body: RefreshInput, request: Request, response: Response):
    repo = request.state.repo
    async with repo.scoped() as db:
        await db.execute(
            "UPDATE refresh_tokens SET revoked_at = clock_timestamp() WHERE token_hash = $1 AND revoked_at IS NULL",
            hashlib.sha256(body.refreshToken.encode()).digest(),
        )


@router.get("/auth/me")
async def me(request: Request):
    principal = getattr(request.state, "principal", None)
    if principal is None:
        unauthorized()
    return {
        "role": principal.get("role"),
        "tenantId": str(request.state.repo.tenant.id),
        "branchId": str(principal.get("branch_id")) if principal.get("branch_id") else None,
        "expiresAt": principal.get("expires_at"),
    }


def access_claims(token):
    """Exposed so the tenancy tests can assert the 15 minute access lifetime."""
    return decode_access(token)
