# CI and CD

Every workflow lives in `.github/workflows`. Nothing runs on a laptop only.

## ci.yml

Runs on every pull request and on every push to `main`.

| Job | What it does |
| --- | --- |
| Backend tests | Python 3.12, PostgreSQL 16 and Redis 7 service containers. Loads `db/schema.sql` then `db/seed.sql`, then runs `pytest tests -q`. |
| Mobile app checks | `npm ci` then `npm run typecheck` in `mobile`. |
| Staff web checks | `npm ci`, `npm run typecheck` and `npm run build` in `web`. |
| Docker builds | Builds the API, staff web and customer app images with the GitHub Actions cache. No push. |

A failing job fails the workflow. The pull request cannot be merged while it is red.

## release.yml

Runs when a tag starting with `v` is pushed.

1. Builds and pushes the three images to GHCR, tagged with the release tag and `sha-<commit>`.
2. The deploy job only runs when the repository variable `DEPLOY_ENABLED` is `true`, and it sits behind the `production` environment, so it needs manual approval.

## codeql.yml

Static analysis for Python and JavaScript/TypeScript on every push to `main`, every pull request into `main`, and weekly.

## dependabot.yml

Weekly dependency updates for `backend`, `tests`, `web`, `mobile`, Docker and the Actions themselves.

## Secrets and variables

The release workflow needs these once the VPS exists. None of them are set today.

| Name | Kind | Used for |
| --- | --- | --- |
| `DEPLOY_HOST` | secret | VPS address |
| `DEPLOY_USER` | secret | SSH user |
| `DEPLOY_SSH_KEY` | secret | SSH private key |
| `DEPLOY_PATH` | variable | Directory holding `docker-compose.prod.yml` |
| `DEPLOY_ENABLED` | variable | Must be `true` before any deploy runs |

## Running the same checks locally

The backend suite needs a seeded PostgreSQL and a Redis instance:

```bash
export PGHOST=127.0.0.1 PGPORT=5432 PGUSER=dinehub PGPASSWORD=dinehub PGDATABASE=dinehub
export REDIS_URL=redis://127.0.0.1:6379/0
psql -X -v ON_ERROR_STOP=1 -U dinehub -d dinehub -f db/schema.sql
psql -X -v ON_ERROR_STOP=1 -U dinehub -d dinehub -f db/seed.sql
pip install -r backend/requirements.txt -r tests/requirements.txt
pytest tests -q
```

The frontend checks run from their own directories:

```bash
cd mobile && npm ci && npm run typecheck
cd web && npm ci && npm run typecheck && npm run build
```

## Branch protection

On `main`, require the CI workflow to pass and require a pull request before merging. Turn these on in Settings, Branches.
