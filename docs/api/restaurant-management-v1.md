# Restaurant management v1

Apply ledger migration 0004. Use /r/{slug}/v1 as the prefix and a Bearer
token issued in that context. JSON uses camelCase. No tenant override.
The following matrix covers the new APIs. Existing kitchen, reception,
order, deposit review and refund permissions remain in force. Reception
already handles cash deposits. No cashier role was added.

| Operation | Platform admin | Owner | Manager | Reception | Kitchen |
|---|---|---|---|---|---|
| List and inspect branches, tables and menu | scoped | all local | assigned | denied | denied |
| Create branch, edit profile or deposit | denied | yes | denied | denied | denied |
| Publish or unpublish | yes | denied | denied | denied | denied |
| Edit hours, availability, tables and basic dishes | denied | yes | assigned | denied | denied |
| Invite, list and change staff | denied | yes | denied | denied | denied |

All operations return 200 unless indicated. B below means /management/branches.
Use GET B or GET B/{id} to obtain the current revision. List reads take
limit (1–100, default 50) and opaque cursor. Response is items plus nextCursor.
No paging on object reads or mutations.

| Method and URL | Input | Output |
|---|---|---|
| GET B | list parameters | id, restaurantId, name, address, timeZone, depositPiastres, pausedUntil and revision per branch |
| POST B | restaurantId UUID and Branch fields | 201 id and revision. Repeated name within restaurant returns 409. |
| GET B/{id} | branch UUID | id, revision, Branch fields, depositPiastres, pausedUntil, nullable profile, published and accepting |
| GET B/{id}/tables | list parameters | id, label, capacity, mood |
| GET B/{id}/menu | list parameters | menu rows including unavailable dishes, bilingual names and descriptions |
| GET B/{id}/staff | list parameters | id, email, role, enabled, branchId |
| PATCH B/{id} | revision integer and exactly one field below | changed resource id and new branch revision, plus token and expiresAt on invite |
| POST /staff/accept | anonymous token and password of 12–256 characters | 204 once. Invalid, revoked, expired and spent tokens return 401. |

Branch contains nonblank name, address, IANA timeZone and serviceHours.days
(seven Monday-first local opensAt/closesAt HH:MM pairs or null days, at least
one service day). Existing GET and PATCH /branches/{id}/service-hours
continue to read and replace days, returning timeZone and days.

## PATCH fields

- branch replaces Branch fields. pausedUntil is a future RFC3339 instant
  or null to resume. accepting toggles reservations for a configured profile.
- profile is the reviewed directory shape in marketplace-v1, with bilingual
  name, city and description, cuisine and area tags, logoUrl, coverUrl,
  priceRange and optional coordinates. Replacement unpublishes until platform
  review. published is boolean. Public completeness checks still apply.
- depositPiastres is an integer from 0 to 9007199254740991. A positive
  amount requires an active destination. This API cannot redirect payouts.
- table has optional existing id, nonblank label, capacity 1–32767 and mood
  quiet, family, friends, study or window. Omit id for creation.
- item has optional id, name (English), nameAr, description, descriptionAr,
  integer pricePiastres, prepMinutes 1–240 and boolean available.
  Use customization APIs to change prices on dishes with choices.
- invite has email and role manager, reception or kitchen. Privately deliver
  the returned single-use token for /staff/accept. Lifetime 24 hours.
  Repeat with a fresh revision after expiry or revocation to reissue.
- staff has existing id, role, enabled boolean and destination branchId UUID.
  No owner assignment. Disabling a pending invite revokes it. A role, branch
  or access change invalidates session, refresh and access credentials.

Every PATCH uses a row lock and compares revision. After timeout read the
object again. Stale requests return 409 INVALID_STATE. Example mutation
`{"revision":1234,"pausedUntil":null}`. Audit stores actor, operation
and resource without token material. Arabic and English are returned
together and numeric prices are server-side piastres. Errors use
error.code/message/requestId with 400 INVALID_REQUEST, 401 UNAUTHENTICATED,
403 FORBIDDEN, 404 NOT_FOUND for foreign or missing rows, 409 INVALID_STATE,
413 PAYLOAD_TOO_LARGE and 429 RATE_LIMITED.
