# Branch service hours and table occupation

New installations already have the columns and indexes. For an existing
database, back it up and stop the API and worker. Apply the following migration
after database role/ownership provisioning and before starting the new API.

```bash
dc() { sudo docker compose -p dinehub-prod -f docker-compose.prod.yml "$@"; }
dc stop api
dc cp db/migrations/branch-service-occupancy.sql postgres:/tmp/branch-service-occupancy.sql
dc exec postgres psql -X -h 127.0.0.1 -U dinehub_migration -W -d dinehub \
  -v ON_ERROR_STOP=1 -f /tmp/branch-service-occupancy.sql
# Run the remaining migrations for the release before restarting the API.
dc up -d --build --wait
```

The transaction retains the original reservation windows, all orders and
payments, and all occupied tables. Existing branch schedules initially stay
unrestricted. If old data contains more than one seated party on the same
table, the migration aborts. Reconcile the actual occupants with staff and
settle or move the appropriate bookings before retrying. Do not discard orders
or payments to clear the conflict. Take a representative backup before upgrading
and account for new writes if a rollback requires restoring it.

In Reception, managers can enable a weekly schedule for their branch. Each
window starts on the selected local weekday. A blank day is closed and can
still receive the tail of the previous day's overnight service. A closing time
earlier than or equal to opening is on the following day. A search or new
booking must fit within one service window, including a sitting ending exactly
at closing. Future reservations already on the books retain their windows.
Use `nowOnly=true` for immediate availability. Ordinary future searches use
scheduled availability.

The reservation's `slot` records the promised window. An approved extension
adds a later `extendedUntil` in the schedule without changing the original
slot. A confirmed booking overlapping the extension remains in place and the
extension fails with `409 EXTENSION_CONFLICT`. A seated party occupies the table
until moved, released, or settled and completed. The database enforces one
physical occupant per table. Release leaves the reservation open and its
orders, payments, and balance attached. Staff can collect the remaining balance
and use the existing settlement checks to complete the account.

This migration has a distinct name from #44's `backend.migrate_guest_deposit`
and #45's `db/migrations/tenant-scoped-idempotency.sql`. Apply the migrations
serially. Extension and release use the existing staff-action fingerprint and
replay mechanism, including the tenant-scoped key when #45 is applied.
