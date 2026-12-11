# DineHub marketplace: design for review

Design only. No code, no migration, no behaviour change in this branch.

Decided scope: one app that brings many restaurants together. The pilot starts
with a single restaurant, but the design is the marketplace from the start.
Book and eat in the restaurant only, no delivery. Arabic-first (Egyptian Arabic,
RTL) with English. Restaurants pay a flat monthly subscription, no commission.

## 1. What exists today

Each restaurant is an island.

- A guest reaches a restaurant through its own link (`/r/<slug>`) and books
  inside an anonymous session that belongs to that one tenant.
- A reservation, an order and a deposit all hang off that tenant-scoped session.
- Staff sign in per restaurant and see only their own restaurant, enforced by
  row level security plus the policy file. That rule is correct and stays.
- The platform operator can see across tenants; a restaurant never can.

So the missing pieces are exactly three: a public directory, one customer
account, and one list of bookings across restaurants.

## 2. What must not change

Any design here has to keep everything the audit just hardened:

- tenant isolation, with `tenant_id` always resolved server side, never from a body
- server side pricing and deposit amounts
- idempotency keys and double-booking protection
- PII encryption at rest, and the audit log

## 3. The central decision: a customer is not owned by a restaurant

Today the guest session is tenant-scoped. If we extend that, a person who books
at three restaurants has three identities and no way to see one list.

So: a platform level `customers` table, keyed on phone, with phone stored
encrypted exactly like profiles are today, plus a keyed digest column used for
equality lookup. We never need the plaintext to find a person, and a dump of the
table does not hand over a phone book.

- Anonymous guest booking keeps working, unchanged, for people who will not sign up.
- Once a customer verifies their phone, their bookings link to `customer_id`.
- A restaurant still only ever sees its own bookings. The customer sees all of theirs.

## 4. Data model (draft)

New platform level tables, deliberately with no `tenant_id`: a customer is not a
restaurant's property.

- `customers` (id, phone_enc, phone_digest unique, name, locale, created_at, deleted_at)
- `customer_sessions` (id, customer_id, refresh digest, device, expiry)
- `customer_links` (customer_id, tenant_id, first_seen_at) - where a customer has been
- `favorites` (customer_id, tenant_id)
- `ratings` (customer_id, tenant_id, reservation_id, stars, comment) - verified visits only

New tenant owned table, with `tenant_id NOT NULL`, forced row level security and
the same policy shape used everywhere else:

- `directory_profiles` (tenant_id, branch_id, cuisines, area, photo_url, blurb_ar,
  blurb_en, map_point, price_band, publish_status)

Changes to existing tables, all additive and all nullable:

- `reservations.customer_id` - null for a pure guest booking, set once a customer signs in
- `orders.customer_id` - same rule

No existing column changes type, no existing row is rewritten.

## 5. API shape

Public directory, anonymous:

- `GET /v1/directory?area=&cuisine=&mood=&q=&page=`
- `GET /v1/directory/{slug}` - branch, service hours, photos, menu preview, deposit policy

Customer account:

- `POST /v1/customers/otp/start` and `/verify` (phase 4, provider not chosen yet)
- `GET /v1/me/bookings` - one list, every restaurant
- `GET /v1/me/bookings/{id}` - own rows only
- `PATCH /v1/me/bookings/{id}` - cancel, inside the venue's own policy
- `GET` and `PUT /v1/me/favorites`

Unchanged: `/r/<slug>/v1/*` stays the guest surface, and every existing staff
route keeps its current shape and its current tenant scope.

## 6. Isolation and who may see what

- Directory: anonymous read, published and active tenants only. Suspended
  tenants never appear; the existing `active_tenant_directory` view already
  knows how to exclude them.
- Restaurant staff: unchanged. Their own restaurant only, by policy and by RLS.
- Customer: their own rows only, by a customer predicate in the policy plus RLS.
- A booking made from the directory is created inside the target tenant, so the
  existing idempotency and double-booking checks apply untouched.

Regression tests this phase has to add:

1. customer A cannot read or change customer B's bookings
2. a restaurant's staff cannot see a customer's bookings at other restaurants
3. the directory never lists a suspended tenant, and never leaks an unpublished one
4. a booking made from the directory lands in the correct tenant with the correct price
5. the same idempotency key from two different customers does not collide

## 7. Migration plan, additive and reversible

Step 1: new tables and nullable columns only. No behaviour change, no backfill.
Step 2: account creation ships behind a flag; guest booking is untouched.
Step 3: when a guest verifies a phone, link their existing sessions and bookings.
Step 4: switch on "my bookings" and the directory.

Each step is its own PR with its own migration, applied with the migration login
while the API and the worker are stopped. Every step can be rolled back by
dropping what it added; nothing destructive is ever required.

## 8. Open questions for you

1. One account per phone, even when the same person books at five restaurants?
   My recommendation: yes.
2. Book from the directory without an account, or force sign-in first?
   My recommendation: allow it, then offer to save the booking to an account.
3. Ratings from verified visits only, from day one?
   My recommendation: yes.
4. Does each restaurant keep its own InstaPay or wallet destination for the
   deposit, reviewed at onboarding? My recommendation: yes.
5. Area and cuisine: a fixed taxonomy now, or free tags until we know the market?
6. Subscription: one flat plan to start, or tiers?

## 9. Explicitly out of scope in this phase

Payment gateway, delivery, loyalty, advertising, and anything iOS specific.
