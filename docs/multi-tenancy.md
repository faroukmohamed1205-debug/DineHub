# Multi-tenant platform

Stage 10 turns DineHub from one restaurant into a platform that serves many
restaurants from one deployment. Every restaurant is a *tenant*: one row in
`tenants`, one palette in `tenant_theme`, and one `tenant_id` on every row of
every domain table. Nothing a client sends can choose the tenant.

## Tenants and the composite key

`tenants` carries `id`, `slug`, `name` and `status` (`active` / `suspended`).
`tenant_theme` carries the palette and typography: `logo_url`, `primary`,
`secondary`, `accent`, `bg`, `surface`, `text`, `font_ar`, `font_en` and
`radius`. A tenant without a theme row falls back to the built-in default.

Every tenant-owned table — `restaurants`, `branches`, `tables`, `menu_items`,
`staff`, `sessions`, `refresh_tokens`, `customers`, `reservations`, `orders`,
`order_items`, `payments`, `wallet_events`, `wallet_actions`,
`reservation_staff_actions`, `shifts`, `tenant_theme` and `audit_events` — has
`tenant_id uuid NOT NULL` with a foreign key to `tenants` and an index. Rows are
addressed by the composite key `(tenant_id, id)`, and the uniqueness constraints
that used to be global are now per tenant (for example a phone number is unique
within a tenant, not across the platform).

`db/seed.sql` backfills everything onto one tenant built from the original
restaurant data, `nile-table`, and adds a second tenant, `cedar-grill`, with a
different palette and a different menu so the isolation tests have something to
compare.

## Resolution

`backend/tenancy.py` resolves exactly one tenant per request, in this order:

1. A `/r/<slug>/…` path prefix, which is stripped before routing.
2. The first host label (`<slug>.example.com`), ignoring reserved labels such as
   `www`, `api`, `admin` and `localhost`.
3. `DEFAULT_TENANT_SLUG` (default `golden-jewel`), or the only active tenant.

`backend/middleware.py` runs this as the outermost middleware and publishes the
result on `request.state.tenant`; unknown or malformed slugs are rejected rather
than silently falling back. A `tenant_id` in a request body or query string is
never read — the authorization middleware treats it as a forged value, writes a
`crossTenant` audit event and answers `403`.

The active-tenant snapshot expires five seconds after the database read starts.
Requests using it do not extend its lifetime. An explicit subdomain or path for
a suspended tenant returns `404 NOT_FOUND` once its cached entry expires or a
worker refresh removes it. Reactivated tenants appear on the next refresh, and
bare hosts still use the configured active tenant or the sole active tenant.

The worker reads the active list from the database at the start of every cycle.
An existing WebSocket rechecks tenant activity while polling and before
forwarding events. If the tenant disappears, the connection closes with
`4401`. An idle connection can take one Redis poll (up to 250 ms under normal
polling) plus database and scheduling time to observe the expired snapshot.
Requests or worker cycles that already resolved a tenant can finish in flight.

## One repository boundary

`backend/repository.py` is the only way to reach tenant-owned data. A
`TenantRepository` is bound to the resolved tenant, and `repo.scoped()` opens a
transaction that

- `SET LOCAL ROLE dinehub_app` — the unprivileged runtime role,
- publishes `app.tenant_id` with `set_config(…, true)`,
- publishes `app.pii_key` for the encryption helpers,
- and, only for the platform-admin view, sets `app.platform`.

Its `one`, `exists`, `insert`, `update` and `delete` helpers all key on
`(tenant_id, id)`, so an endpoint cannot forget a filter. Table and column names
come from a fixed internal allow-list, never from input. Endpoints call
`request.state.repo.scoped()` instead of acquiring the pool directly.

## Row Level Security

Every tenant-owned table has `ROW LEVEL SECURITY` enabled and forced, with a
policy of the form

```sql
USING (tenant_id = current_setting('app.tenant_id')::uuid)
```

so even the table owner is subject to the policy. Tenant requests run as
`dinehub_app`, which has no `BYPASSRLS` and is not a superuser. Schema changes
run as the separate `dinehub_migrator` role, which is the only role that owns
the tables; the runtime role cannot alter them. The platform-admin read of
`audit_events` is the single path allowed to cross tenants, and it is gated by
`app.platform` plus the `platform_admin` role.

## Theming

`GET /v1/theme` returns the resolved tenant's identity:

```json
{
  "slug": "nile-table",
  "name": "ذا نايل تيبل",
  "theme": { "logoUrl": "…", "primary": "#245344", "accent": "#c9a227", "radius": 18 },
  "default": false
}
```

`default` is `true` only when the tenant has no theme row and the built-in
palette was used. Both clients fetch it on load and publish it as CSS custom
properties — `--dh-primary`, `--dh-secondary`, `--dh-accent`, `--dh-bg`,
`--dh-surface`, `--dh-text`, `--dh-radius`, `--dh-font-ar`, `--dh-font-en` — so
every component reads the tenant palette instead of a hardcoded restaurant
colour. One primary colour carries the surface and the accent is reserved for
detail.

- The guest app (`mobile/src/theme.tsx`) wraps the tree in `ThemeProvider`; the
  menu cards, buttons and chrome use `useTheme()`.
- The staff dashboard (`web/lib/theme.tsx`) wraps the layout in
  `TenantThemeProvider`; `web/app/styles.css` maps Tailwind tokens (`ink`,
  `panel`, `brand`, `accent`, `radius`) onto the variables.

## Guest menu

The guest flow stays signup-free: open the app, see the tenant logo and name,
and land straight on the menu — no splash screen and no extra step before
ordering. The menu is one card per item with its image, name, short story,
price and an add button. `menu_items` gained `tagline_ar`, `tagline_en`,
`story_ar`, `story_en`, `image_url` and `mood_tags`, so the mood chips filter
the items themselves as well as the table search.

## Authentication and authorization

- Passwords are **argon2id** (`backend/security.py`).
- Access tokens are 15-minute HS256 JWTs carrying the actor, role and tenant.
- Refresh tokens are opaque, single-use, stored only as a SHA-256 digest, and
  rotate on every use; replaying a rotated token revokes the whole family.
- Legacy opaque session tokens are still accepted for existing customer
  sessions and normalise to the `customer` role.

RBAC roles are `platform_admin`, `owner`, `manager`, `reception`, `kitchen` and
`customer`. ABAC lives in one Casbin file, `backend/policies/policy.csv` (model
in `model.conf`), and is enforced once in `backend/authorization.py` rather than
inside endpoints. A policy row is `p, role, resource, action, condition`, where
the condition is evaluated against the principal (role, tenant, branch, discount
ceiling, open shift, platform flag) and the object (path, tenant, discount,
method). That is how tenant scoping, per-role discount ceilings (owner
unlimited, manager 20000 piastres, reception 5000, everyone else 0) and
shift-scoped refunds are expressed.

## PII

Customer `phone`, `name` and `email` are encrypted at the field level with
`pgcrypto` (`pgp_sym_encrypt` / `pgp_sym_decrypt`), keyed from `PII_KEY` in the
environment. The key is published per transaction as `app.pii_key`, and reads
guard against a missing key so a query never decrypts with `NULL`. In
production `PII_KEY` (like `JWT_SECRET`) must be set; the development defaults
are only used outside it.

## Audit

`audit_events` is append-only (`tenant_id`, `actor_id`, `role`, `ip`, `action`,
`object`, `result`) and records every denial and every cross-tenant attempt,
including the forged-`tenant_id` case. Updates and deletes are rejected by the
schema. The platform-wide view, `GET /v1/platform/audit`, is restricted to
`platform_admin`.

## Tests

`tests/test_tenancy.py` proves the stage:

- a reception user of tenant A gets `404` on tenant B's reservation, table,
  order and menu (the rows are invisible under RLS);
- a request carrying a forged `tenant_id` in the body gets `403`, an audit row,
  and no foreign data;
- the two seeded tenants return different themes and different menu items;
- RLS, the foreign keys, the indexes and the runtime/migration role split are
  present in the schema;
- login returns a 15-minute access token and rotating refresh tokens with
  argon2id hashes, PII columns hold ciphertext, and the audit view is
  platform-admin only.

`tests/test_backend.py` is unchanged and keeps passing against the default
tenant.
