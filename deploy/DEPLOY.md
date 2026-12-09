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

Check out the Stage 6 release on the VPS and run everything below from the repository root. Create the root `.env` with private permissions.

```bash
(umask 077; cp .env.example .env)
openssl rand -hex 32
nano .env
```

Set `DINEHUB_DOMAIN` to the DNS hostname without scheme, port or path. Set `POSTGRES_PASSWORD` to the generated random value. Keep this password for the lifetime of the database unless you also rotate the PostgreSQL role password.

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
