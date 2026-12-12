# Progress

Restart file for the release/candidate run. Read this first after a restart, then DECISIONS.md and NEEDS_FAROUK.md.

Branch of record: `release/candidate`. Nothing is merged into `main` without Farouk's explicit go-ahead.

## Done

- `#49` merged into `release/candidate` at `e92941c4`: the backend step uses `set -o pipefail`, so a failing suite turns the job red instead of hiding behind `tee`; a deliberately failing test was shown to turn the job red and then removed; the unused `DINEHUB_REQUIRE_ALL_TESTS` variable is gone; the job now also builds the production staff web image (`deploy/Web.Dockerfile`).
- `#50` marketplace design document rewritten against the real code: booking already requires a verified phone, the new table is `customer_accounts` (a platform level identity) because a `customers` table already exists per restaurant, the migration plan is additive with a data-preserving rollback, and account deletion is specified.
- `#51` restaurant onboarding rebuilt on `release/candidate` from a clean base. A real defect was found and fixed on the way: a stray carriage return inside a `--` comment in `db/migrations/restaurant-onboarding.sql` made PostgreSQL parse the rest of the line as SQL, which is what failed the migration step with a syntax error. The Backend tests job now provisions the database roles and applies `db/migrations/*.sql` as the migration login, the way production has it.
- `#52`, `#53`, `#54` opened against `release/candidate` (run report, versioned migration ledger, CI gate with the Docker demo smoke job plus CodeQL on the shipping branch).
- The demo smoke test was repaired at `b493838` on `ci/demo-smoke`. Two real defects were read out of the failure comment the job itself posted, not guessed at:
  - the booking body sent `slot.endAt`, but `BookingSlot` forbids extra fields, so `POST /v1/reservations` answered 400 and the smoke test died at the first booking. The guest picks a start time only; the server decides how long the table is held.
  - the held reservation's status was asserted as `pending`, a state the Stage 11 machine replaced with `held`.
- The smoke test now also walks the kitchen status flow on the live stack: the kitchen moves the order `placed -> preparing -> ready`, and after each step the guest reads their own order back and sees the same status. That is the customer view of kitchen status, proven end to end rather than in the unit suite alone.

## The full Golden Jewel menu (`feat/full-golden-jewel-menu`)

Farouk's verdict on the local demo was that only the placeholder tenant Nile
Table showed anything, nothing he asked for was there, and he wants Golden Jewel
in this build with Arabic/English switching and the logo working. This branch
takes the menu half of that: Golden Jewel's real menu instead of a 19-dish
sample. Nothing is merged; the pull request is open against `release/candidate`.

Done on the branch:

- `db/seed/golden-jewel-menu-categories.sql`: Golden Jewel's 17 sections, Arabic
  and English, in printed-menu order, each with `section` (food / drinks /
  dessert) and the PDF page it starts on.
- `db/seed/golden-jewel-menu-1.sql` and `-2.sql`: all 139 items (70 + 69) with
  their real section, Arabic and English name and description, price in
  piastres, the choice groups the kitchen offers, the second printed price where
  there is one, and the review flag on the 3 items the transcription doubts. The
  original 19 sample dishes keep their ids and their written tagline, story and
  picture.
- `db/seed.sql`: the 19-dish Golden Jewel block replaced by the three includes,
  and Nile Table (8 sections) and Cedar Grill (5) got their own sections so no
  existing row is left blank.
- `db/schema.sql` and `db/migrations/menu-catalogue.sql`: the `menu_categories`
  table and the per-item columns (bilingual text, section, choice groups, second
  price, review flag and note, PDF page), with the migration backfilling the
  rows already stored.
- `backend/Postgres.Dockerfile`: `db/seed` copied beside the seed script, so the
  container's first boot can resolve the includes.
- `backend/repository.py`: `menu_categories` registered as a tenant-owned table.
- `backend/core.py`: `representation()` decodes the columns named in
  `JSON_COLUMNS`, so the menu route publishes `choiceGroups` as an array the
  guest app can render instead of a JSON string it would have to parse by hand.
  An explicit allowlist, not a pool-wide jsonb codec, because
  `branches.service_hours` is jsonb and is written with `json.dumps`.
- `tests/test_golden_jewel_menu.py` (new): 139 items, 17 sections, both languages
  on a known dish and on every item, 12 items with choice groups, the two drinks
  priced by size keeping both figures, no null or zero price, the 3 flagged items
  present and orderable, and the menu paging past one hundred.
- `tests/test_tenancy.py`: the storefront test now pages the menu instead of
  reading one capped page, expects 164 seeded cards and asserts the bilingual
  tagline/story on the 44 rows that carry that copy; every card still has a
  section and a positive price. `menu_categories` joins the tenant-table list.
- `DECISIONS.md`: every judgement call written down (section naming, how a
  two-price drink is modelled, how the flag is represented, no foreign key on
  the section slug, the 44-card copy assertion, the `\ir` split, and why a jsonb
  column is decoded on the way out).

Verified by the checks on the pull request, not by a local run: on head
`86e305db` all eight were green - Backend tests, Docker builds, Docker demo
smoke, Staff web checks, Mobile app checks, Analyze python, Analyze
javascript-typescript and CodeQL. Three failures were found and fixed on the way,
each one from the failure text the job itself published rather than a guess: the
`NULL`-typed second-price column in part 1, the sample's copy block that failed
its `NOT NULL` check before `ON CONFLICT` could apply (now an `UPDATE`), and the
`jsonb` column published as text.

Left on this branch:

- Nothing is merged into `release/candidate` or `main`; that waits for Farouk.
- Golden Jewel's identity (dark green and gold, the logo, Arabic/English
  switching in the guest app) is the other half of what Farouk asked for and is
  not in this branch.
- The three flagged dishes still need the hotel's confirmation of price and
  description; they are seeded and visible with the note until then.

## In progress

- The Docker demo smoke job on `#54`. The job is the answer to "how do I check my environment": it boots `bash scripts/demo.sh` and then drives the live API with `bash scripts/demo-smoke.sh`.
- `#53` versioned migrations. The Backend tests job is red and the failing test name has not been read yet.

## Next

1. Get the Docker demo smoke job green on `#54`, then it becomes the gate every later feature asserts into.
2. Read the failing backend test on `#53` and fix the cause.
3. `#51`: the operator setup screens and the manager activation screen in `web/`, plus the onboarding, permission and end-to-end regression tests.
4. Marketplace backend with the five cross-tenant isolation tests (needs the `#50` design approved first).
5. Auth behind a provider interface with a development-only fake, the OTP provider comparison, account deletion, privacy and terms drafts.
6. Receipt upload, date/time picker, holidays and temporary closures.
7. Configurable defaults: unreviewed-transfer alert after 30 minutes, full refund if cancelled 3+ hours before, 15 minute late grace.
8. Customer app discovery, restaurant page, booking, pre-order, my bookings, tab bar, RTL.
9. Restaurant and admin screens, reports, end of day, web booking link, notifications.
10. Backup restore drill, error monitoring, rate limits, security review, dependency fixes, README.
11. End-to-end tests of the full journey, release prep, and the final `release/candidate` to `main` pull request.

## From the Microsoft review (video-only, no code seen)

Already present in the build: tenant isolation with RLS, server auth with argon2id/JWT/Casbin, the transfer deposit cycle with human review, one account per verified number, the date picker, hours and holidays, the cancellation and deposit policy, notifications, manager reports, the web booking link, and the kitchen screen with the cross-tenant release fix.

New work taken from it, in the order it was listed: kitchen order statuses with a customer view (started, see Done), ratings from a verified visit, variable deposit by party size or bill share, a waitlist, a hall map by table, number and language unification, a notice to the guest after confirmation, and a table suggestion from history.

## Blocked

- Nothing is merged into `main`, and nothing is deployed, until Farouk says so.
- The setup screens in `web/` for `#51` are a large surface and have not been started.
- Everything that needs money, an account or a credential is listed in NEEDS_FAROUK.md and is not attempted: OTP provider and spend ceiling, server and domain, Google Play account, deposit gateway.

## How this run is verified

I cannot run the suites on this machine. GitHub Actions is the verification, and a claim is only made after the checks on GitHub are green. Where a job cannot be read through the tools available, that is recorded here rather than guessed at.
