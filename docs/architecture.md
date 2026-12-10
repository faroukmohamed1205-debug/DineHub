# DineHub architecture

DineHub serves Egyptian restaurants. Customers discover branch menus and tables by mood, reserve a specific table, pay a deposit and pre-order. Reception handles seating and checkout, kitchen staff see due orders, and managers operate within their assigned branch. Stage 1 defines the system and relational model. Stage 10 makes one deployment serve many restaurants as tenants; see [multi-tenancy](multi-tenancy.md). The [v1 contract](api-contract.md) defines the external interfaces.

## Components

| Component | Responsibility |
| --- | --- |
| Flutter customer client | Discovery, reservations, deposits and pre-orders |
| Staff POS and kitchen clients | Reception, cash payments, and order preparation |
| Next.js manager client | Branch operations using manager permissions |
| Cloudflare and Caddy | Edge filtering and TLS, origin routing and WebSocket upgrades |
| API and workers | Authentication, authorization, pricing, booking transactions, payment adapter, expiry and kitchen dispatch |
| PostgreSQL 16 with `btree_gist` | Source of truth for catalog, staff, sessions, bookings, orders and payments |
| Redis 7 and BullMQ | Rate limits, best-effort contention reduction, scheduled hints and live invalidations |

Start with one API deployment and one worker deployment sharing PostgreSQL, with separate database roles for runtime access and schema administration. Keep Redis and PostgreSQL on private connections. Use an external identity provider for verified customer phones and staff identities. Use a wallet adapter for provider calls and verified callbacks. Keep signing keys, database credentials and provider credentials in environment-managed secret storage. Store hashes of opaque session tokens and redact phone numbers, credentials and payment data from logs.

## Tenancy

Each restaurant is a tenant row with a slug, a name and a status, plus a theme row carrying its logo, palette, fonts and corner radius. Every domain table carries `tenant_id NOT NULL` with a foreign key and an index, and rows are addressed by the composite `(tenant_id, id)` key. A request resolves its tenant once, from the `/r/<slug>` prefix or the host's first label, in the outermost middleware; a `tenant_id` in the body is never trusted and is audited as a cross-tenant attempt.

Tenant-owned data is reachable only through the repository boundary, which opens a transaction as the unprivileged `dinehub_app` role and publishes the tenant on the connection. Row level security is enabled and forced on every tenant table, with policies on `current_setting('app.tenant_id')`, so a forgotten filter cannot leak a row. Schema changes run as the separate `dinehub_migrator` role; the runtime role is neither a superuser nor `BYPASSRLS`.

Authorization combines RBAC roles — `platform_admin`, `owner`, `manager`, `reception`, `kitchen`, `customer` — with ABAC policies in one Casbin file, enforced in a single middleware: tenant scoping, per-role discount ceilings and shift-scoped refunds. Customer phone, name and email are encrypted per field with `pgcrypto` under an environment key. An append-only `audit_events` table records every denial and every cross-tenant attempt, with a platform-wide view reserved to `platform_admin`.

## Booking and expiry

- Store normalized E.164 phones, UTC instants and half-open table slots `[start,end)`. Display times in the branch's IANA time zone. Discover availability with the same range-overlap rules as booking. Validate party size against capacity and require a future start.
- A reservation enters `pending`. PostgreSQL sets its deadline to 15 minutes from creation. The active statuses are `pending`, `confirmed` and `seated`. The partial unique table/slot index protects identical active slots and the GiST exclusion constraint protects overlapping active slots. Terminal history can coexist with a new booking for the same interval.
- Allocate one of three active positions per phone under a transaction-scoped advisory lock. The partial unique index on phone and position enforces the cap even under concurrent writes. Use READ COMMITTED and retry serialization failures, deadlocks and position collisions from competing writes before returning a resource conflict. Redis can coalesce booking attempts, with PostgreSQL deciding which transaction succeeds.
- Run an expiry sweep at least every 30 seconds in batches using `FOR UPDATE SKIP LOCKED`, plus targeted expiry before booking for overdue pending rows matching the phone or overlapping the proposed table slot. Lock affected rows in stable ID order and recheck status and deadline after locking. Availability reads can treat overdue pending rows as free because the write path clears them before insertion. Due holds cannot confirm even if cleanup lags. Expiration and cancellations free both the table interval and the phone position. Keep the expiry worker running when API traffic is idle.
- Authenticate before any idempotency lookup. Store each creation key and a SHA-256 digest of the normalized request, including verified actor and path. Perform lookup before mutable business checks, including quota and pricing. After a concurrent uniqueness failure, roll back and look up the committed key before translating the conflict. Replays return the same resource with its current representation. Keep keys for the life of their resources.

## Orders and settlement

Read available menu items for the reservation's branch inside the order transaction, lock the selected menu rows against concurrent edits while quoting, and snapshot item names and prices. Compute totals in integer EGP piastres with checked arithmetic. Insert order and line items together. Only a confirmed or seated reservation can accept an order. Lock the reservation for order creation, cancellation and settlement so related writes observe one reservation state. Orders become visible to the kitchen 15 minutes before the start, or immediately if created after that threshold. Reconcile due orders from PostgreSQL after worker restart and periodically while running. Kitchen devices load the current queue over REST and receive WebSocket invalidations.

Snapshot the branch deposit on booking. A zero deposit confirms in the booking transaction. Otherwise confirm only on a recorded cash deposit or authenticated wallet settlement received while the hold is live. Serialize reservation and payment transitions by locking the reservation first. A late wallet capture goes through refund/reconciliation and cannot revive a hold. On pending or confirmed cancellation, void unresolved attempts and refund any paid deposit. Reject reservation cancellation once any order is preparing, ready or served. Cancel placed orders in the same transaction as the reservation. Refund against the original method and reconcile provider state before recording `refunded`. For checkout, sum served order totals and credit any paid deposit. The remaining balance is the greater of zero or the difference. Refund any credit excess before completing the reservation. Close a seated reservation once all orders are served or cancelled and the balance is paid or zero. Freeze further ordering once a balance attempt exists in pending or paid state.

Create payment attempts transactionally and call the wallet provider after commit using the payment ID for provider-side deduplication. Workers reconcile pending attempts, late captures and refunds using database state and provider status. Never hold a database transaction across provider I/O. Emit WebSocket invalidations after commit. The protocol uses REST resynchronization and does not depend on durable event replay.

## Operations

Apply the schema with `psql -v ON_ERROR_STOP=1 -f db/schema.sql` to an empty PostgreSQL 16 database. Apply `db/seed.sql` only to a development or test database. The runtime account needs transactional data access plus sequence or function access where applicable. Limit schema changes and provider credentials to the processes that require them.

Set `JWT_SECRET` and `PII_KEY` in every non-development environment; both refuse to start in production without them. Set `DEFAULT_TENANT_SLUG` when a bare host name should serve a specific tenant. Migrations run as `dinehub_migrator`; the API and workers connect as `dinehub_app`.

Track hold expiry lag, booking conflicts, idempotent replay counts, pending wallet reconciliation age and overdue kitchen releases. Use request IDs to correlate logs. Back up PostgreSQL and test point-in-time recovery. After recovery, replay expiry and kitchen scans and reconcile pending payment attempts against the wallet provider. Redis can be rebuilt from durable state and connected clients resynchronize through REST.
