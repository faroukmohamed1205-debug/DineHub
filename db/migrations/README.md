# Migrations

Every `.sql` file in this directory is a migration. `backend/migrations.py`
applies them in order and records each one in the `schema_migrations` table
with a checksum of the file.

## Naming

- A numbered file, `0007_add_waitlist.sql`, is appended after every migration
  written before it. Use the next free number.
- A file with no number sorts before every numbered file, alphabetically. That
  is how the migrations written before this tool keep their place, so do not add
  new unnumbered files.

## Running

```bash
# Connect with the migration credentials, not the API ones.
export DATABASE_URL=...

python -m backend.migrations status      # applied, pending, drifted
python -m backend.migrations up          # apply everything pending
```

`up` refuses to run when a migration that was already applied has changed, or
when the ledger names a migration that is not in the repository. Fix the tree
rather than editing the ledger by hand.

## A database that has no ledger yet

A database built from `db/schema.sql`, or one that had these files applied by
hand with `psql`, already has the schema but has no ledger. Record what it has
without executing anything:

```bash
python -m backend.migrations baseline --through 0006_branch_service_occupancy
```

Without `--through`, every migration in the repository is recorded. Only do that
when you know the database really is at the end of the directory.

## Privileges

Run this as the migration login, which holds `dinehub_migrator`. The API login
has no rights to change the schema, and this tool does not widen that. Pass
`--role dinehub_migrator` when you connect as a role that is a member of it and
need the migrations to run as it, the way `backend/migrate_guest_deposit.py`
does.
