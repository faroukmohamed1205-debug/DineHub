from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Request

from .core import ContractRoute, forbidden
from .models import Input
from . import preview
from .reservations import issue_session

router = APIRouter(prefix="/v1/dev", route_class=ContractRoute)
DEMO_PHONE = "+201012345678"


class DemoIdentity(Input):
    role: Literal["customer", "manager", "reception", "kitchen"]
    branchId: UUID | None = None


@router.post("/sessions", status_code=201)
async def create_demo_session(body: DemoIdentity, request: Request):
    """Mint a session for the local demo, with no identity provider.

    The route is registered only while ``DEV_AUTH=1`` and the process refuses to
    start with ``DEV_AUTH`` in production, so this is the demo's own door.

    A guest becomes the fixed demo customer of the tenant its request resolved
    to. Staff name the branch they picked, or get the tenant's first one, and the
    seeded ``dinehub-demo:<role>`` membership in that branch decides what they may
    do. The branch is never a constant here: the demo has to sign in on whichever
    tenant the host opens on, not on one hard-coded branch of one fixture tenant.
    """
    if body.role == "customer":
        if body.branchId is not None:
            forbidden()
        # Only the isolated preview simulates verification of a fixed fictional
        # number. The caller never supplies an identity or verification flag.
        synthetic = preview.requested()
        if synthetic:
            async with request.state.repo.scoped() as db:
                await preview.check_database(db)
        return await issue_session(request, {
            "kind": "customer", "phone_number": preview.PREVIEW_PHONE if synthetic else DEMO_PHONE, "phone_number_verified": True,
        }, None, identity_verified=synthetic)

    branch_id = body.branchId
    if branch_id is None:
        # A branch outside the resolved tenant simply finds no membership below,
        # so the lookup goes through the tenant-scoped repository like every other
        # read.
        async with request.state.repo.scoped() as db:
            branch_id = await db.fetchval("SELECT id FROM branches ORDER BY name, id LIMIT 1")
        if branch_id is None:
            forbidden()
    return await issue_session(request, {
        "kind": "staff", "sub": f"dinehub-demo:{body.role}",
    }, branch_id)
