"""Append-only audit history.

Every denial and every cross-tenant attempt is written to ``audit_events``. The
table rejects UPDATE and DELETE with a trigger, and the application role holds no
UPDATE or DELETE privilege on it.
"""
import json
import logging

log = logging.getLogger(__name__)


async def record(db, *, tenant_id, actor_id, role, ip, action, obj=None, result="deny"):
    """Append one audit row. Never raises: auditing must not mask the original error."""
    try:
        await db.execute(
            """INSERT INTO audit_events(tenant_id,actor_id,role,ip,action,object,result)
               VALUES($1,$2,$3,$4,$5,$6,$7)""",
            tenant_id, actor_id, role, ip, action, json.dumps(obj or {}, default=str), result,
        )
    except Exception:  # a failed audit write must not break the request
        log.warning("Unable to append an audit event", exc_info=True)


def client_ip(request):
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",", 1)[0].strip()
    return request.client.host if request.client else None
