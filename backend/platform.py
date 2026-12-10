"""Platform administration: the cross-tenant audit view."""
from fastapi import APIRouter, Request

from .core import ContractRoute, forbidden, unauthorized

router = APIRouter(prefix="/v1/platform", route_class=ContractRoute)
LIMIT = 100


@router.get("/audit")
async def audit_view(request: Request):
    """Every audit row across every tenant. platform_admin only."""
    principal = getattr(request.state, "principal", None)
    if principal is None:
        unauthorized()
    if principal.get("role") != "platform_admin":
        forbidden()
    repo = request.state.repo
    async with repo.scoped(platform=True) as db:
        rows = await db.fetch(
            """SELECT id, tenant_id, actor_id, role, ip, action, object, result, created_at
               FROM audit_events ORDER BY created_at DESC, id DESC LIMIT $1""",
            LIMIT,
        )
    return {
        "items": [
            {
                "id": row["id"],
                "tenantId": str(row["tenant_id"]) if row["tenant_id"] else None,
                "actorId": str(row["actor_id"]) if row["actor_id"] else None,
                "role": row["role"],
                "ip": str(row["ip"]) if row["ip"] else None,
                "action": row["action"],
                "object": row["object"],
                "result": row["result"],
                "createdAt": row["created_at"],
            }
            for row in rows
        ]
    }
