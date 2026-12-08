# DineHub API contract v1

Frozen on **2026-12-09** (Africa/Cairo). Breaking changes require a new API version. All paths below are relative to the origin. Production uses HTTPS and WSS.

## HTTP conventions

Requests with bodies use `Content-Type: application/json`. Unknown fields, repeated scalar query parameters and JSON bodies on bodyless routes are rejected. Fields are required unless marked optional or nullable. IDs and idempotency keys are UUID strings. Timestamps are RFC 3339 with an explicit offset on input and UTC on output. Phones use E.164. Money is a JSON integer in EGP piastres from 0 through 9007199254740991. Clients send no prices, totals, currency or deposit amounts.

Send `Authorization: Bearer <sessionToken>` on protected requests. Tokens are opaque. Customer authorization comes from the verified phone, and staff authorization comes from an enabled branch membership. For records outside a caller's ownership or visibility, return 404. All errors have this shape, with a human-readable message and an opaque request ID. Clients branch on the code.

```json
{"error":{"code":"SLOT_UNAVAILABLE","message":"The table is unavailable.","requestId":"request-123"}}
```

Global errors apply to every route where relevant. A rate limit response includes `Retry-After` in seconds. An authentication error on a bearer-protected route includes `WWW-Authenticate: Bearer`.

| HTTP | Code | Condition |
| --- | --- | --- |
| 400 | INVALID_REQUEST | Invalid JSON, input shape, field value, or cursor |
| 400 | IDEMPOTENCY_KEY_REQUIRED | Missing key on a keyed route |
| 401 | UNAUTHENTICATED | Missing, expired, revoked or invalid credentials |
| 403 | FORBIDDEN | Authenticated principal lacks the required role |
| 404 | NOT_FOUND | Unknown or inaccessible resource |
| 405 | METHOD_NOT_ALLOWED | Method unsupported on a known path |
| 413 | PAYLOAD_TOO_LARGE | JSON body exceeds 64 KiB |
| 415 | UNSUPPORTED_MEDIA_TYPE | Body has an unsupported media type |
| 429 | RATE_LIMITED | Request or authentication rate limit exceeded |
| 500 | INTERNAL_ERROR | Unexpected server failure |
| 503 | SERVICE_UNAVAILABLE | Temporary dependency or service failure |

A list response is `{items: T[], nextCursor: string|null}`. List endpoints accept optional `limit` (1–100, default 50) and `cursor`; reuse the same filters and authenticated scope with each cursor. Pages use deterministic order with ID as the tie-breaker. Catalog and availability sort by ID ascending, reservations and ordinary orders by creation descending, and kitchen orders by release time ascending. Empty results return 200 with an empty list. A bodyless success is 204.

Keyed mutations require `Idempotency-Key: <UUID>`. Keys are global within each resource type. Repeating a successful request with the same verified identity, path and normalized body returns 200 and the current representation of the original resource. For another body, path or identity, return 409 `IDEMPOTENCY_CONFLICT` without disclosing the original resource. Failed attempts without a committed resource leave the key available for retry. Normalize timestamp offsets, sort order lines by menu item ID and hash the canonical request and authenticated identity. A temporary response failure can occur after commit, so retry with the original key.

## Representations

Fields below use `?null` for a field present with a nullable value.

| Type | JSON fields |
| --- | --- |
| Restaurant | `id, name` |
| Branch | `id, restaurantId, name, address, timeZone, depositPiastres` |
| Table | `id, branchId, label, capacity, mood` |
| MenuItem | `id, branchId, name, description, pricePiastres, available` |
| Slot | `startAt, endAt` |
| Reservation | `id, branchId, tableId, customerPhone, partySize, slot: Slot, status, depositPiastres, expiresAt, createdAt` |
| OrderItem | `menuItemId, name, quantity, unitPricePiastres, lineTotalPiastres` |
| Order | `id, reservationId, status, items: OrderItem[], totalPiastres, releaseAt, createdAt` |
| Payment | `id, reservationId, purpose, method, status, amountPiastres, refundedPiastres, createdAt, checkoutUrl?null` |
| Session | `sessionToken, expiresAt, principal` |

Names, labels, addresses, descriptions, phone numbers, time zones, statuses and checkout URLs are strings. Capacity, party size and quantity are integers. Availability is boolean. `principal` is either `{type:"customer",phone}` or `{type:"staff",staffId,branchId,role}`. Staff roles are `reception`, `kitchen` and `manager`.

- Mood is `quiet`, `family`, `friends`, `window` or `study`.
- Reservation status is `pending`, `confirmed`, `seated`, `completed`, `cancelled` or `expired`. Slots are half-open and finite. `expiresAt` is the original pending deadline in every status.
- Order status is `placed`, `preparing`, `ready`, `served` or `cancelled`.
- Payment purpose is `deposit` or `balance`. Method is `cash` or `wallet`. Status is `pending`, `paid`, `failed`, `voided` or `refunded`. `checkoutUrl` is an HTTPS customer checkout URL when available for a pending wallet payment, otherwise null.

## Sessions and discovery

| Method and path | Access | Body or query | Success | Additional errors |
| --- | --- | --- | --- | --- |
| POST `/v1/sessions` | External identity proof | `{identityToken:string, branchId?:UUID}` | 201 Session | 401 UNAUTHENTICATED, 403 FORBIDDEN |
| DELETE `/v1/sessions/current` | Session | No body | 204 | 401 UNAUTHENTICATED |
| GET `/v1/restaurants` | Public | Pagination | 200 list of Restaurant | — |
| GET `/v1/restaurants/{restaurantId}/branches` | Public | Pagination | 200 list of Branch | — |
| GET `/v1/branches/{branchId}/menu` | Public | Pagination | 200 list of available MenuItem | — |
| GET `/v1/branches/{branchId}/availability` | Public | Required `startAt,endAt,partySize`; optional `mood`; pagination | 200 list of Table | — |

The external provider verifies customer phone ownership and issues the identity proof. Omit `branchId` for a customer session and supply it for a staff session. Validate proof issuer, audience, expiry and identity kind. Staff identities require enabled membership for that branch. Sessions last eight hours and logout revokes the current token. Availability requires a future start, end after start and party size from 1 to 32767. Results are advisory.

## Reservations and orders

In the table, reception includes managers assigned to the same branch. Kitchen access includes branch managers and is limited to released orders for kitchen-only principals.

| Method and path | Access | Body or query | Success | Additional errors |
| --- | --- | --- | --- | --- |
| POST `/v1/reservations` | Customer, keyed | `{tableId, partySize, slot:Slot}` | 201 Reservation | 409 IDEMPOTENCY_CONFLICT, SLOT_UNAVAILABLE, ACTIVE_RESERVATION_LIMIT |
| GET `/v1/reservations` | Customer or reception | Pagination, optional `status` | 200 list of Reservation | — |
| GET `/v1/reservations/{reservationId}` | Owner or reception | No body | 200 Reservation | — |
| PATCH `/v1/reservations/{reservationId}` | Owner or reception | `{status:"cancelled"\|"seated"\|"completed"}` | 200 Reservation | 409 INVALID_STATE, HOLD_EXPIRED, BALANCE_DUE |
| POST `/v1/reservations/{reservationId}/orders` | Owner, keyed | `{items:[{menuItemId,quantity}]}` | 201 Order | 409 IDEMPOTENCY_CONFLICT, INVALID_STATE, MENU_ITEM_UNAVAILABLE |
| GET `/v1/reservations/{reservationId}/orders` | Owner or reception | Pagination | 200 list of Order | — |
| GET `/v1/orders/{orderId}` | Owner, reception or kitchen | No body | 200 Order | — |
| GET `/v1/branches/{branchId}/kitchen/orders` | Kitchen | Pagination | 200 list of released Order in placed, preparing or ready state | — |
| PATCH `/v1/orders/{orderId}` | Owner, reception or kitchen | `{status:"cancelled"\|"preparing"\|"ready"\|"served"}` | 200 Order | 409 INVALID_STATE |

Booking returns 400 `INVALID_REQUEST` if capacity is exceeded or the interval or party size is invalid. `SLOT_UNAVAILABLE` covers equal or overlapping active slots. `ACTIVE_RESERVATION_LIMIT` covers three active holds or reservations on the verified phone. Reads report overdue pending holds as expired. An operation requiring an unexpired hold returns `HOLD_EXPIRED` after the deadline.

Owners can cancel pending or confirmed reservations. Reception can also seat confirmed reservations and complete seated ones. Completion requires every order to be served or cancelled and settlement resolved. `BALANCE_DUE` covers an unpaid balance or unresolved credit refund. A request for the current writable status returns the current representation after authorization. Illegal transitions return `INVALID_STATE`.

An order contains 1–50 distinct menu item IDs with quantities from 1 through 99. Unavailable items or items outside the branch yield `MENU_ITEM_UNAVAILABLE`. Orders can be created while confirmed or seated, before a pending or paid balance attempt exists. The API calculates and snapshots prices. Owners and reception can cancel placed orders. Kitchen can advance released orders from placed to preparing to ready. Reception can mark ready orders served after seating. Staff roles may only advance or cancel orders in their branch.

## Payments

| Method and path | Access | Body or query | Success | Additional errors |
| --- | --- | --- | --- | --- |
| POST `/v1/reservations/{reservationId}/payments` | Owner for wallet, reception for cash or wallet, keyed | `{purpose:"deposit"\|"balance",method:"cash"\|"wallet"}` | 201 Payment | 409 IDEMPOTENCY_CONFLICT, HOLD_EXPIRED, INVALID_STATE, PAYMENT_EXISTS |
| GET `/v1/reservations/{reservationId}/payments` | Owner or reception | Pagination | 200 list of Payment | — |
| GET `/v1/payments/{paymentId}` | Owner or reception | No body | 200 Payment | — |
| POST `/v1/webhooks/wallet` | Wallet adapter | `{eventId:string,paymentId,providerReference:string,status:"paid"\|"failed"\|"refunded",amountPiastres,refundedPiastres?:integer}` | 204 | 400 INVALID_REQUEST, 409 PAYMENT_MISMATCH |

A partial refund keeps the payment paid and reports the cumulative refund in `refundedPiastres`. A fully refunded payment has status `refunded`. Payment amount comes from the deposit snapshot or the computed outstanding balance. A positive deposit requires a live pending reservation. A positive balance requires a seated reservation with all orders served or cancelled. Zero amounts produce `INVALID_STATE`. `PAYMENT_EXISTS` means an attempt for the same purpose is pending or paid. Cash creation records receipt immediately and wallet creation may return pending with a null URL. Poll the payment resource until the URL or a terminal status is available. Deposit receipt and confirmation are atomic. Refunds and voids are system actions triggered by cancellation, expiry or reconciliation.

The wallet adapter verifies the provider message and signs its own exact JSON bytes. Send Unix seconds in `X-DineHub-Timestamp` and lowercase hexadecimal HMAC-SHA256 in `X-DineHub-Signature`, signing the timestamp, an ASCII period and raw body. Reject invalid or stale signatures outside a 300-second window with 401. For a refund event, require `refundedPiastres` with the provider’s cumulative refunded amount, greater than zero and no larger than the original charge. Omit it for other events. Match reference, original amount and payment ID to the stored attempt, using one immutable provider reference per attempt. Return `PAYMENT_MISMATCH` for conflicting identifiers or amounts. Process authenticated duplicates and already superseded events as 204 without repeating effects. Reconcile contradictory provider states through the provider before advancing state. A late deposit capture cannot confirm an expired or cancelled reservation and must be refunded.

## WebSocket

Upgrade with `GET /v1/ws` and subprotocol `dinehub.v1`. A successful upgrade returns HTTP 101 and echoes the protocol. Unsupported protocol returns HTTP 400. Send one JSON object per UTF-8 text frame, at most 16 KiB. Client commands use a client-generated UUID `id`. Server acknowledgments and command errors echo that ID. Authentication uses the first frame within five seconds, with the same token as REST. Server rechecks session expiry, revocation and permission before subscriptions and protected delivery.

| Direction | Frame | Meaning |
| --- | --- | --- |
| Client | `{type:"authenticate",id,sessionToken}` | Authenticate the connection |
| Server | `{type:"authenticated",id,expiresAt}` | Authentication succeeded |
| Client | `{type:"subscribe",id,topic}` | Start receiving topic invalidations |
| Client | `{type:"unsubscribe",id,topic}` | Stop receiving topic invalidations |
| Server | `{type:"subscribed"\|"unsubscribed",id,topic}` | Subscription state updated |
| Server | `{type:"changed",topic,occurredAt}` | Refetch the corresponding REST resource |
| Server | `{type:"error",id?,code,message}` | Command rejected |

| Topic | Scope | Read model |
| --- | --- | --- |
| `branch.{branchId}.availability` | Any authenticated session | Branch availability |
| `branch.{branchId}.kitchen` | Branch kitchen or manager | Branch kitchen orders |
| `branch.{branchId}.reservations` | Branch reception or manager | Reservation list |
| `reservation.{reservationId}` | Owner or branch reception or manager | Reservation, orders and payments |

Subscribe and unsubscribe are idempotent. Limits are 50 topics per connection and 60 commands per minute. Command error codes are `INVALID_REQUEST`, `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND` and `RATE_LIMITED`, with the same meaning as REST. After a subscription acknowledgment, load the REST snapshot. Refetch if an invalidation arrives during the snapshot request. Events may be coalesced, duplicated or missed across disconnects. Reconnect with bounded exponential backoff, authenticate again, resubscribe and reload. Refresh visible data periodically while connected to recover from missed invalidations.

The server sends protocol pings every 30 seconds and closes if no pong arrives within 10 seconds. Close codes are 1000 for normal closure, 1003 for binary frames, 1007 for invalid UTF-8, 1009 for oversized frames, 1011 for server failure, 4401 for authentication timeout or invalidated session, and 4408 for sustained rate limiting. Use a fresh session before reconnecting after 4401.
