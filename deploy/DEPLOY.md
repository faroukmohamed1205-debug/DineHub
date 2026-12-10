# Deploy DineHub on one Ubuntu VPS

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

Check out the release on the VPS and run everything below from the repository root. For a new installation, create the root `.env` with private permissions.

```bash
(umask 077; set -C; cat .env.example > .env) && nano .env
```

Set `DINEHUB_DOMAIN` to the DNS hostname without scheme, port or path. Generate independent passwords in a secret manager. Set `POSTGRES_PASSWORD` for the PostgreSQL administrator and `POSTGRES_API_PASSWORD` for `dinehub_api`. Production Compose passes only the latter to the API. Keep a third password for `dinehub_migration` in the operator's secret store and enter it only when applying migrations. Keep the existing administrator password on upgrades.

For Android sign-in and staff sessions, set `IDENTITY_ISSUER`, `IDENTITY_AUDIENCE` and `IDENTITY_JWKS_URL` to the matching RS256 identity provider values. Register the native callback `dinehub://auth` with authorization code and PKCE. The provider must deliver the token claims described in [the backend README](../backend/README.md). Use approved test identities for a demo. For staff access, add an enabled staff membership for the provider's exact staff subject and branch.

Leave `WALLET_WEBHOOK_SECRET`, `WALLET_ADAPTER_URL` and `WALLET_ADAPTER_TOKEN` empty until the wallet adapter is provisioned. `API_PORT` is only for development Compose. Keep secrets in the VPS environment file or provider secret store.

## 4. First run, database migration and seeding

Use the same Compose project name for every command. PostgreSQL and Redis listen inside the Compose network. Caddy exposes the web UI at `/`, the API at `/v1/` and readiness at `/health`. Staff WebSockets use `/live` on the same hostname.

Use a dedicated DineHub database with an application-only `public` schema. The setup revokes implicit database and schema privileges from `PUBLIC` on this database. Grant `CONNECT` and the specific privileges needed by any separately managed operator or backup role.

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
dc up -d --build --wait
```

Use the password prompts when first provisioning the logins or intentionally rotating their passwords. Both SQL scripts can be rerun without resetting passwords or reapplying the baseline. The access script transfers ownership of existing application objects to `dinehub_migrator` while preserving rows, RLS policies, and the administrator's extension ownership. Verify readiness, tenant lookup, and a known booking and order after the switch.

The API startup SQL is read-only. Before `SET LOCAL ROLE dinehub_app`, readiness checks the connection and the tenant directory reads only the active tenant ID, slug and name through its view. Request and worker data queries continue to run in tenant-scoped transactions. The API login has no migration-role membership.

### Rollback

Keep the database changes and API login in place. To roll back the API image to the immediately preceding release, stop the API, temporarily restore the column-level lookup needed by that image, and deploy the previous image using the **current** production Compose credentials.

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
tokens=$(dc exec -T postgres psql -U dinehub -d dinehub -v ON_ERROR_STOP=1 -At < deploy/smoke-sessions.sql) &&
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
