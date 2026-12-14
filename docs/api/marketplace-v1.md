# Marketplace v1

Contract for release/candidate following design #50. Directory routes use the
restaurants collection. Favorites use POST and DELETE. Existing verified
sessions replace the proposed new OTP flow. No delivery, commissions or
billing endpoints. All examples use synthetic data.

## Transport and access

UTF-8 JSON, camelCase. IDs are UUID strings, times are RFC 3339 with offset,
money is integer EGP piastres. All fields required unless marked optional.
Nullable fields are present with null. Send only documented body keys.
GET and DELETE have no body. Success is 200 unless specified.

Use a platform host with the active default tenant or a tenant host. The
existing /r/{slug} prefix selects the originating restaurant for session
authentication. POST /r/{slug}/v1/sessions with {"identityToken":"..."}
after phone verification. Use the returned sessionToken as Authorization
Bearer on /r/{slug}/v1/me and its children, or /v1/me on the same tenant
host. A session issued for A cannot authenticate at B. Obtain a session
for B using the same verified identity to book there. Each verified login
links only its own local customer. Unverified historical matches stay
unlinked. No staff or platform-admin credentials on /me. No request may
choose accountId or tenantId. Server resolves tenant from routing and
history from verified membership under each tenant's RLS scope.

DINEHUB_ACCOUNTS=1 enables account routes and linking. DINEHUB_DIRECTORY=1
enables public discovery. Both default off. Favorites require both for
listing and adding. A disabled operation returns 404 after authorization.
Rollback by disabling flags, keeping data. Never reuse a profile between
signed-in users. Ignore unknown response fields. Preserve existing guest,
staff, and /r/{slug}/v1 routes, including menus, availability, bookings,
cancellation and tenant-specific deposit methods. No public payment details.

## Collections

All collection GETs accept page (integer >=1, default 1) and pageSize
(integer 1..100, default 20). Page<T> is
{"items":[T],"page":1,"pageSize":20,"total":1}. Total counts matches
before pagination. Out-of-range pages return empty items. No filters or
sort overrides except those documented below.

## Customer operations

All require the verified customer bearer above.

| Method and path | Request | Result |
|---|---|---|
| GET /v1/me | none | Profile |
| PATCH /v1/me | one or both of name (1..100 nonblank characters or null to clear), locale ("ar" or "en") | Profile |
| GET /v1/me/bookings | pagination | Page<Booking> |
| GET /v1/me/orders | pagination | Page<Order> |
| GET /v1/me/favorites | pagination | Page<Favorite> for visible listings, ascending restaurantId |
| POST /v1/me/favorites | {"restaurantId":"10000000-0000-4000-8000-000000000011"} | Favorite, idempotent |
| DELETE /v1/me/favorites/{restaurantId} | UUID | 204 empty even if absent |
| DELETE /v1/me/account | none | 204 empty, sessions revoked |

Profile fields are account UUID, verified E.164 phone, nullable name and locale
(default ar). Phone is immutable. Example PATCH body and response follow.

```json
{"name":"نور","locale":"ar"}
```
```json
{"id":"10000000-0000-4000-8000-000000000012","phone":"+201000000001","name":"نور","locale":"ar"}
```

Booking and Order lists include only the caller's linked records across
restaurants, newest createdAt first then id ascending. Booking status is
held, awaiting_transfer, awaiting_review, confirmed, seated, completed,
cancelled, expired or rejected. Order status is placed, preparing, ready,
served or cancelled. partySize is a positive integer. Exact item examples
in order are Booking, Order and Favorite.

```json
{"id":"10000000-0000-4000-8000-000000000013","slug":"sample","status":"confirmed","startsAt":"2026-12-23T16:00:00Z","partySize":2,"createdAt":"2026-12-15T12:00:00Z"}
```
```json
{"id":"10000000-0000-4000-8000-000000000014","slug":"sample","reservationId":"10000000-0000-4000-8000-000000000013","status":"placed","totalPiastres":12000,"createdAt":"2026-12-15T12:05:00Z"}
```
```json
{"restaurantId":"10000000-0000-4000-8000-000000000011","slug":"sample"}
```

Deletion cancels cancellable bookings using the venue payment rules, clears
PII and lookup links, and retains anonymous financial and audit history.
A seated party or progressed kitchen order blocks deletion atomically (409).
Discard local credentials after success.

## Directory

Public GET, omit Authorization. Only active tenants with a complete,
published representative branch appear. Detail and list use the same fields.
One slug identifies one listing. Unpublished or suspended slugs return 404.

| Path | Request | Result |
|---|---|---|
| /v1/directory/restaurants | pagination and filters below | Page<Restaurant> |
| /v1/directory/restaurants/{slug} | tenant slug string | Restaurant |
| /v1/directory/areas | pagination | Page<Tag> |
| /v1/directory/cuisines | pagination | Page<Tag> |

Tag is {"slug":"sample","ar":"مثال","en":"Sample"}, sorted by slug.
Use area and cuisine tag slugs for exact filters. Optional q (1..100)
matches a case-insensitive substring of either name or description.
Optional priceRange is integer 1..4 (venue-supplied relative band).
Optional available and openNow are true or false. Combine filters with AND.
sort is nameAr (default), nameEn or priceRange, ascending then slug.
Availability means accepting reservations with configured seating. Check
the existing branch availability API for a specific party and slot.

Restaurant example and exact field set follow. name, description and city
are bilingual string pairs. logoUrl and coverUrl are URLs. hours contains
seven Monday-first local intervals or null for closed days. Closing at or
before opening means next day. timeZone is an IANA zone. openNow and
available are booleans. coordinates is null or numeric latitude and longitude.
rating is null until verified visits support a summary (future object with
numeric average 1..5 and positive integer count). Never synthesize values.

```json
{
  "restaurantId":"10000000-0000-4000-8000-000000000011",
  "branchId":"10000000-0000-4000-8000-000000000015",
  "slug":"sample","name":{"ar":"مثال","en":"Sample"},
  "description":{"ar":"وصف تجريبي","en":"Example description"},
  "logoUrl":"https://example.org/logo","coverUrl":"https://example.org/cover",
  "area":{"slug":"sample","ar":"مثال","en":"Sample"},
  "city":{"ar":"مدينة","en":"City"},
  "cuisine":{"slug":"sample","ar":"مثال","en":"Sample"},
  "hours":[{"opensAt":"10:00","closesAt":"22:00"},null,null,null,null,null,null],
  "timeZone":"Africa/Cairo","openNow":false,"available":true,
  "priceRange":2,"depositPiastres":0,"coordinates":null,"rating":null
}
```

## Errors

```json
{"error":{"code":"NOT_FOUND","message":"The resource was not found.","requestId":"10000000-0000-4000-8000-000000000016"}}
```

Branch on code. message is display-independent diagnostic text, requestId
is a correlation string. 400 INVALID_REQUEST for invalid input, 401
UNAUTHENTICATED for missing, expired or revoked sessions, 403 FORBIDDEN for
wrong roles or tenant overrides, 404 NOT_FOUND for hidden resources or
disabled features, 409 INVALID_STATE for blocked deletion, 413 PAYLOAD_TOO_LARGE
above 64 KiB, 429 RATE_LIMITED (honor Retry-After), 500 INTERNAL_ERROR,
503 SERVICE_UNAVAILABLE. Refresh state before retrying mutations.
