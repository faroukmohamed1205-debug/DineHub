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

Check out the release on the VPS and run the commands below from the repository root. For a new installation, create a private root `.env` and generate three independent random values directly into it. This command refuses to overwrite an existing file.

```bash
(
  umask 077
  set -C
  {
    sed -E '/^(POSTGRES_PASSWORD|JWT_SECRET|PII_KEY)=/d' .env.example
    for setting in POSTGRES_PASSWORD JWT_SECRET PII_KEY; do
      value=$(openssl rand -hex 32) || exit 1
      printf '%s=%s\n' "$setting" "$value"
    done
  } > .env
) && nano .env
```

Set `DINEHUB_DOMAIN` to the DNS hostname without scheme, port or path. Keep `POSTGRES_PASSWORD` for the lifetime of the database unless you also rotate the PostgreSQL role password. Production Compose explicitly sets `DINEHUB_ENV=production` on the API and requires `JWT_SECRET` and `PII_KEY`. The API rejects blank values and the known development defaults before connecting to PostgreSQL or Redis.

On an existing installation, keep the current effective production keys and set them explicitly in the deployment configuration. If the installation used the development PII key, plan a migration before upgrading. Back up the database, retain the old key securely, and plan how to decrypt existing customer data with the old key and re-encrypt it with the new one. Without that migration, existing ciphertext will be unreadable after the switch. If you must change `JWT_SECRET`, previously issued access tokens signed with the old key will fail verification and clients must obtain fresh access tokens.

For Android sign-in and staff sessions, set `IDENTITY_ISSUER`, `IDENTITY_AUDIENCE` and `IDENTITY_JWKS_URL` to the matching RS256 identity provider values. Register the native callback `dinehub://auth` with authorization code and PKCE. The provider must deliver the token claims described in [the backend README](../backend/README.md). Use approved test identities for a demo. For staff access, add an enabled staff membership for the provider's exact staff subject and branch.

Leave `WALLET_WEBHOOK_SECRET`, `WALLET_ADAPTER_URL` and `WALLET_ADAPTER_TOKEN` empty until the wallet adapter is provisioned. `API_PORT` is only for development Compose. Keep secrets in the VPS environment file or provider secret store.

## 4. First run, database migration and seeding

Use the same Compose project name for every command. PostgreSQL and Redis listen inside the Compose network. Caddy exposes the web UI at `/`, the API at `/v1/` and readiness at `/health`. Staff WebSockets use `/live` on the same hostname.

```bash
dc() { sudo docker compose -p dinehub-prod -f docker-compose.prod.yml "$@"; }
dc config --quiet
dc up -d --wait postgres redis
# Apply the baseline once, on a new empty production database.
dc exec -T postgres psql -U dinehub -d dinehub -v ON_ERROR_STOP=1 < db/schema.sql
# Demo deployment only. This adds the Nile Table catalog and can be rerun.
dc exec -T postgres psql -U dinehub -d dinehub -v ON_ERROR_STOP=1 < db/seed.sql
dc up -d --build --wait
```

The API applies `backend/runtime.sql` transactionally under an advisory lock at startup, before becoming ready. For upgrades, back up the database first, check out the new release, and rerun `dc up -d --build --wait`. The baseline schema is for an empty database. Keep the named volumes across upgrades.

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
