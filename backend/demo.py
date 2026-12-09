from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Request

from .core import ContractRoute, forbidden
from .models import Input
from .reservations import issue_session

router = APIRouter(prefix="/v1/dev", route_class=ContractRoute)
DEMO_BRANCH_ID = UUID("20000000-0000-4000-8000-000000000001")
DEMO_PHONE = "+201012345678"


class DemoIdentity(Input):
    role: Literal["customer", "manager", "reception", "kitchen"]
    branchId: UUID | None = None


@router.post("/sessions", status_code=201)
async def create_demo_session(body: DemoIdentity, request: Request):
    if body.role == "customer":
        if body.branchId is not None:
            forbidden()
        return await issue_session(request, {
            "kind": "customer", "phone_number": DEMO_PHONE, "phone_number_verified": True,
        }, None)

    if body.branchId is not None and body.branchId != DEMO_BRANCH_ID:
        forbidden()
    return await issue_session(request, {
        "kind": "staff", "sub": f"dinehub-demo:{body.role}",
    }, DEMO_BRANCH_ID)
