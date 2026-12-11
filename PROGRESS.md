# Progress

Restart file for the release/candidate run. Read this first after a restart, then DECISIONS.md and NEEDS_FAROUK.md.

Branch of record: `release/candidate`. Nothing is merged into `main` without Farouk's explicit go-ahead.

## Done

- `#49` merged into `release/candidate` at `e92941c4`: the backend step uses `set -o pipefail`, so a failing suite turns the job red instead of hiding behind `tee`; a deliberately failing test was shown to turn the job red and then removed; the unused `DINEHUB_REQUIRE_ALL_TESTS` variable is gone; the job now also builds the production staff web image (`deploy/Web.Dockerfile`).
- `#50` marketplace design document rewritten against the real code: booking already requires a verified phone, the new table is `customer_accounts` (a platform level identity) because a `customers` table already exists per restaurant, the migration plan is additive with a data-preserving rollback, and account deletion is specified.
- `#51` restaurant onboarding rebuilt on `release/candidate` from a clean base. A real defect was found and fixed on the way: a stray carriage return inside a `--` comment in `db/migrations/restaurant-onboarding.sql` made PostgreSQL parse the rest of the line as SQL, which is what failed the migration step with a syntax error. The Backend tests job now provisions the database roles and applies `db/migrations/*.sql` as the migration login, the way production has it.
- `#52`, `#53`, `#54` opened against `release/candidate` (run report, versioned migration ledger, CI gate with the Docker demo smoke job plus CodeQL on the shipping branch).

## In progress

- The Docker demo smoke job on `#54`. The job is the answer to "how do I check my environment": it boots `bash scripts/demo.sh` and then drives the live API with `bash scripts/demo-smoke.sh`.
- `#53` versioned migrations. The Backend tests job is red and the failing test name has not been read yet.

## Next

1. Get the Docker demo smoke job to actually run and go green on `#54`.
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

## Blocked

- Nothing is merged into `main`, and nothing is deployed, until Farouk says so.
- The setup screens in `web/` for `#51` are a large surface and have not been started.
- Everything that needs money, an account or a credential is listed in NEEDS_FAROUK.md and is not attempted: OTP provider and spend ceiling, server and domain, Google Play account, deposit gateway.

## How this run is verified

I cannot run the suites on this machine. GitHub Actions is the verification, and a claim is only made after the checks on GitHub are green. Where a job cannot be read through the tools available, that is recorded here rather than guessed at.
