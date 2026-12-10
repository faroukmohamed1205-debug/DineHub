# Contributing

## Layout

- `backend/` the FastAPI service, SQL schema and Casbin policy.
- `db/` `schema.sql`, `seed.sql` and the runtime guard.
- `tests/` the backend suites.
- `mobile/` the Expo customer app. `web/` the Next.js staff app.
- `docs/` the API contract, architecture, multi-tenancy and CI notes.

## Before you open a pull request

1. Branch off `main` and keep the pull request to one concern.
2. Run the suites the change touches:

   ```bash
   docker compose up -d db redis
   psql "$DATABASE_URL" -f db/schema.sql && psql "$DATABASE_URL" -f db/seed.sql
   python -m pytest tests -q
   npm --prefix mobile run typecheck
   npm --prefix web run typecheck
   ```

3. Fill in the pull request template: what changed, how it was verified, and
anything the reviewer must know.
4. Wait for CI. Every check must be green before a merge: Backend tests, Staff
web checks, Mobile app checks, Docker builds, CodeQL, Analyze python and
Analyze javascript-typescript. A red check is not merged with a note; it is
fixed on the same branch.

## Conventions

- Money is an integer in EGP piastres everywhere, never a float.
- Every tenant-owned query goes through `TenantRepository`, which scopes the
row level policy; do not filter by `id` alone.
- New routes need a row in `backend/policies/policy.csv` for each role that may
reach them. A route with no row is a denial, and the denial is audited.
- New behaviour needs a test in `tests/`, and a change to the contract needs the
same change in `docs/api-contract.md`.
- No secrets in the repository, ever. Use `.env.example` for the names only.
