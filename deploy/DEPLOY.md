# Deploy DineHub on one Ubuntu VPS

For releases that include tenant-scoped staff and wallet keys, follow the
[tenant idempotency upgrade](tenant-idempotency-upgrade.md) before restarting an
existing deployment.

## 1. Install Docker

Use a supported Ubuntu VPS. Run these commands as an administrator to install Docker Engine and the Compose plugin from Docker's apt repository.

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl git
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
. /etc/os-release
printf 'deb [arch=%s signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu %s stable\n' \
  "$(dpkg --print-architecture)" "${UBUNTU_CODENAME:-$VERSION_CODENAME}" |
  sudo tee /etc/apt/sources.list.d/docker.list >/dev/null
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker
sudo docker compose version
```

## 2. Point DNS to the VPS

Create an A record for one fully qualified hostname such as `dinehub.example.com` pointing to the VPS public IPv4 address. Publish an AAAA record only if IPv6 reaches the same VPS. Allow inbound TCP 80 and 443 in the VPS firewall and provider firewall, and retain SSH access. Use DNS-only mode if the DNS provider offers a proxy. Caddy obtains and renews the public certificate and redirects HTTP to HTTPS.

## 3. Configure the release

Check out the release on the VPS and run the commands below from the repository root. For a new installation, create a private root `.env` and generate four independent random values directly into it. This command refuses to overwrite an existing file.

```bash
(
  umask 077
  set -C
  {
    sed -E '/^(POSTGRES_PASSWORD|POSTGRES_API_PASSWORD|JWT_SECRET|PII_KEY)=/d' .env.example
    for setting in POSTGRES_PASSWORD POSTGRES_API_PASSWORD JWT_SECRET PII_KEY; do
      value=$(openssl rand -hex 32) || exit 1
      printf '%s=%s\n' "$setting" "$value"
    done
  } > .env
) && nano .env
```

Set `DINEHUB_DOMAIN` to the DNS hostname without scheme, port or path. `POSTGRES_PASSWORD` is the PostgreSQL administrator password, and the role and access scripts run with it from inside the database container only. Keep it for the lifetime of the database unless you also rotate the PostgreSQL role password. `POSTGRES_API_PASSWORD` is the `dinehub_api` runtime login, and production Compose passes only that one to the API container. Keep a third password for `dinehub_migration` in the operator's secret store and enter it only when applying migrations, and keep the existing administrator password on upgrades.

Production Compose explicitly sets `DINEHUB_ENV=production` on the API and requires `JWT_SECRET` and `PII_KEY`. The API rejects blank values and the known development defaults before connecting to PostgreSQL or Redis.

On an existing installation, keep the current effective production keys and set them explicitly in the deployment configuration. If the installation used the development PII key, plan a migration before upgrading. Back up the database, retain the old key securely, and plan how to decrypt existing customer data with the old key and re-encrypt it with the new one. Without that migration, existing ciphertext will be unreadable after the switch. If you must change `JWT_SECRET`, previously issued access tokens signed with the old key will fail verification and clients must obtain fresh access tokens.

For Android sign-in and staff sessions, set `IDENTITY_ISSUER`, `IDENTITY_AUDIENCE` and `IDENTITY_JWKS_URL` to the matching RS256 identity provider values. Register the native callback `dinehub://auth` with authorization code and PKCE. The provider must deliver the token claims described in [the backend README](../backend/README.md). Use approved test identities for a demo. For staff access, add an enabled staff membership for the provider's exact staff subject and branch.

Leave `WALLET_WEBHOOK_SECRET`, `WALLET_ADAPTER_URL` and `WALLET_ADAPTER_TOKEN` empty until the wallet adapter is provisioned. `API_PORT` is only for development Compose. Keep secrets in the VPS environment file or provider secret store.

## 4. First run, database migration and seeding

Use the same Compose project name for every command. PostgreSQL and Redis listen inside the Compose network. Caddy exposes the web UI at `/`, the API at `/v1/` and readiness at `/health`. Staff WebSockets use `/live` on the same hostname.

Use a dedicated DineHub database with an application-only `public` schema. The setup revokes implicit database and schema privileges from `PUBLIC` on this database. Grant `CONNECT` and the specific privileges needed by any separately managed operator or backup role.

For existing databases, apply the [branch service and occupation migration](branch-service-occupancy.md)
before starting a release that uses it.

### New empty database

```bash
dc() { sudo docker compose -p dinehub-prod -f docker-compose.prod.yml "$@"; }
dc config --quiet
dc up -d --wait postgres redis
dc exec -T postgres psql -X -U dinehub -d dinehub -v ON_ERROR_STOP=1 < db/postgres-roles.sql
dc exec postgres psql -X -U dinehub -d dinehub -c '\password dinehub_api'
dc exec postgres psql -X -U dinehub -d dinehub -c '\password dinehub_migration'

dc cp db/schema.sql postgres:/tmp/dinehub-schema.sql
dc exec -e 'PGOPTIONS=-c role=dinehub_migrator' postgres \
  psql -X -h 127.0.0.1 -U dinehub_migration -W -d dinehub -v ON_ERROR_STOP=1 -f /tmp/dinehub-schema.sql
dc exec -T postgres psql -X -U dinehub -d dinehub -v ON_ERROR_STOP=1 < db/postgres-access.sql
# Demo deployment only, using the administrator to seed multiple tenants.
dc exec -T postgres psql -X -U dinehub -d dinehub -v ON_ERROR_STOP=1 < db/seed.sql
dc up -d --build --wait
```

Use the value of `POSTGRES_API_PASSWORD` for the first password prompt and the separate operator password for the second. The baseline is applied once. Resume a partially completed install by rerunning the role and access scripts and applying the baseline only if it has yet to be applied. Apply later schema migrations with the same `dinehub_migration` login and explicit migration role. Cross-tenant data maintenance must account for forced RLS, for example by processing one server-selected tenant per transaction.

### Upgrade a database with data

Before the cutover, rehearse on a restored test copy. Take a backup, record the current image version, and preserve the named volumes. Stop the API during the ownership change and credential switch. With the updated release checked out and `POSTGRES_API_PASSWORD` configured, run:

```bash
dc stop api
dc exec -T postgres psql -X -U dinehub -d dinehub -v ON_ERROR_STOP=1 < db/postgres-roles.sql
dc exec postgres psql -X -U dinehub -d dinehub -c '\password dinehub_api'
dc exec postgres psql -X -U dinehub -d dinehub -c '\password dinehub_migration'
dc exec -T postgres psql -X -U dinehub -d dinehub -v ON_ERROR_STOP=1 < db/postgres-access.sql
# Apply the guest session and receipt upgrade below if required, then restart.
```

Use the password prompts when first provisioning the logins or intentionally rotating their passwords. Both SQL scripts can be rerun without resetting passwords or reapplying the baseline. The access script transfers ownership of existing application objects to `dinehub_migrator` while preserving rows, RLS policies, and the administrator's extension ownership. Verify readiness, tenant lookup, and a known booking and order after the switch.

After all required migrations succeed, restart with `dc up -d --build --wait`. The API startup SQL is read-only. Before `SET LOCAL ROLE dinehub_app`, readiness checks the connection and the tenant directory reads only the active tenant ID, slug and name through its view. Request and worker data queries continue to run in tenant-scoped transactions. The API login has no migration-role membership.

### Upgrade guest sessions and deposit receipts

For databases still using `sessions.customer_phone`, stop every API and worker
process and take a protected backup before upgrading. Apply the role/ownership
setup above first if the database still uses administrator-owned tables.
Supply the existing `PII_KEY` and PostgreSQL credentials for
`dinehub_migration` to an operator process. Use an existing backend Python
environment or run this command from the built backend image as a separate
operator job on the database network:

```bash
dc build api
# This private operator env file sets PGHOST=postgres, PGDATABASE=dinehub,
# PGUSER=dinehub_migration, PGPASSWORD, PII_KEY and DINEHUB_ENV=production.
sudo docker run --rm --network dinehub-prod_default \
  --env-file /private/operator/dinehub-migration.env dinehub-prod-api \
  python -m backend.migrate_guest_deposit
```

Supply the credentials through the operator's secret store or environment and
keep shell tracing off. Configure PostgreSQL and any monitoring extensions to
omit bind parameters and request bodies from logs, especially
`log_parameter_max_length=0` and `log_parameter_max_length_on_error=0`.
The runner binds the key inside a transaction, assumes `dinehub_migrator`,
and verifies each tenant's session linkage and each receipt against its old
value before dropping the plaintext columns. A failure rolls back the entire
transaction. Correct the cause and rerun with the existing key. A successful
rerun is safe. PostgreSQL takes exclusive locks during this upgrade, so plan
the maintenance window with a representative test copy.

Restart with the new API only after verification succeeds. Existing opaque
guest and staff sessions retain their token hashes and expiry. Fresh installs
already have the new schema. For an API rollback across this migration, restore
the pre-upgrade backup in a separate database and account for writes after the
backup. An older API image expects the dropped columns. Keep the pre-upgrade
backup isolated under its existing retention policy.

`RECEIPT_RETENTION_DAYS` is empty by default, which disables deletion. For a
reviewed claim, a configured duration starts at `reviewed_at`. For a closed
claim that expired without review, it starts at closure. For older expired
claims with no closure timestamp, it starts when the migration runs.
Claims awaiting review keep their evidence. Expiry removes the stored
image and URL, while preserving the encrypted bank reference, payment amount,
review decision, reviewer, and review time. Set a duration explicitly for the
deployment and verify it before starting the worker.

Receipt URLs, inline images, and bank references are encrypted with the
existing `PII_KEY`. An external host controls its own file and deletion.
Keep the key separately from dumps and protect dumps and physical backups
under the backup retention policy. Pre-upgrade backups, PostgreSQL WAL, and
old physical pages can still contain plaintext. A logical dump after the
migration contains the new schema and ciphertext. Provision the database
roles before restoring a new dump so its grants can be reapplied. Use
PostgreSQL 16 client tools for dumps that will be restored to PostgreSQL 16.

### Roll back only the PostgreSQL login change

Use these steps only for the database credential release. For rollback across the guest session and receipt migration, follow its backup restore procedure above. Keep the database changes and API login in place. To roll back the API image to the immediately preceding release, stop the API, temporarily restore the column-level lookup needed by that image, and deploy the previous image using the **current** production Compose credentials.

```bash
dc stop api
dc exec -T postgres psql -X -U dinehub -d dinehub -v ON_ERROR_STOP=1 \
  -c 'GRANT SELECT (id, slug, name, status) ON public.tenants TO dinehub_api'
```

On returning to the new image, rerun `db/postgres-access.sql` before restarting to revoke the temporary column grant. If restoring a backup is necessary, rehearse on a separate database and account for writes made since the backup. Keep the administrator and migration logins outside the API container during rollback.

## 5. Verify HTTPS and run the demo smoke test

```bash
ORIGIN=https://dinehub.example.com  # Replace with the deployed origin.
curl -fsS "$ORIGIN/health"
curl -fsS "$ORIGIN/v1/restaurants"
dc ps
dc logs --tail=100 caddy api web postgres redis
dc logs -f caddy api web
```

On an isolated seeded demo deployment, run the smoke test from the VPS. The SQL provisions two 20-minute sessions for API testing. It emits bearer credentials, so capture them without terminal tracing. The script creates a reservation, verifies the table disappears from availability, records a simulated cash deposit, places an order and cancels the reservation to release the table. Demo audit rows remain in PostgreSQL.

```bash
# Export the isolated demo's PII_KEY privately before running this command.
tokens=$(sudo --preserve-env=PII_KEY docker compose -p dinehub-prod -f docker-compose.prod.yml \
  exec -T -e PII_KEY postgres psql -X -q -U dinehub -d dinehub -v ON_ERROR_STOP=1 -At < deploy/smoke-sessions.sql) &&
  SMOKE_CUSTOMER_TOKEN="${tokens%%$'\n'*}" SMOKE_STAFF_TOKEN="${tokens##*$'\n'}" \
  python3 deploy/smoke.py "$ORIGIN"
unset tokens
```

## 6. Build the Android APK

See the [Android APK build instructions](../mobile/README.md#android-apk-release).

## Verify on localhost

On a Docker host with ports 80 and 443 free, set `DINEHUB_DOMAIN=localhost` in the ignored root `.env`. Use a separate Compose project name such as `dinehub-local`, then follow the first-run database and demo seed steps. Caddy uses its local CA for this hostname. With the same `dc` function, trust that CA for the smoke test process:

```bash
ORIGIN=https://localhost
CA_FILE=$(mktemp)
dc exec -T caddy cat /data/caddy/pki/authorities/local/root.crt > "$CA_FILE"
curl --cacert "$CA_FILE" -fsS "$ORIGIN/health"
export SSL_CERT_FILE="$CA_FILE"
# Run the demo smoke test block in step 5 with this ORIGIN.
unset SSL_CERT_FILE
rm -f "$CA_FILE"
```
