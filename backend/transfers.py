"""Deposit by transfer: the tenant's accounts, the guest's claim, reception's review.

A guest who chooses a transfer deposit is shown the restaurant's own account (or
InstaPay address) and its QR image, sends the money from their bank app, and then
claims it with the reference their bank gave them plus a receipt image. That claim
is the only thing that can move the reservation from ``awaiting_review`` to
``confirmed`` — and only a receptionist or manager can do it. The customer side has
no route to ``confirmed`` at all.
"""
from typing import Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Request, Response
from fastapi.responses import RedirectResponse

from .core import (
    ContractRoute, Problem, actor, forbidden, invalid, missing, page, publish, representation, scope,
)
from .models import TransferReceipt, TransferReject
from .reservations import changed_reservations, reservation, reservation_access, reservation_json

router = APIRouter(prefix="/v1", route_class=ContractRoute)
TransferStatus = Literal["awaiting_review", "confirmed", "rejected", "expired"]

# One claim per reservation, joined to the reservation it belongs to and the guest
# who made it, so reception's queue can render name, party size, slot, amount,
# reference and receipt in a single read.
TRANSFERS = """
SELECT d.id, d.reservation_id, d.payment_id, d.method::text AS method, d.account_label,
       d.account_number, d.instapay_address, d.amount_piastres, decrypt_pii(d.transfer_reference_enc) AS transfer_reference,
       decrypt_pii(d.receipt_url_enc) AS receipt_image_url, (d.receipt_image_enc IS NOT NULL) AS has_receipt_image,
       d.status::text AS status, d.submitted_at, d.reviewed_at, d.rejection_reason,
       r.party_size, lower(r.slot) AS start_at, upper(r.slot) AS end_at,
       r.table_id, t.branch_id,
       CASE WHEN current_setting('app.pii_key', true) IS NULL THEN NULL
            ELSE decrypt_pii(c.phone_enc) END AS customer_phone,
       CASE WHEN current_setting('app.pii_key', true) IS NULL THEN NULL
            ELSE decrypt_pii(c.name_enc) END AS customer_name
FROM deposit_transfers d
JOIN reservations r ON r.tenant_id = d.tenant_id AND r.id = d.reservation_id
JOIN tables t ON t.tenant_id = r.tenant_id AND t.id = r.table_id
LEFT JOIN customers c ON c.tenant_id = r.tenant_id AND c.id = r.customer_id
"""


def transfer_json(row):
    result = representation(row, "start_at", "end_at", "has_receipt_image")
    result["slot"] = {"startAt": row["start_at"], "endAt": row["end_at"]}
    result["receiptImageUrl"] = row["receipt_image_url"] or (
        f"/v1/transfers/{row['id']}/receipt" if row["has_receipt_image"] else None
    )
    return result


async def deposit_methods(db):
    """The tenant's active deposit accounts. Row level security scopes this to one tenant."""
    rows = await db.fetch(
        """SELECT method::text AS method, account_label, account_number, instapay_address, qr_image_url
           FROM deposit_methods WHERE active ORDER BY method"""
    )
    return [
        {
            "method": row["method"],
            "accountLabel": row["account_label"],
            "accountNumber": row["account_number"],
            "instapayAddress": row["instapay_address"],
            "qrImageUrl": row["qr_image_url"],
        }
        for row in rows
    ]


async def fetch_transfer(db, transfer_id, lock=False):
    if lock:
        await db.fetchval("SELECT id FROM deposit_transfers WHERE id=$1 FOR UPDATE", transfer_id)
    row = await db.fetchrow(TRANSFERS + " WHERE d.id=$1", transfer_id)
    if row is None:
        missing()
    return row


def require_reviewer(principal):
    """Who may look at, and decide, a transfer claim."""
    if principal["role"] not in {"owner", "manager", "reception"}:
        forbidden()


def check_branch(principal, row):
    """An owner reads across the tenant; a manager or receptionist only their branch."""
    if principal["role"] != "owner" and principal["branch_id"] != row["branch_id"]:
        missing()


@router.get("/deposit-methods")
async def deposit_methods_endpoint(request: Request):
    async with request.state.repo.scoped() as db:
        return {"items": await deposit_methods(db)}


@router.post("/reservations/{reservationId}/transfer", status_code=201)
async def submit_transfer(reservationId: UUID, body: TransferReceipt, request: Request, response: Response):
    reference = body.transferReference.strip()
    if len(reference) < 4:
        invalid("A transfer reference must contain at least four characters.")
    image, content_type = body.decoded_receipt
    async with request.state.repo.scoped() as db:
        async with db.transaction():
            principal = await actor(request, db)
            # Only the guest claims a transfer: staff take cash at the desk instead.
            if not principal["phone"]:
                forbidden()
            booking = await reservation(db, reservationId, lock=True)
            reservation_access(principal, booking)
            existing = await db.fetchrow(
                "SELECT id, decrypt_pii(transfer_reference_enc) AS transfer_reference FROM deposit_transfers WHERE reservation_id=$1", reservationId,
            )
            if existing is not None:
                # One claim per reservation. A retry of the same claim replays it.
                if existing["transfer_reference"] == reference:
                    response.status_code = 200
                    return transfer_json(await fetch_transfer(db, existing["id"]))
                raise Problem("TRANSFER_EXISTS", "A transfer has already been claimed for this reservation.")
            if booking["status"] == "expired":
                raise Problem("HOLD_EXPIRED", "The transfer window has expired.")
            if booking["status"] != "awaiting_transfer":
                raise Problem("INVALID_STATE", "Start the transfer before claiming it.")
            payment = await db.fetchrow(
                """SELECT id, amount_piastres FROM payments
                   WHERE id=$1 AND reservation_id=$2 AND method='transfer' AND status='pending'""",
                body.paymentId, reservationId,
            )
            if payment is None:
                raise Problem("INVALID_STATE", "There is no pending transfer payment for this reservation.")
            method = await db.fetchrow(
                """SELECT method::text AS method, account_label, account_number, instapay_address
                   FROM deposit_methods WHERE method=$1::deposit_method AND active""",
                body.depositMethod,
            )
            if method is None:
                invalid("This restaurant does not accept that deposit method.")
            transfer_id = uuid4()
            # The account details are copied onto the claim: if the restaurant later
            # changes its number, reception still sees where this guest was told to pay.
            await db.execute(
                """INSERT INTO deposit_transfers(id,reservation_id,payment_id,method,account_label,
                       account_number,instapay_address,amount_piastres,transfer_reference_enc,
                       receipt_url_enc,receipt_image_enc,receipt_content_type)
                   VALUES($1,$2,$3,$4,$5,$6,$7,$8,
                          pgp_sym_encrypt($9, current_setting('app.pii_key')),
                          pgp_sym_encrypt($10, current_setting('app.pii_key')),
                          pgp_sym_encrypt_bytea($11, current_setting('app.pii_key')), $12)""",
                transfer_id, reservationId, payment["id"], body.depositMethod, method["account_label"],
                method["account_number"], method["instapay_address"], payment["amount_piastres"],
                reference, body.receiptImageUrl, image, content_type,
            )
            await db.execute("UPDATE reservations SET status='awaiting_review' WHERE id=$1", reservationId)
            row = await fetch_transfer(db, transfer_id)
            booking = await reservation(db, reservationId)
    await changed_reservations(request.app.state.redis, [booking])
    return transfer_json(row)


@router.get("/transfers")
async def transfers(request: Request, status: TransferStatus | None = None):
    async with request.state.repo.scoped() as db:
        principal = await actor(request, db)
        require_reviewer(principal)
        return await page(
            db, request, TRANSFERS + """ WHERE ($1::text IS NULL OR d.status::text=$1)
                   AND ($2::boolean OR t.branch_id=$3)""",
            (status, principal["role"] == "owner", principal["branch_id"]), sort="submitted_at", descending=True, identity=scope(principal), render=transfer_json,
        )


@router.post("/transfers/{transferId}/confirm")
async def confirm_transfer(transferId: UUID, request: Request):
    """Confirm a transfer deposit. This is the only path into `confirmed` for one."""
    async with request.state.repo.scoped() as db:
        async with db.transaction():
            principal = await actor(request, db)
            require_reviewer(principal)
            claim = await fetch_transfer(db, transferId, lock=True)
            check_branch(principal, claim)
            if claim["status"] != "awaiting_review":
                raise Problem("INVALID_STATE", "Only a transfer awaiting review can be confirmed.")
            booking = await reservation(db, claim["reservation_id"], lock=True)
            if booking["status"] != "awaiting_review":
                raise Problem("INVALID_STATE", "The reservation is no longer awaiting review.")
            # awaiting_review has no deadline, so this transition carries no clock
            # check: the table stayed held the whole time the guest waited.
            await db.execute("UPDATE reservations SET status='confirmed' WHERE id=$1", claim["reservation_id"])
            await db.execute(
                """UPDATE deposit_transfers SET status='confirmed', reviewed_at=clock_timestamp(),
                       reviewed_by=$2 WHERE id=$1""",
                transferId, principal["staff_id"],
            )
            await db.execute("UPDATE payments SET status='paid' WHERE id=$1 AND status='pending'", claim["payment_id"])
            row = await fetch_transfer(db, transferId)
            booking = await reservation(db, claim["reservation_id"])
    redis = request.app.state.redis
    await changed_reservations(redis, [booking])
    await publish(redis, [f"branch.{booking['branch_id']}.kitchen"])
    return {"transfer": transfer_json(row), "reservation": reservation_json(booking)}


@router.post("/transfers/{transferId}/reject")
async def reject_transfer(transferId: UUID, body: TransferReject, request: Request):
    """Refuse a transfer deposit: the reason is required and the table is released."""
    async with request.state.repo.scoped() as db:
        async with db.transaction():
            principal = await actor(request, db)
            require_reviewer(principal)
            claim = await fetch_transfer(db, transferId, lock=True)
            check_branch(principal, claim)
            if claim["status"] != "awaiting_review":
                raise Problem("INVALID_STATE", "Only a transfer awaiting review can be rejected.")
            booking = await reservation(db, claim["reservation_id"], lock=True)
            if booking["status"] != "awaiting_review":
                raise Problem("INVALID_STATE", "The reservation is no longer awaiting review.")
            # `rejected` is terminal, so the trigger clears active_position and both
            # booking indexes let go of the slot immediately.
            await db.execute("UPDATE reservations SET status='rejected' WHERE id=$1", claim["reservation_id"])
            await db.execute(
                """UPDATE deposit_transfers SET status='rejected', rejection_reason=$2,
                       reviewed_at=clock_timestamp(), reviewed_by=$3 WHERE id=$1""",
                transferId, body.reason.strip(), principal["staff_id"],
            )
            await db.execute("UPDATE payments SET status='voided' WHERE id=$1 AND status='pending'", claim["payment_id"])
            row = await fetch_transfer(db, transferId)
            booking = await reservation(db, claim["reservation_id"])
    # The guest learns the outcome from their own reservation, which now carries
    # depositTransfer.rejectionReason.
    await changed_reservations(request.app.state.redis, [booking])
    return {"transfer": transfer_json(row), "reservation": reservation_json(booking)}


@router.get("/transfers/{transferId}/receipt")
async def receipt(transferId: UUID, request: Request):
    """Serve the receipt the guest uploaded, from the tenant's own row."""
    async with request.state.repo.scoped() as db:
        principal = await actor(request, db)
        row = await db.fetchrow(
            """SELECT reservation_id, receipt_image_enc, receipt_content_type, receipt_url_enc
               FROM deposit_transfers WHERE id=$1""", transferId,
        )
        if row is None:
            missing()
        booking = await reservation(db, row["reservation_id"])
        if principal["phone"]:
            reservation_access(principal, booking)
        else:
            require_reviewer(principal)
            check_branch(principal, booking)
        headers = {"Cache-Control": "private, no-store"}
        if row["receipt_image_enc"] is not None:
            image = await db.fetchval(
                "SELECT pgp_sym_decrypt_bytea($1, current_setting('app.pii_key'))", row["receipt_image_enc"],
            )
            return Response(
                content=image,
                headers=headers,
                media_type=row["receipt_content_type"] or "application/octet-stream",
            )
        if row["receipt_url_enc"] is not None:
            url = await db.fetchval("SELECT decrypt_pii($1)", row["receipt_url_enc"])
            return RedirectResponse(url, headers=headers)
        missing()
