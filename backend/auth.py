"""Authentication: argon2id passwords, 15 minute access tokens, rotating refresh."""
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Request, Response
from pydantic import Field

from .core import ContractRoute, Problem, invalid, unauthorized
from .models import Input
from .repository import TenantRepository
from .security import (
    TokenRejected, access_token, complete_rotation, decode_access, new_refresh_token,
    rotate_refresh_token, store_refresh_token, verify_password,
)

router = APIRouter(prefix="/v1", route_class=ContractRoute)


class Credentials(Input):
    email: Annotated[str, Field(min_length=3, max_length=254)]
    password: Annotated[str, Field(min_length=1, max_length=256)]
    scope: Literal["staff", "platform"] = "staff"


class RefreshInput(Input):
    refreshToken: Annotated[str, Field(min_length=1, max_length=512)]


def tokens_for(subject, role, tenant_id, *, actor_id, branch_id=None, phone=None, platform=False):
    token = new_refresh_token()
    return token, access_token(
        subject, role, tenant_id, actor_id=actor_id, branch_id=branch_id, phone=phone,
    ), platform


@router.post("/auth/login", status_code=201)
async def login(body: Credentials, request: Request):
    """Exchange a password for a 15 minute access token and a refresh token."""
    repo = request.state.repo
    async with repo.scoped(platform=body.scope == "platform") as db:
        if body.scope == "platform":
            member = await db.fetchrow(
                "SELECT id, email, password_hash FROM platform_admins WHERE email = $1 AND enabled",
                body.email,
            )
        else:
            member = await db.fetchrow(
                "SELECT id, email, password_hash, role, branch_id FROM staff
                 WHERE tenant_id = $1 AND email = $2 AND enabled",
                repo.tenant.id, body.email,
            )
        if member is None or not member["password_hash"] or not verify_password(member["password_hash"], body.password):
            unauthorized()
        if body.scope == "platform":
            role, branch_id, platform = "platform_admin", None, True
        else:
            role, branch_id, platform = member["role"], member["branch_id"], False
        refresh, access, platform = tokens_for(
            member["id"], role, repo.tenant.id, actor_id=member["id"], branch_id=branch_id, platform=platform,
        )
        await store_refresh_token(
            db, new_refresh_token()[1] if False else __import__("hashlib").sha256(refresh.encode()).digest(),
            tenant_id=repo.tenant.id,
            staff_id=None if platform else member["id"],
            platform_admin_id=member["id"] if platform else None,
        )
    return {
        "accessToken": access,
        "refreshToken": refresh,
        "expiresIn": 900,
        "principal": {"type": "staff" if not platform else "platform_admin", "role": role, "tenantId": str(repo.tenant.id)},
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
                    "SELECT id, role, branch_id FROM staff WHERE tenant_id = $1 AND id = $2 AND enabled",
                    repo.tenant.id, previous["staff_id"],
                )
                if member is None:
                    unauthorized()
                role, branch_id, subject, platform = member["role"], member["branch_id"], member["id"], False
            else:
                role, branch_id, subject, platform = "platform_admin", None, previous["platform_admin_id"], True
            access = access_token(
                subject, role, repo.tenant.id, actor_id=subject, branch_id=branch_id, platform=platform,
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
            __import__("hashlib").sha256(body.refreshToken.encode()).digest(),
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


def decode_for_tests(token):
    """Exposed so the tenancy tests can assert the 15 minute access lifetime."""
    return decode_access(token)
