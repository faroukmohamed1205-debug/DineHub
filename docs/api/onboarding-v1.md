# Restaurant onboarding v1

Apply ledger migrations through 0006 on upgrades. The reserved admin context is suspended and never appears as a restaurant. For a fresh installation run the role,
schema and access scripts, baseline the ledger and omit seed.sql. Run
`python -m backend.bootstrap_admin` interactively with the migration login.
It accepts an email and hidden 16–256 character password once under a lock.
Use the schema's initial /r/admin context for control operations even
after more tenants arrive. POST /v1/auth/login with email, password and
scope "platform". Send its accessToken as Bearer on every platform call.

## Routes

Paths below follow the routing prefix. All bodies use JSON and successful
reads and updates return 200. Bilingual fields carry both languages. No
tenant identifier is accepted for routing. No pagination except list.

| Method and path | Request | Response and retry |
|---|---|---|
| POST /v1/platform/onboarding | slug, optional partial payload object | 201 Draft. Unique slug prevents duplicate creation. |
| GET /v1/platform/onboarding | optional after UUID | items with id, slug, revision, state and next UUID or null, 50 per page |
| GET /v1/platform/onboarding/{id} | none | Draft. Resume from its revision. |
| PATCH /v1/platform/onboarding/{id} | revision integer, action string, optional payload on save, role on invitation commands | Draft plus invitations array. Reload after a conflict. |
| POST /r/{slug}/v1/activation | token from link fragment and password (12–256 characters) | Anonymous, 204 once. Expired, revoked or spent tokens return 401. |

Draft has UUID id, immutable unique lowercase slug, integer revision starting
at 1, state, boolean destinationApproved and payload. PATCH locks the record.
A replay or competing update returns 409 INVALID_STATE. save replaces supplied
top-level fields in draft. submit validates and enters pending_review.
reject enters rejected and reopen returns to draft. approveDestination records
operator approval of the submitted destination or zero-deposit setup. It
makes no bank verification claim. approve then enters approved. activate
atomically creates an active tenant and publishes the reviewed profile.
suspend and resume toggle operational status. No billing operation occurs.

Activation returns owner and manager invitations with role, expiresAt and
relative link /r/{slug}/activate#token=... for a client to consume. Deliver
privately over HTTPS. No email service or activation UI is included. Only
the digest persists. revoke and reissue accept role owner or manager
(default manager) on active pending invitations. Replacement invalidates
the old token. Only reissue returns a new link. Lifetime is 24 hours.

## Complete payload on submit

Use marketplace-v1 Profile fields inside profile (name, description, city
as ar/en pairs, area and cuisine as slug/ar/en tags, HTTPS logoUrl and
coverUrl, priceRange 1–4, optional coordinates). Required text fields
are address, contact, distinct ownerEmail and managerEmail, IANA timeZone,
branchName and branchAddress. defaultLanguage is ar by default or en.
serviceHours.days contains seven Monday-first local opensAt/closesAt
HH:MM objects or null for a closed day. At least one day must open.
closures defaults to [] and contains RFC3339 startAt/endAt pairs.
durationMinutes is 15–480. capacity is positive and at most total seating.
cancellationNoticeMinutes is 0–525600. tables requires unique nonblank
label, positive capacity and mood quiet, family, friends, window or study.
menu requires name (English), nameAr and integer pricePiastres per entry.
Both arrays must be nonempty. Nonzero depositPiastres requires payment
with method instapay, vodafone_cash, etisalat_cash or orange_cash,
accountLabel, destination (InstaPay address or 6–32 digits) and HTTPS
qrImageUrl. Approval applies to the frozen submission only.

Errors use error.code/message/requestId. 400 INVALID_REQUEST for malformed
or incomplete input, 401 UNAUTHENTICATED, 403 FORBIDDEN for non-admin
platform requests, 404 NOT_FOUND for unknown resources, 409 SLUG_TAKEN
or INVALID_STATE, 413 PAYLOAD_TOO_LARGE above 64 KiB, 429 RATE_LIMITED.
Never log passwords, payloads or links.
