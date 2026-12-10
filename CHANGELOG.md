# Changelog

All notable changes to DineHub. Dates are Africa/Cairo.

## 2026-12-10

### Added
- **Stage 10, multi-tenant platform.** `tenants` and `tenant_theme`, a `tenant_id`
on all 18 tenant tables with a foreign key, an index and a forced row level
policy, tenant resolution from the subdomain or `/r/<slug>` by
`TenantMiddleware`, a single `TenantRepository` boundary keyed on
`(tenant_id, id)`, the unprivileged `dinehub_app` runtime role and a separate
`dinehub_migrator`, per-restaurant theming served from `GET /v1/theme` and
rendered as CSS variables by the clients, a guest menu with an Arabic and an
English tagline and story per item and mood tags, no signup, argon2id passwords
with 15 minute access tokens and rotating refresh tokens, Casbin ABAC in one
policy file with per-role discount ceilings and shift-scoped refunds, pgcrypto
field encryption for customer PII, and an append-only `audit_events` readable
only through `GET /v1/platform/audit`.
- **Stage 11, deposit by transfer.** Per-tenant `deposit_methods` exposed at
`GET /v1/deposit-methods`, the guest claim at
`POST /v1/reservations/{reservationId}/transfer` with a bank reference and a
receipt image, the reception review queue at `GET /v1/transfers` with `confirm`
and `reject`, and the reservation state machine `held` -> `awaiting_transfer`
(30 minutes by default) -> `awaiting_review` (no deadline, the table stays held)
-> `confirmed` | `rejected` | `expired`.
- **Stage 12, CI/CD.** PR and push CI (backend suite, frontend checks, image
builds), CodeQL on both languages, Dependabot and a release workflow on `v*`
tags.
- The DineHub app icon: gold cloche with robot antenna on dark green, installed
as the Android icon, adaptive icon, splash icon and staff-web favicon.

### Changed
- The customer booking form no longer asks for a duration. The guest picks a
start time and the server holds the table for `DEFAULT_SITTING_MINUTES`
(90 by default, 15 to 480), reported back as `durationMinutes`.
- Reservations no longer start as `pending`; a hold is `held` and a transfer
deposit has its own states. `confirmed` and `rejected` are decided only by a
receptionist or manager.
- `paid` for a transfer deposit is set by the reception review, never by the
guest.
