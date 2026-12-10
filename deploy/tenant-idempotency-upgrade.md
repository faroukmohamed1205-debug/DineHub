# Upgrade tenant-scoped idempotency

Fresh installs already have the composite keys in the baseline schema. For an
existing database, take a backup, stop the API and worker, and apply the SQL
migration before restarting with the new application. Apply database role and
ownership provisioning first if this deployment has yet to switch to the
dedicated migration login.

From the repository root, use the same Compose project and the existing
`dinehub_migration` password. The SQL assumes `dinehub_migrator` within its
transaction and takes exclusive locks on the two idempotency tables.

```bash
dc() { sudo docker compose -p dinehub-prod -f docker-compose.prod.yml "$@"; }
dc stop api
dc cp db/migrations/tenant-scoped-idempotency.sql postgres:/tmp/dinehub-tenant-idempotency.sql
dc exec postgres psql -X -h 127.0.0.1 -U dinehub_migration -W -d dinehub \
  -v ON_ERROR_STOP=1 -f /tmp/dinehub-tenant-idempotency.sql
# Apply any other migrations required by the release before restarting.
dc up -d --build --wait
```

The migration keeps existing keys, event IDs and their fingerprints. A failed
transaction rolls back and can be retried. Successful reruns retain the
composite primary keys. The old global constraints cannot be restored once two
tenants share a key without reconciling the duplicate identifiers.

The guest-deposit upgrade in PR #44 uses its own
`backend.migrate_guest_deposit` entry point and
`backend/guest_deposit_upgrade.sql`. Its table changes are separate from this
migration. Apply the migrations serially in the same maintenance window if
both are included in a release.

For staff actions, matching retries return the current reservation response,
and changed content returns `409 IDEMPOTENCY_CONFLICT`. Signed wallet events
and reconciliation share the tenant's event ledger. Matching webhook retries
return `204`; differing content for a recorded event returns
`409 PAYMENT_MISMATCH`.
