# DineHub progress (release/candidate)

Updated: 2026-12-11, autonomous run.

If a session restarts, read this file first and continue from **In progress**.

## Done

- #49 merged into `release/candidate` (`e92941c4`): `set -o pipefail` on the
  backend test step (proven with a deliberately failing test, then removed),
  a step that fails the job on any `SKIPPED`, and CI now builds the production
  staff web image `deploy/Web.Dockerfile`. `DINEHUB_REQUIRE_ALL_TESTS` was
  removed because no code read it.
- Earlier audit work merged on the review branch and carried into `main`
  (`1797de09`): production secrets fail closed, CodeQL on the audit branch,
  separate PostgreSQL runtime role, suspended-tenant cache expiry, per-tenant
  kitchen release, production proxy routing, guest phone and receipt
  encryption, tenant-scoped idempotency, service hours and real table
  occupancy.
- `main` at `1797de09` is the last merge; nothing since has been merged there.

## In progress

- **#54** (`ci/demo-smoke`): completes the CI gate for `release/candidate`.
  - a `Docker demo smoke` job that boots the demo the way the laptop does
    (`bash scripts/demo.sh`) and drives the live API with
    `bash scripts/demo-smoke.sh` (four roles sign in, availability, a held
    reservation, a cash deposit, a kitchen order);
  - failure always uploads `demo-boot.log`, `demo-smoke.log` and the container
    logs as the `demo-logs` artifact, plus a `::error::` annotation;
  - CodeQL now runs on pull requests into `release/candidate`, which it did not
    before, so the release branch has the security check again.

## Next

1. #51 onboard a restaurant without SQL: the operator setup screens and the
   manager activation screen in `web/`, then the onboarding, permission and
   end-to-end regression tests.
2. #53 versioned migration tool: the ledger tests are failing; fix the cause.
3. #50 design fixes, then the marketplace backend with cross-tenant isolation
   tests.
4. Auth behind a provider interface with a development-only fake, OTP provider
   comparison and account deletion.
5. Receipt upload from camera or gallery with compression and private storage.
6. Date and time picker, holidays and temporary closures.
7. Configurable defaults: 30-minute unreviewed-transfer alert, full refund for
   cancellations 3 or more hours ahead, 15-minute late grace.
8. Customer app, notifications, restaurant and admin screens, web booking link,
   backup restore drill, release prep.

## Blocked (needs Farouk)

See `NEEDS_FAROUK.md`.

## Working rules in force

- One branch and one PR per task, all targeting `release/candidate`.
- Never merge into `main`, never force-push, never commit secrets, never weaken
  or delete a test or a security check to get green.
- Never claim something works unless CI or a real run proved it.
