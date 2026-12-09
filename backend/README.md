# DineHub Stage 2 backend

Run from the repository root with Docker Compose.

```sh
cp .env.example .env
# Set POSTGRES_PASSWORD in .env to a generated local password.
docker compose up --build -d
docker compose ps
curl -fsS http://127.0.0.1:3000/v1/restaurants
```

Compose uses PostgreSQL 16 and Redis 7. The database image loads the stage 1 schema and catalog fixtures on a fresh volume. The API applies the additive SQL in `backend/runtime.sql` on startup. The Compose database is intended for development. Deployments should provision schema and runtime access independently.

The API implements the frozen contract in `docs/api-contract.md`. Redis serializes competing table requests and stores each pending table-and-slot lock for ten minutes. PostgreSQL's exclusion constraint rejects overlapping active bookings even if the Redis lock expires. The contract's pending reservation deadline remains fifteen minutes. The background job marks overdue rows expired and voids their pending payments. Confirmation removes the Redis key and persists the booked state in PostgreSQL. The WebSocket channel sends `changed` events for the contract's topics. After an event, clients refetch availability or their protected reservation data.

## External identity and payments

For session creation, configure `IDENTITY_ISSUER`, `IDENTITY_AUDIENCE`, and `IDENTITY_JWKS_URL` for the configured RS256 identity provider. Proofs provide `sub`, `iss`, `aud`, `exp`, and `kind` (`customer` or `staff`). Customer proofs also provide the verified E.164 `phone_number` and `phone_number_verified: true`. Provision enabled staff membership in the database using the issuer's subject and the authorized branch.

Set `WALLET_WEBHOOK_SECRET` to the secret shared with the trusted wallet adapter. The adapter sends the signature and callback defined in the frozen contract. For outbound payment processing, configure `WALLET_ADAPTER_URL` and its bearer token if required. The worker sends these idempotent requests:

- `POST /payments/{paymentId}/create` initiates a charge and can return `{"checkoutUrl":"https://…"}`.
- `POST /payments/{paymentId}/void` cancels an unresolved attempt.
- `POST /payments/{paymentId}/refund` requests a cumulative refund target.
- `POST /payments/{paymentId}/reconcile` requests the provider's authoritative state.

All requests include `paymentId`, `providerReference`, and `amountPiastres` as JSON. The adapter uses the payment UUID as the immutable merchant reference and maps it to the provider's own transaction ID. It can return `{"event": {...}}` using the callback representation to report authoritative state, or deliver the corresponding signed callback asynchronously. Refund and reconciliation requests remain queued until their result is observed or an authoritative event is returned. Use HTTPS for external identity and wallet endpoints.

## Integration tests

Use a disposable, seeded PostgreSQL 16 database and a Redis 7 instance reachable from the test runner. The tests create customer sessions and staff membership in that database. The default Compose configuration keeps PostgreSQL and Redis on its internal network. Use an isolated test harness or a local Compose override to expose them on loopback during testing.

```sh
python3.12 -m venv .venv
. .venv/bin/activate
pip install -r backend/requirements.txt -r tests/requirements.txt
# Set PGHOST, PGPORT, PGUSER, PGPASSWORD, PGDATABASE and REDIS_URL for the disposable instances.
python -m pytest -o asyncio_default_fixture_loop_scope=function -q
```
