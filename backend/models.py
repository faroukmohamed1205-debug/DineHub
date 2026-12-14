import re
from datetime import UTC, datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, StrictInt, model_validator

MAX_MONEY = 9007199254740991
PHONE = re.compile(r"\+[1-9][0-9]{7,14}\Z")
RFC3339 = re.compile(r"\d{4}-\d{2}-\d{2}[Tt]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:[Zz]|[+-]\d{2}:\d{2})\Z")
Mood = Literal["quiet", "family", "friends", "window", "study"]
# The Stage 11 booking states. `pending` is gone: the search-step hold is `held`,
# a claimed transfer waits in `awaiting_transfer` for the guest and in
# `awaiting_review` for a receptionist, and a refused transfer is `rejected`.
ReservationStatus = Literal[
    "held", "awaiting_transfer", "awaiting_review", "confirmed",
    "seated", "completed", "cancelled", "expired", "rejected",
]
DepositMethodType = Literal["instapay", "vodafone_cash", "etisalat_cash", "orange_cash"]

# How long a table is held once the guest picks it. The customer no longer chooses
# this: the booking form asks for date, time, party size and mood only.
DEFAULT_SITTING_MINUTES = 90

# A receipt may be sent inline as a data URL. The JSON body cap is 64 KiB, so the
# string is bounded well under it and the decoded bytes are bounded again in SQL.
RECEIPT = re.compile(r"data:(image/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})")


def timestamp(value):
    if not isinstance(value, str) or not RFC3339.fullmatch(value):
        raise ValueError("An RFC 3339 timestamp with an offset is required.")
    return datetime.fromisoformat(value.upper()).astimezone(UTC)


Timestamp = Annotated[datetime, BeforeValidator(timestamp)]
PartySize = Annotated[StrictInt, Field(ge=1, le=32767)]
Money = Annotated[StrictInt, Field(ge=0, le=MAX_MONEY)]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


class SessionProof(Input):
    identityToken: Annotated[str, Field(min_length=1)]
    branchId: UUID = None


class Slot(Input):
    """A search window. Availability still needs both ends."""

    startAt: Timestamp
    endAt: Timestamp


class BookingSlot(Input):
    """The customer picks a start time; the server decides how long the table is held."""

    startAt: Timestamp


class Booking(Input):
    tableId: UUID
    partySize: PartySize
    slot: BookingSlot
    mood: Mood | None = None


class ReservationUpdate(Input):
    # A customer can cancel, and staff can seat or complete. `confirmed` and
    # `rejected` are deliberately absent: only reception decides those, and naming
    # one here is a 400 rather than a silent no-op.
    status: Literal["cancelled", "seated", "completed"]


class OrderLine(Input):
    selections: dict[str, list[str]] = Field(default_factory=dict, max_length=30)
    notes: str | None = Field(None, max_length=500)
    menuItemId: UUID
    quantity: Annotated[StrictInt, Field(ge=1, le=99)]


class OrderInput(Input):
    items: Annotated[list[OrderLine], Field(min_length=1, max_length=50)]


class OrderUpdate(Input):
    status: Literal["cancelled", "preparing", "ready", "served"]


class PaymentInput(Input):
    purpose: Literal["deposit", "balance"]
    # `transfer` starts a bank/wallet transfer claim; it never captures anything.
    method: Literal["cash", "wallet", "transfer"]


class WalletEvent(Input):
    eventId: Annotated[str, Field(min_length=1)]
    paymentId: UUID
    providerReference: Annotated[str, Field(min_length=1)]
    status: Literal["paid", "failed", "refunded"]
    amountPiastres: Money
    refundedPiastres: Money = None


class WalkIn(Input):
    # A walk-in is seated for an explicit duration by the receptionist, so this
    # field stays: it is staff input, not the customer's booking form.
    tableId: UUID
    partySize: PartySize
    durationMinutes: Annotated[StrictInt, Field(ge=1, le=480)]


class ServiceWindow(Input):
    opensAt: Annotated[str, Field(pattern=r"^(?:[01][0-9]|2[0-3]):[0-5][0-9]$")]
    closesAt: Annotated[str, Field(pattern=r"^(?:[01][0-9]|2[0-3]):[0-5][0-9]$")]


class ServiceHours(Input):
    days: Annotated[list[ServiceWindow | None], Field(min_length=7, max_length=7)] | None


class ExtendSitting(Input):
    minutes: Annotated[StrictInt, Field(ge=1, le=480)]


class TableMove(Input):
    reservationId: UUID
    destinationTableId: UUID


class OrderItemUpdate(Input):
    status: Literal["preparing", "ready"]


class RefundInput(Input):
    amountPiastres: Annotated[StrictInt, Field(ge=1, le=MAX_MONEY)]
    reason: Annotated[str, Field(min_length=1, max_length=280)] | None = None


class TransferReceipt(Input):
    """The guest's claim that they sent the deposit.

    Either an inline data URL (``receiptImage``) or a link to an image the guest
    already hosts (``receiptImageUrl``) is required — exactly one of them.
    """

    paymentId: UUID
    depositMethod: DepositMethodType
    transferReference: Annotated[str, Field(min_length=4, max_length=64)]
    receiptImage: Annotated[str, Field(max_length=48000)] | None = None
    receiptImageUrl: Annotated[str, Field(min_length=1, max_length=2048)] | None = None

    @model_validator(mode="after")
    def one_receipt(self):
        if (self.receiptImage is None) == (self.receiptImageUrl is None):
            raise ValueError("Send exactly one of receiptImage or receiptImageUrl.")
        if self.receiptImage is not None and not RECEIPT.fullmatch(self.receiptImage):
            raise ValueError("receiptImage must be a data: URL holding a png, jpeg or webp image.")
        if self.receiptImageUrl is not None and not self.receiptImageUrl.startswith(("https://", "http://", "/")):
            raise ValueError("receiptImageUrl must be an absolute or root-relative URL.")
        return self

    @property
    def decoded_receipt(self):
        """(bytes, content type) for an inline receipt, else (None, None)."""
        if self.receiptImage is None:
            return None, None
        import base64

        match = RECEIPT.fullmatch(self.receiptImage)
        return base64.b64decode(match.group(2), validate=True), match.group(1)


class TransferReject(Input):
    reason: Annotated[str, Field(min_length=3, max_length=280)]
