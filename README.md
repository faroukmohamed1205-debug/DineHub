# DineHub

[![CI](https://github.com/faroukmohamed1205-debug/DineHub/actions/workflows/ci.yml/badge.svg)](https://github.com/faroukmohamed1205-debug/DineHub/actions/workflows/ci.yml)

Restaurant table reservation and pre-ordering platform for the Egyptian market.

## What it does
- Customers find a table by mood, reserve it, and pre-order food before arriving.
- Restaurants get a reception screen, a kitchen display, and an admin portal.
- One deployment serves many restaurants, each with its own menu, staff and branding.

## Differentiators
1. Real table locking (Redis Redlock), so the same table can never be booked twice.
2. A small deposit deducted from the bill, which cuts no-shows. Guests can send it
by InstaPay or a mobile wallet and claim it with a receipt.
3. Pre-orders synced to the kitchen 15 to 20 minutes before the guest arrives.
4. Flat monthly subscription, no commission per guest.
5. Arabic-first and built for Egypt, including cash and wallet payments.
6. Book by mood: every table is tagged quiet / family / friends / window / study.
7. Multi-tenant by construction: row level security, per-tenant theming and an
append-only audit trail.

## Architecture
- Clients: Expo customer app, staff POS and kitchen display, Next.js admin portal.
- Edge: Cloudflare WAF, Caddy single origin, API gateway, Redis rate limiter,
WebSocket for live table updates.
- Booking engine: Redis Redlock hold for 15 minutes, confirmed on payment,
auto-released on expiry; the sitting length is a house setting, not a guest choice.
- Data: PostgreSQL 16 (ACID, PostGIS, tstzrange exclusion constraint), Redis 7
cluster, BullMQ / RabbitMQ.
- Rules: prices computed server-side only, idempotency keys on booking and order
creation, maximum 3 active reservations per phone number, holds expire after 15
minutes.

## Multi-tenancy
Each restaurant is a tenant resolved from its subdomain or a `/r/<slug>` path,
never from the request body. Every domain table carries `tenant_id` with a
foreign key, an index and a forced row level policy on
`current_setting('app.tenant_id')`; tenant requests run as the unprivileged
`dinehub_app` role while schema changes use `dinehub_migrator`. Guests see the
tenant logo, name and palette on open and land straight on the menu. Staff sign
in with argon2id passwords, 15-minute access tokens and rotating refresh tokens,
and Casbin policies enforce tenant scoping, discount ceilings and shift-scoped
refunds in one middleware. Customer phone, name and email are encrypted per
field, and every denial or cross-tenant attempt is written to an append-only
audit log. See [docs/multi-tenancy.md](docs/multi-tenancy.md).

## Build stages
1. Architecture, API contract, PostgreSQL schema and seed data.
2. Backend booking, orders and payments.
3. Customer mobile app screens.
4. Staff web app: reception and kitchen.
5. Staff operations: walk-in, no-show, table move, per-item kitchen status.
6. Deploy files (no VPS, no SSH, no domain required).
7. Local demo mode: `scripts/demo.sh`, dev auth and CORS.
8. Staff reservation visibility: today by default plus the next seven days.
9. Availability search fix, with the reason an empty result is empty.
10. Multi-tenant platform: tenants, row level security, per-restaurant theming,
RBAC/ABAC, PII encryption and audit.
11. Deposit by transfer: InstaPay and wallet accounts with a receipt, reception
review, and the booking form without a duration field.
12. Continuous integration and delivery: PR and push CI, CodeQL, Dependabot and
a release workflow on version tags.

## Run it locally

```bash
cp .env.example .env          # fill in the secrets you need
DEV_AUTH=1 docker compose up --build
```

The API listens on http://localhost:8000 (health at `/health`) and the staff web
app on http://localhost:3100. With `DEV_AUTH=1`, `scripts/demo.sh` seeds a demo
tenant, branch and staff logins so the reception, kitchen and manager screens
can be exercised without the external identity provider. Never set `DEV_AUTH=1`
with `DINEHUB_ENV=production`: the API refuses to start.

## Continuous integration
Every pull request runs the backend suite, the frontend checks and the image
builds. See `docs/ci.md`.
