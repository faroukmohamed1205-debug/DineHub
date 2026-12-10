# The manager dashboard

One screen for the person who follows the whole branch rather than a single
station: the chosen day's reservations with their deposit claims, the claims
still waiting on a decision, the live kitchen orders, and what every table is
doing right now.

It is a separate screen from reception (`web/app/reception.tsx`), which stays
the place where the floor acts. The dashboard only reads.

## The route

`GET /v1/dashboard` — the branch as it stands today, in the branch's own time
zone.

`GET /v1/dashboard/{YYYY-MM-DD}` — the same snapshot for one calendar day.

The day is a path segment rather than a query parameter so the route needs no
entry in the shared query allowlist: the snapshot of a day *is* the resource.

```json
{
  "date": "2026-12-10",
  "generatedAt": "2026-12-10T09:15:00Z",
  "branch": { "id": "…", "name": "Zamalek", "timeZone": "Africa/Cairo" },
  "reservations": [ /* the day's bookings, each with its one deposit claim */ ],
  "deposits": [ /* the review queue, plus the day's decided claims */ ],
  "orders": [ /* live orders, as the kitchen screen defines them */ ],
  "occupancy": [ /* every table with what it is doing now */ ]
}
```

## Who may read it

`owner` and `manager` only, granted by two rows in `backend/policies/policy.csv`
whose ABAC condition is `r.obj.tenantId == r.sub.tenantId`. The endpoint repeats
the role check after the policy file, so a later policy edit cannot quietly widen
the view.

Tenancy is not decided here: the repository's transaction publishes
`app.tenant_id`, the row level policies confine every statement to it, and the
branch comes from the caller's own session. A manager of one restaurant asking
for another restaurant's dashboard gets the same refusal as an unknown path.

## The readings chosen where the brief was open

- **"Occupancy"** is live: a table is `occupied` when a party is seated at it
  now, `held` when a live booking's slot has already begun but nobody has seated
  it, and `free` otherwise. It is not a projection for the selected day.
- **"Zone"** is the table's `mood` (quiet, family, friends, window, study). The
  schema carries no zone column, and the mood is the only grouping the data has.
- **"Deposits awaiting review"** is the whole queue, not just the selected day's:
  a claim left overnight is exactly what a manager must not lose. Decided claims
  are reported for the day they were decided.
- **"Live orders"** uses the kitchen screen's own definition — released to the
  pass and not yet served or cancelled — so the two screens never disagree.
- **"Today"** is today in the branch's time zone, computed by PostgreSQL from the
  branch's own zone, not the server's.
- **Read-only.** The dashboard shows the review queue and its receipts but does
  not decide: confirming or rejecting a claim stays reception's job.
- A manager's login now lands on the dashboard; the header nav still reaches
  reception and the kitchen, and reception staff still land on reception.
