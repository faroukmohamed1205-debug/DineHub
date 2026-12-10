# Security policy

## Reporting a vulnerability

Do not open a public issue. Send the report privately to the repository owner
(`@faroukmohamed1205-debug`) with:

- what the issue is and where it is (file, route or dependency);
- the smallest steps that reproduce it;
- what an attacker gains, and whether any real data was exposed.

You will get an acknowledgement, and a fix or a written explanation, before any
public disclosure.

## What this repository already does

- **Tenancy.** Every request is resolved to one tenant by the middleware, and
the `TenantRepository` boundary publishes `app.tenant_id` on the connection; the
row level policies in `db/schema.sql` are enabled and forced, and the
application runs as the unprivileged `dinehub_app` role with no bypass. A
tenant id in a body is never trusted.
- **Passwords and tokens.** argon2id password hashes. 15 minute HS256 access
tokens plus opaque refresh tokens stored only as SHA-256 digests, rotated on
every use; replaying a rotated token revokes the whole family.
- **Authorization.** One Casbin policy file, enforced in one middleware, with
per-role discount ceilings and refunds gated on an open shift. Every denial, and
every cross-tenant attempt, is appended to `audit_events`, which is append-only
and readable only by `platform_admin`.
- **PII.** Customer phone, name and email are encrypted per field with `PII_KEY`.
- **Receipts.** Transfer receipts are stored as bytes with a content type and
served through an authorized route, never from a public bucket.

## Deploying safely

1. Set `JWT_SECRET` and `PII_KEY` to long random values. The API refuses to boot
in production without them. Never commit either.
2. Set `DINEHUB_ENV=production`. This also makes `DEV_AUTH=1` a startup error.
3. Keep the migration role and the application role separate; the app role must
stay `NOSUPERUSER NOBYPASSRLS`.
4. Treat `WALLET_WEBHOOK_SECRET` as a credential: it signs the wallet callback.
5. Back up the database (`scripts/backup-db.sh`) and keep the key material with
the backups, or the encrypted columns are unrecoverable.

## Dependencies

Dependabot and CodeQL run on every push to `main` and every pull request. Review
the security findings before merging a dependency bump, and prefer the smaller
incremental jump over a major one.
