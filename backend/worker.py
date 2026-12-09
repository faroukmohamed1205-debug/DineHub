import asyncio
import os
from urllib.parse import urlparse

import httpx

from .core import log, publish
from .models import WalletEvent
from .payments import apply_event, queue_wallet
from .reservations import changed_reservations, expire, reservation


async def wallet_work(app, client, base):
    db_pool = app.state.db
    async with db_pool.acquire() as db, db.transaction():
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
        await wallet_action(app, client, base, action)


async def wallet_action(app, client, base, action):
    payment_id, kind, amount = action["payment_id"], action["action"], action["amount_piastres"]
    db_pool = app.state.db
    attempt = await db_pool.fetchrow("SELECT * FROM payments WHERE id=$1", payment_id)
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
        async with db_pool.acquire() as db, db.transaction():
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


async def background(app):
    redis, pool = app.state.redis, app.state.db
    base = os.getenv("WALLET_ADAPTER_URL", "").rstrip("/")
    token = os.getenv("WALLET_ADAPTER_TOKEN")
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    last_release = None
    async with httpx.AsyncClient(headers=headers, timeout=4) as client:
        while True:
            try:
                async with pool.acquire() as db, db.transaction():
                    expired = await expire(db)
                    current = await db.fetchval("SELECT clock_timestamp()")
                    released = await db.fetch(
                        """
                        SELECT DISTINCT t.branch_id FROM orders o JOIN reservations r ON r.id=o.reservation_id
                        JOIN tables t ON t.id=r.table_id
                        WHERE o.status='placed' AND o.release_at > $1 AND o.release_at <= $2
                        """, last_release or current, current,
                    )
                last_release = current
                await changed_reservations(redis, expired)
                await publish(redis, [f"branch.{row['branch_id']}.kitchen" for row in released])
                if base:
                    await wallet_work(app, client, base)
            except Exception:
                log.exception("Background job iteration failed")
            await asyncio.sleep(2)
