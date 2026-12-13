# DineHub marketplace: design for review

Design only. No code, no migration, no behaviour change in this branch.

Decided scope: one app that brings many restaurants together. The pilot starts
with a single restaurant, but the design is the marketplace from the start.
Book and eat in the restaurant only, no delivery. Arabic-first (Egyptian Arabic,
RTL) with English. Restaurants pay a flat monthly subscription, no commission.

## 1. What exists today

Each restaurant is an island.

- A guest reaches a restaurant through its own link (`/r/<slug>`) and books
  inside a session that belongs to that one tenant.
- A booking already requires a verified phone number. There is no anonymous
  booking today: the server creates the tenant-scoped `customers` row after the
  phone is verified, and refuses the booking without it. `reservations.customer_id`
  is nullable only for a walk-in that staff seat directly, which carries no
  deposit. Nothing in this design changes that.
- A reservation, an order and a deposit all hang off that tenant-scoped session.
- Staff sign in per restaurant and see only their own restaurant, enforced by
  row level security plus the policy file. That rule is correct and stays.
- The platform operator can see across tenants; a restaurant never can.

So the missing pieces are exactly three: a public directory, one customer
identity that survives across restaurants, and one list of bookings.

## 2. What must not change

Any design here has to keep everything the audit just hardened:

- tenant isolation, with `tenant_id` always resolved server side, never from a body
- phone verification on every booking (see section 3)
- server side pricing and deposit amounts
- idempotency keys and double-booking protection
- PII encryption at rest, and the audit log

## 3. The central decision: a customer is not owned by a restaurant

Today `public.customers` is a tenant-owned table: `tenant_id NOT NULL`,
`UNIQUE (tenant_id, phone_hash)`, and `phone_hash` is computed by
`phone_lookup(phone, tenant)`, which keys the digest **on the tenant**. That is
deliberate and it stays. It is what stops one restaurant from looking a phone
number up in another restaurant's data.

The consequence is that the same person who books at three restaurants holds
three separate `customers` rows, and there is no way to show them one list.

So we add a **platform level identity above** the tenant rows, not instead of
them:

- A new platform table `customer_accounts`, keyed on the phone, one row per
  phone number. The phone is encrypted like profile PII is today, plus a
  platform-level keyed digest used only for equality lookup. The digest key does
  not include a tenant, so one phone maps to one account. A dump of the table
  still hands over no phone book.
- The existing tenant-owned `customers` table is **kept as it is**. It gains one
  additive, nullable column, `account_id`, pointing at the platform account. A
  restaurant keeps seeing exactly its own `customers` rows; only the platform
  can resolve them to one account.
- The tenant-scoped `phone_hash` and `phone_lookup()` keep working unchanged, so
  every existing booking path, RLS policy and isolation test still holds.

The name matters: the platform table is **not** called `customers`, because that
name is already taken by the tenant-owned table. Calling the new one `customers`
would have been a straight collision.

## 4. Data model (draft)

New platform level tables, deliberately with no `tenant_id`: a customer identity
is not a restaurant's property.

- `customer_accounts` (id, phone_digest unique, phone_enc, name_enc, locale,
  created_at, deleted_at)
- `customer_sessions` (id, account_id, refresh digest, device, expiry)
- `customer_tenants` (account_id, tenant_id, first_seen_at, last_seen_at)
- `favorites` (account_id, tenant_id)
- `ratings` (account_id, tenant_id, reservation_id, stars, comment) - verified
  visits only

Changes to existing tables, all additive and all nullable:

- `customers.account_id` - the tenant row this account owns, if it is linked yet
- no existing column changes type, and no existing row is rewritten in the same
  transaction that adds the column

New tenant owned table, with `tenant_id NOT NULL`, forced row level security and
the same policy shape used everywhere else:

- `directory_profiles` (tenant_id, branch_id, cuisines, area, photo_url, blurb_ar,
  blurb_en, map_point, price_band, publish_status)

## 5. Merging the existing `customers` rows

There is already customer data in `public.customers`. The merge is a backfill,
and it is designed so that nothing is deleted and no step is destructive:

Step 0 - create `customer_accounts`, `customers.account_id` and the new tables.
No behaviour change, no backfill, no reads switched over.

Step 1 - backfill, offline, in batches, idempotent and resumable:
for each existing `customers` row, decrypt its phone, compute the platform
digest, find or create the matching `customer_accounts` row, and set
`customers.account_id`. A row that already has an `account_id` is skipped, so
the job can be stopped and restarted safely. The job never deletes a tenant row
and never rewrites `phone_hash`.

Step 2 - account features ship behind a flag. Booking, staff screens and RLS are
untouched; the only new reader is "my bookings".

Step 3 - switch on the directory and "my bookings" once the backfill reports no
unlinked rows.

**Rollback, and why it does not lose data.** Once step 1 has run there is live
data in the new tables, so "roll back by dropping what it added" is not a
rollback, it is a data loss. The rollback is instead:

1. Turn the flag off. The product drops back to today's behaviour immediately;
   no data is touched. This is the rollback that is always available.
2. Stop the backfill job. It is resumable, so nothing is half-written.
3. Keep `customer_accounts`, `customers.account_id` and the new tables in place.
   They are inert without the flag.
4. Dropping them is a separate, explicitly approved action, and only after the
   data has been exported. It is never part of a rollback.

## 6. Account deletion

Privacy needs a real answer, not a flag: today there is no account deletion.

- `DELETE /v1/me/account` deletes the account the caller owns.
- It is a soft delete with erasure: `deleted_at` is stamped, the ciphertext PII
  columns (`phone_enc`, `name_enc`, and the tenant rows' copies) are set to NULL,
  and the platform digest is cleared so the phone can no longer be matched to
  this account.
- Every session and refresh token for the account is revoked in the same
  transaction.
- Bookings the person still holds are cancelled under the venue's own
  cancellation policy, and any deposit outcome follows that policy. The account
  and the bookings are then unlinked from the person.
- Financial and audit rows are kept, because they are the restaurant's books and
  the append-only audit trail. They keep their anonymous ids and hold no PII.
- The tenant-owned `customers` rows are kept with their PII erased, so a
  restaurant's history stays internally consistent and no row disappears.

## 7. API shape

Public directory:

- `GET /v1/directory?area=&cuisine=&mood=&q=&page=`
- `GET /v1/directory/{slug}` - branch, service hours, photos, menu preview,
  deposit policy

Customer account (the phone is verified before a booking is accepted, as today):

- `POST /v1/me/otp/start` and `/verify` (phase 6; provider not chosen yet)
- `GET /v1/me/bookings` - one list, every restaurant
- `GET /v1/me/bookings/{id}` - own rows only
- `PATCH /v1/me/bookings/{id}` - cancel, inside the venue's own policy
- `GET` and `PUT /v1/me/favorites`
- `DELETE /v1/me/account` - section 6

Unchanged: `/r/<slug>/v1/*` stays the guest surface, and every existing staff
route keeps its current shape and its current tenant scope.

## 8. Isolation and who may see what

- Directory: read, published and active tenants only. Suspended tenants never
  appear; the existing `active_tenant_directory` view already knows how to
  exclude them.
- Restaurant staff: unchanged. Their own restaurant only, by policy and by RLS.
- Customer: their own rows only, by a customer predicate in the policy plus RLS.
- A booking made from the directory is created inside the target tenant, so the
  existing idempotency and double-booking checks apply untouched.

Regression tests this phase has to add:

1. account A cannot read or change account B's bookings
2. a restaurant's staff cannot see a customer's bookings at other restaurants
3. the directory never lists a suspended tenant, and never leaks an unpublished one
4. a booking made from the directory lands in the correct tenant with the correct price
5. the same idempotency key from two different accounts does not collide
6. the same phone number books at two restaurants and resolves to one account
7. a booking without a verified phone is still rejected
8. deleting an account leaves its financial rows intact and its PII unreadable

## 9. Migration plan

Step 1: new tables and nullable columns only. No behaviour change, no backfill.
Step 2: the backfill job of section 5, offline, idempotent and resumable.
Step 3: account creation ships behind a flag; booking is untouched.
Step 4: switch on "my bookings" and the directory.

Each step is its own PR with its own migration, applied with the migration login
while the API and the worker are stopped. Rollback is section 5, and it is never
a drop.

## 10. Answers you have given

1. One account per phone, even when the same person books at five restaurants -
   yes.
2. Book from the directory without an account - no. Phone verification is
   required for a booking, exactly as it is today.
3. Ratings from verified visits only - yes.
4. Each restaurant keeps its own InstaPay or wallet destination for the deposit,
   reviewed at onboarding - yes.
5. Area and cuisine - a small fixed list that can grow.
6. Subscription - one flat plan to start.

## 11. Explicitly out of scope in this phase

Payment gateway, delivery, loyalty, advertising, and anything iOS specific.
