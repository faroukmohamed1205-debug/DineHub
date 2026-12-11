import asyncio
import os
from urllib.parse import urlparse

import httpx

from .core import log, publish
from .models import WalletEvent
from .payments import apply_event, queue_wallet
from .receipt_retention import purge_receipts
from .reservations import changed_reservations, expire, reservation


async def wallet_work(app, client, base, repo):
    async with repo.scoped() as db, db.transaction():
        # Lease actions before I/O. A crash leaves them available again in 30 seconds.
        actions = await db.fetch(
            """
            WITH next AS (
                SELECT payment_id,action FROM wallet_actions WHERE due_at <= clock_timestamp()
                ORDER BY due_at,payment_id,action LIMIT 5 FOR UPDATE SKIP LOCKED
            )
            UPDATE wallet_actions w SET due_at=clock_timestamp()+interval '30 seconds'
            FROM next WHERE w.payment_id=next.payment_id AND w.action=next.action
            RETURNING w.*
            """
        )
    for action in actions:
        await wallet_action(app, client, base, action, repo)


async def wallet_action(app, client, base, action, repo):
    payment_id, kind, amount = action["payment_id"], action["action"], action["amount_piastres"]
    async with repo.scoped() as db:
        attempt = await db.fetchrow("SELECT * FROM payments WHERE id=$1", payment_id)
    result = {}
    try:
        if kind != "create" or attempt["status"] == "pending":
            response = await client.post(
                f"{base}/payments/{payment_id}/{kind}",
                json={"paymentId": str(payment_id), "providerReference": attempt["provider_reference"], "amountPiastres": amount},
                headers={"Idempotency-Key": f"{payment_id}:{kind}:{amount}"},
            )
            response.raise_for_status()
            if response.content:
                result = response.json()
                if not isinstance(result, dict):
                    raise ValueError("Wallet adapter must return an object")
        async with repo.scoped() as db, db.transaction():
            booking = await reservation(db, attempt["reservation_id"], lock=True)
            if "event" in result:
                event = WalletEvent.model_validate(result["event"])
                if event.paymentId != payment_id:
                    raise ValueError("Wallet adapter returned another attempt")
                booking = await apply_event(db, event, reconciled=True) or booking
            checkout = result.get("checkoutUrl")
            if checkout is not None:
                url = urlparse(checkout)
                if url.scheme != "https" or not url.hostname or url.username or url.password:
                    raise ValueError("Wallet adapter returned an invalid checkout URL")
                await db.execute("UPDATE payments SET checkout_url=$2 WHERE id=$1 AND status='pending'", payment_id, checkout)
            payment_status = await db.fetchval("SELECT status FROM payments WHERE id=$1", payment_id)
            if kind == "create" and payment_status == "pending":
                await queue_wallet(db, payment_id, "reconcile", amount)
            if kind == "reconcile" and ("event" not in result or payment_status == "pending"):
                return
            if kind == "refund":
                refunded = await db.fetchval("SELECT refunded_piastres FROM payments WHERE id=$1", payment_id)
                if refunded < amount:
                    return
            await db.execute(
                "DELETE FROM wallet_actions WHERE payment_id=$1 AND action=$2 AND amount_piastres=$3 AND due_at=$4",
                payment_id, kind, amount, action["due_at"],
            )
        await changed_reservations(app.state.redis, [booking])
    except (httpx.HTTPError, ValueError):
        log.warning("Wallet action %s will be retried for %s", kind, payment_id)


async def tenant_sweep(app, repo, redis, last_release):
    """Expire holds and announce released orders for one tenant."""
    async with repo.scoped() as db, db.transaction():
        expired = await expire(db)
        current = await db.fetchval("SELECT clock_timestamp()")
        released = await db.fetch(
            """
            SELECT DISTINCT t.branch_id FROM orders o
            JOIN reservations r ON r.tenant_id=o.tenant_id AND r.id=o.reservation_id
            JOIN tables t ON t.tenant_id=r.tenant_id AND t.id=r.table_id
            WHERE o.status IN ('placed','preparing','ready')
              AND o.release_at > COALESCE($1::timestamptz, '-infinity'::timestamptz)
              AND o.release_at <= $2
            """, last_release, current,
        )
    await changed_reservations(redis, expired)
    # On startup or reactivation there is no checkpoint. Rescan due tickets
    # that are still visible in the kitchen. Never advance past a failed batch.
    if await publish(redis, [f"branch.{row['branch_id']}.kitchen" for row in released]):
        return current
    return last_release


async def background(app):
    redis = app.state.redis
    base = os.getenv("WALLET_ADAPTER_URL", "").rstrip("/")
    token = os.getenv("WALLET_ADAPTER_TOKEN")
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    retention_days = getattr(app.state, "receipt_retention_days", None)
    last_release = {}
    async with httpx.AsyncClient(headers=headers, timeout=4) as client:
        while True:
            try:
                active = await app.state.tenants.active()
                last_release = {tenant.id: last_release.get(tenant.id) for tenant in active}
                for tenant in active:
                    try:
                        repo = app.state.repo_for(tenant)
                        last_release[tenant.id] = await tenant_sweep(app, repo, redis, last_release[tenant.id])
                        if retention_days is not None:
                            await purge_receipts(repo, retention_days)
                        if base:
                            await wallet_work(app, client, base, repo)
                    except Exception:
                        log.exception("Background job failed for tenant %s", tenant.slug)
            except Exception:
                log.exception("Background job iteration failed")
            await asyncio.sleep(2)
