import re
from datetime import UTC, datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, StrictInt

MAX_MONEY = 9007199254740991
PHONE = re.compile(r"\+[1-9][0-9]{7,14}\Z")
RFC3339 = re.compile(r"\d{4}-\d{2}-\d{2}[Tt]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:[Zz]|[+-]\d{2}:\d{2})\Z")
Mood = Literal["quiet", "family", "friends", "window", "study"]
ReservationStatus = Literal["pending", "confirmed", "seated", "completed", "cancelled", "expired"]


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
    startAt: Timestamp
    endAt: Timestamp


class Booking(Input):
    tableId: UUID
    partySize: PartySize
    slot: Slot


class ReservationUpdate(Input):
    status: Literal["cancelled", "seated", "completed"]


class OrderLine(Input):
    menuItemId: UUID
    quantity: Annotated[StrictInt, Field(ge=1, le=99)]


class OrderInput(Input):
    items: Annotated[list[OrderLine], Field(min_length=1, max_length=50)]


class OrderUpdate(Input):
    status: Literal["cancelled", "preparing", "ready", "served"]


class PaymentInput(Input):
    purpose: Literal["deposit", "balance"]
    method: Literal["cash", "wallet"]


class WalletEvent(Input):
    eventId: Annotated[str, Field(min_length=1)]
    paymentId: UUID
    providerReference: Annotated[str, Field(min_length=1)]
    status: Literal["paid", "failed", "refunded"]
    amountPiastres: Money
    refundedPiastres: Money = None


class WalkIn(Input):
    tableId: UUID
    partySize: PartySize
    durationMinutes: Annotated[StrictInt, Field(ge=1, le=480)]


class TableMove(Input):
    reservationId: UUID
    destinationTableId: UUID


class OrderItemUpdate(Input):
    status: Literal["preparing", "ready"]


class RefundInput(Input):
    amountPiastres: Annotated[StrictInt, Field(ge=1, le=MAX_MONEY)]
    reason: Annotated[str, Field(min_length=1, max_length=280)] | None = None
