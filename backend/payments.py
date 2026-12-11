import hashlib
import hmac
import os
import re
from uuid import UUID, uuid4

from fastapi import APIRouter, Request, Response

from .core import ContractRoute, Problem, actor, fingerprint, forbidden, invalid, keyed, missing, now, page, publish, representation, scope, unauthorized
from .models import MAX_MONEY, PaymentInput, RefundInput, WalletEvent
from .reservations import changed_reservations, reservation, reservation_access

router = APIRouter(prefix="/v1", route_class=ContractRoute)
PAYMENTS = """
SELECT id,reservation_id,purpose,method,status,amount_piastres,refunded_piastres,created_at,
       CASE WHEN status='pending' AND method='wallet' THEN checkout_url END AS checkout_url
FROM payments
"""


async def payment_json(db, payment_id):
    row = await db.fetchrow(PAYMENTS + " WHERE id=$1", payment_id)
    if row is None:
        missing()
    return representation(row)


async def settlement(db, reservation_id):
    orders = await db.fetchrow(
        """SELECT count(*) FILTER (WHERE status NOT IN ('served','cancelled')) AS open,
                  coalesce(sum(total_piastres) FILTER (WHERE status='served'), 0) AS total
           FROM orders WHERE reservation_id=$1""", reservation_id,
    )
    if orders["open"]:
        raise Problem("INVALID_STATE", "All orders must be served or cancelled.")
    paid = await db.fetchval(
        """SELECT coalesce(sum(amount_piastres-refunded_piastres), 0) FROM payments
           WHERE reservation_id=$1 AND status='paid'""", reservation_id,
    )
    return max(0, int(orders["total"] - paid)), max(0, int(paid - orders["total"]))


async def queue_wallet(db, payment_id, action, amount):
    await db.execute(
        """INSERT INTO wallet_actions(payment_id,action,amount_piastres) VALUES($1,$2,$3)
           ON CONFLICT(payment_id,action) DO UPDATE
           SET amount_piastres=GREATEST(wallet_actions.amount_piastres, excluded.amount_piastres)""",
        payment_id, action, amount,
    )


async def refund(db, row, amount):
    target = row["refunded_piastres"] + amount
    if row["method"] == "wallet":
        await queue_wallet(db, row["id"], "refund", target)
    else:
        await db.execute(
            "UPDATE payments SET refunded_piastres=$2,status=$3 WHERE id=$1",
            row["id"], target, "refunded" if target == row["amount_piastres"] else "paid",
        )


async def refund_credit(db, reservation_id, credit):
    rows = await db.fetch(
        """SELECT * FROM payments WHERE reservation_id=$1 AND status='paid'
           ORDER BY purpose DESC, created_at, id""", reservation_id,
    )
    for row in rows:
        amount = min(credit, row["amount_piastres"] - row["refunded_piastres"])
        if amount:
            await refund(db, row, amount)
            credit -= amount


async def cancel_payments(db, reservation_id):
    payments = await db.fetch(
        "SELECT * FROM payments WHERE reservation_id=$1 AND status IN ('pending','paid')", reservation_id,
    )
    for row in payments:
        if row["status"] == "pending":
            await db.execute("UPDATE payments SET status='voided' WHERE id=$1", row["id"])
            # Only a wallet attempt was ever handed to the adapter. A cash or transfer
            # row has no provider-side attempt to void, and queueing one would make the
            # worker post a void for money the platform never held.
            if row["method"] == "wallet":
                await queue_wallet(db, row["id"], "void", row["amount_piastres"])
        else:
            await refund(db, row, row["amount_piastres"] - row["refunded_piastres"])


@router.post("/reservations/{reservationId}/payments", status_code=201)
async def create_payment(reservationId: UUID, body: PaymentInput, request: Request, response: Response):
    async with request.state.repo.scoped() as db, db.transaction():
        principal = await actor(request, db)
        if principal["phone"] and body.method == "cash":
            forbidden()
        if principal["role"] == "kitchen":
            forbidden()
        # A transfer is a claim the guest makes about money they sent themselves, so
        # only the guest can start one — never staff acting on their behalf.
        if body.method == "transfer":
            if not principal["phone"]:
                forbidden()
            if body.purpose != "deposit":
                raise Problem("INVALID_STATE", "A transfer is only accepted for the deposit.")
        key, digest, existing = await keyed(db, request, principal, "payments", body.model_dump())
        if existing:
            response.status_code = 200
            return await payment_json(db, existing)
        booking = await reservation(db, reservationId, lock=True)
        reservation_access(principal, booking)
        if await db.fetchval(
            """SELECT EXISTS(SELECT 1 FROM payments WHERE reservation_id=$1 AND purpose=$2
               AND status IN ('pending','paid'))""", reservationId, body.purpose,
        ):
            raise Problem("PAYMENT_EXISTS", "A live payment already exists for this purpose.")
        if body.purpose == "deposit":
            if booking["status"] == "expired":
                raise Problem("HOLD_EXPIRED", "The reservation hold has expired.")
            if booking["status"] != "held":
                raise Problem("INVALID_STATE", "A deposit requires a held reservation.")
            amount = booking["deposit_piastres"]
        else:
            if booking["status"] != "seated":
                raise Problem("INVALID_STATE", "A balance requires a seated reservation.")
            amount, _ = await settlement(db, reservationId)
        if not 0 < amount <= MAX_MONEY:
            raise Problem("INVALID_STATE", "There is no payable amount within supported limits.")
        payment_id = uuid4()
        cash = body.method == "cash"
        # A transfer has no provider on our side at all: the guest pays from their own
        # bank app, so there is no reference to hand out and no wallet action to queue.
        provider_reference = None if cash or body.method == "transfer" else str(payment_id)
        await db.execute(
            """INSERT INTO payments(id,reservation_id,purpose,method,status,amount_piastres,
                      provider_reference,idempotency_key,request_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)""",
            payment_id, reservationId, body.purpose, body.method, "paid" if cash else "pending", amount,
            provider_reference, key, digest,
        )
        if body.method == "wallet":
            await queue_wallet(db, payment_id, "create", amount)
        elif cash and body.purpose == "deposit":
            await confirm_deposit(db, booking)
        elif body.method == "transfer":
            # Enter the transfer window. The trigger stamps its deadline; nothing in
            # this request chooses how long the guest has.
            await db.execute("UPDATE reservations SET status='awaiting_transfer' WHERE id=$1", reservationId)
        payload = await payment_json(db, payment_id)
        row = await reservation(db, reservationId)
        if body.method == "transfer":
            from .transfers import deposit_methods

            payload["depositMethods"] = await deposit_methods(db)
            payload["transferExpiresAt"] = row["transfer_expires_at"]
            payload["amountPiastres"] = amount
    await changed_reservations(request.app.state.redis, [row])
    return payload


async def confirm_deposit(db, booking):
    import asyncpg

    try:
        await db.execute("UPDATE reservations SET status='confirmed' WHERE id=$1", booking["id"])
    except asyncpg.CheckViolationError as exc:
        if booking["expires_at"] <= now():
            raise Problem("HOLD_EXPIRED", "The reservation hold has expired.") from exc
        raise


@router.get("/reservations/{reservationId}/payments")
async def reservation_payments(reservationId: UUID, request: Request):
    async with request.state.repo.scoped() as db:
        principal = await actor(request, db)
        reservation_access(principal, await reservation(db, reservationId))
        return await page(
            db, request, PAYMENTS + " WHERE reservation_id=$1", (reservationId,),
            sort="created_at", descending=True, identity=scope(principal),
        )


@router.get("/payments/{paymentId}")
async def get_payment(paymentId: UUID, request: Request):
    async with request.state.repo.scoped() as db:
        principal = await actor(request, db)
        payload = await payment_json(db, paymentId)
        reservation_access(principal, await reservation(db, payload["reservationId"]))
        return payload


@router.post("/payments/{paymentId}/refund")
async def refund_payment(paymentId: UUID, body: RefundInput, request: Request):
    """Refund part or all of a paid payment.

    The shift scoping lives in the policy file: `r.sub.shiftOpen` is false when the
    caller has no open shift, so the request never reaches this handler.
    """
    async with request.state.repo.scoped() as db, db.transaction():
        principal = await actor(request, db)
        if principal["role"] not in {"owner", "manager", "reception"}:
            forbidden()
        row = await db.fetchrow("SELECT * FROM payments WHERE id=$1 FOR UPDATE", paymentId)
        if row is None:
            missing()
        booking = await reservation(db, row["reservation_id"], lock=True)
        reservation_access(principal, booking)
        if row["status"] != "paid":
            raise Problem("INVALID_STATE", "Only a paid payment can be refunded.")
        outstanding = row["amount_piastres"] - row["refunded_piastres"]
        if not 0 < body.amountPiastres <= outstanding:
            invalid("The refund must not exceed the unrefunded amount.")
        await refund(db, row, body.amountPiastres)
        payload = await payment_json(db, paymentId)
    await changed_reservations(request.app.state.redis, [booking])
    return payload


def verify_signature(request, raw):
    secret = os.environ.get("WALLET_WEBHOOK_SECRET")
    if not secret:
        raise Problem("SERVICE_UNAVAILABLE", "Wallet verification is unavailable.")
    timestamp = request.headers.get("X-DineHub-Timestamp", "")
    signature = request.headers.get("X-DineHub-Signature", "")
    if not re.fullmatch(r"[0-9]{1,12}", timestamp) or not re.fullmatch(r"[0-9a-f]{64}", signature):
        unauthorized()
    if abs(int(now().timestamp()) - int(timestamp)) > 300:
        unauthorized()
    expected = hmac.new(secret.encode(), timestamp.encode() + b"." + raw, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(signature, expected):
        unauthorized()


def mismatch():
    raise Problem("PAYMENT_MISMATCH", "The event does not match the stored wallet attempt.")


@router.post("/webhooks/wallet", status_code=204)
async def wallet_webhook(body: WalletEvent, request: Request):
    verify_signature(request, await request.body())
    if body.status == "refunded":
        if not body.refundedPiastres or body.refundedPiastres > body.amountPiastres:
            invalid("A refund requires a valid cumulative refund amount.")
    elif "refundedPiastres" in body.model_fields_set:
        invalid("Only refund events may contain refundedPiastres.")
    async with request.state.repo.scoped() as db, db.transaction():
        booking = await apply_event(db, body)
    if booking:
        await changed_reservations(request.app.state.redis, [booking])


async def apply_event(db, event, *, reconciled=False):
    reservation_id = await db.fetchval("SELECT reservation_id FROM payments WHERE id=$1", event.paymentId)
    if not reservation_id:
        mismatch()
    booking = await reservation(db, reservation_id, lock=True)
    row = await db.fetchrow("SELECT * FROM payments WHERE id=$1", event.paymentId)
    # The adapter only ever speaks for a wallet attempt. A cash or transfer row can
    # never be confirmed by a webhook, which is what keeps a transfer deposit in
    # reception's hands.
    if (
        row["method"] != "wallet" or row["provider_reference"] != event.providerReference
        or row["amount_piastres"] != event.amountPiastres
    ):
        mismatch()
    digest = fingerprint(event.model_dump())
    inserted = await db.fetchval(
        """INSERT INTO wallet_events(id,payload_hash) VALUES($1,$2)
           ON CONFLICT (tenant_id,id) DO NOTHING RETURNING id""", event.eventId, digest,
    )
    if not inserted:
        recorded = await db.fetchval(
            "SELECT payload_hash FROM wallet_events WHERE tenant_id=current_tenant() AND id=$1", event.eventId,
        )
        if recorded != digest:
            mismatch()
        return None

    status, incoming = row["status"], event.status
    if incoming == "refunded":
        if not event.refundedPiastres or event.refundedPiastres > row["amount_piastres"]:
            mismatch()
        if event.refundedPiastres <= row["refunded_piastres"]:
            return None
        if status != "paid" and not reconciled and status not in {"failed", "voided"}:
            await queue_wallet(db, row["id"], "reconcile", row["amount_piastres"])
            return None
        if status != "paid" and event.refundedPiastres < row["amount_piastres"]:
            await queue_wallet(db, row["id"], "refund", row["amount_piastres"])
            return None
        await db.execute(
            "UPDATE payments SET refunded_piastres=$2,status=$3 WHERE id=$1", row["id"],
            event.refundedPiastres, "refunded" if event.refundedPiastres == row["amount_piastres"] else "paid",
        )
    elif incoming == "failed":
        if status == "pending":
            await db.execute("UPDATE payments SET status='failed' WHERE id=$1", row["id"])
        elif status == "paid" and not reconciled:
            await queue_wallet(db, row["id"], "reconcile", row["amount_piastres"])
        else:
            return None
    elif status in {"pending", "voided", "failed"}:
        if status == "failed" and not reconciled:
            await queue_wallet(db, row["id"], "reconcile", row["amount_piastres"])
            return None
        replacement = status == "failed" and await db.fetchval(
            """SELECT EXISTS(SELECT 1 FROM payments WHERE reservation_id=$1 AND purpose=$2
               AND status IN ('pending','paid') AND id<>$3)""",
            reservation_id, row["purpose"], row["id"],
        )
        can_capture = (
            status != "voided" and not replacement
            and booking["status"] == ("held" if row["purpose"] == "deposit" else "seated")
        )
        if not can_capture:
            await db.execute("UPDATE payments SET status='voided' WHERE id=$1", row["id"])
            await queue_wallet(db, row["id"], "refund", row["amount_piastres"])
        else:
            if row["purpose"] == "deposit":
                try:
                    async with db.transaction():
                        await confirm_deposit(db, booking)
                except Problem as exc:
                    if exc.code != "HOLD_EXPIRED":
                        raise
                    await db.execute("UPDATE payments SET status='voided' WHERE id=$1", row["id"])
                    await queue_wallet(db, row["id"], "refund", row["amount_piastres"])
                    return await reservation(db, reservation_id)
            await db.execute("UPDATE payments SET status='paid' WHERE id=$1", row["id"])
    else:
        return None
    return await reservation(db, reservation_id)
