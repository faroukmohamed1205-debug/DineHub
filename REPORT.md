# Autonomous run report

Everything below is CI evidence or a tool result. I did not run any of it on a local machine, and I say so where that matters.

## Done and merged into release/candidate

**Task 1: CI guards (PR #49, merged)**

Merged into `release/candidate` at `e92941c4` with 7/7 checks green on the head commit.

- `set -o pipefail` added to the pytest step. Before it, the step's status came from `tee`, so a red suite reported green.
- Proven empirically, not argued: I pushed a deliberately failing test to the branch and the Backend tests job went red (53s run, `failure`); I then removed the test and re-ran, and the same job went green (62s run, `success`). Same workflow, same branch, only the probe differed.
- `DINEHUB_REQUIRE_ALL_TESTS` removed. No code read it; the job-level check that fails on any `SKIPPED` line already does the job, and pytest runs with `-ra` so skip reasons are always printed.
- The production image `deploy/Web.Dockerfile` is now built on every PR. Before this, only the demo image was built.

## Done, open for review

**Task 4: marketplace design (PR #50)**

Corrected against the live schema. Booking already requires a verified phone, so the earlier "anonymous booking keeps working" claim was wrong and is gone. The platform identity table is `customer_accounts`, because `public.customers` already exists as a tenant-owned table with `UNIQUE (tenant_id, phone_hash)` and a tenant-keyed digest; calling the new one `customers` would have been a collision. The merge is a four-step resumable backfill with no deletes, and rollback is a feature flag plus keeping the data, never a drop. Account deletion is specified: `DELETE /v1/me/account`, soft delete with PII erasure, sessions revoked, financial rows kept anonymised. Your six answers are recorded in the file.

**Task 2: onboarding (PR #51)**

Rebuilt, not merged.

The earlier branch could not be merged at all: it was cut before the audit work landed on `main`, so `backend/main.py` and `backend/policies/policy.csv` conflicted on lines the audit had already changed. GitHub refused to update the branch. Rather than fake a three-way merge, I cut `feat/onboarding` fresh from `release/candidate` and re-applied the work, so the diff is clean.

Fixed a real bug found on the way: `restaurant-onboarding.sql` carried a stray carriage return inside a comment. PostgreSQL ends a `--` comment at a carriage return, so the rest of that line was parsed as SQL and the migration died with a syntax error. That is the failure the migration step was hitting.

The CI now also provisions the database roles and applies migrations as the migration login with the tables owned by `dinehub_migrator`, which is what production has, instead of running them as a superuser against a fresh schema.

Not finished in that work group: the `web/` setup and activation screens, and the onboarding, permission and end-to-end tests. PR #51 is therefore not mergeable yet, and I have not merged it.

## Not done

Tasks 3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15 and 16 are not started. That is the whole marketplace build, the customer app, notifications, the admin screens, the web booking link, release prep and the end-to-end journey. Saying anything else would be a claim I cannot support.

## Not verified

- Anything on a real device. No Android build was produced.
- Anything that needs a running server or a local Docker Compose. My only verification channel is the repository's CI.
- The demo. I did not run `scripts/demo.sh` and cannot claim the app works.

## How to run what exists

1. `git fetch origin`
2. `git checkout release/candidate`
3. `docker compose up -d --build` (Docker Desktop must be running)
4. `bash scripts/demo.sh`
5. Open http://localhost:8080 for the guest app, http://localhost:3100 for reception

This is the same demo as before; nothing in this run changes what it does, because everything I merged is CI, one design document and a SQL fix on a branch that is not merged.

## Branch and PR state

- `main` is untouched at `1797de09`.
- `release/candidate` is at `e92941c4` (PR #49 merged).
- PR #50 (`docs/marketplace-design`, corrected design) is open against `release/candidate`.
- PR #51 (`feat/onboarding`, onboarding backend) is open against `release/candidate`, not green, not merged.
- PR #47 (`feat/restaurant-onboarding`) is superseded by PR #51 and should be closed.
