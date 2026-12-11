# DineHub progress (release/candidate)

Updated: 2026-12-11, autonomous run.

If a session restarts, read this file first and continue from **In progress**.

## Done

- #49 merged into `release/candidate` (`e92941c4`): `set -o pipefail` on the
  backend test step (proven with a deliberately failing test, then removed),
  a step that fails the job on any `SKIPPED`, `DINEHUB_REQUIRE_ALL_TESTS`
  removed because no code read it, and CI now builds the production staff web
  image `deploy/Web.Dockerfile`.
- Earlier audit work merged on the review branch: production secrets fail
  closed, CodeQL on the audit branch, separate PostgreSQL runtime role,
  suspended-tenant cache expiry, per-tenant kitchen release, production proxy
  routing, guest phone and receipt encryption, tenant-scoped idempotency,
  service hours and real table occupancy.

## In progress

- `ci/demo-smoke`: a "Docker demo smoke" CI job that boots the demo exactly the
  way the laptop does (`bash scripts/demo.sh`) and drives the live API with
  `bash scripts/demo-smoke.sh`, publishing logs as an artifact on failure.

## Next

1. #51 onboard a restaurant without SQL (web screens + onboarding tests).
2. Versioned migrations tool (#53).
3. #50 design fixes, then the marketplace backend with cross-tenant isolation
   tests.
4. Auth provider interface with a development-only fake, OTP provider
   comparison and account deletion.
5. Receipt upload from camera or gallery with compression and private storage.
6. Date and time picker, holidays and temporary closures.
7. Configurable defaults: 30-minute unreviewed-transfer alert, full refund for
   cancellations 3+ hours ahead, 15-minute late grace.
8. Customer app, notifications, restaurant and admin screens, web booking link,
   backup restore drill, release prep.

## Blocked (needs Farouk)

- OTP provider and a monthly spend limit. Until then the development-only fake
  stays, and it must be impossible to enable in production.
- Server and domain.
- Google Play account.
- Licence decision: selling the app, so no LICENSE file is added.

## Working rules in force

- One branch and one PR per task, all targeting `release/candidate`.
- Never merge into `main`, never force-push, never commit secrets, never weaken
  or delete a test or a security check to get green.
- Never claim something works unless CI or a real run proved it.
