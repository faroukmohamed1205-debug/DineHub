"""The single boundary for tenant-owned data.

Every tenant-owned read and write goes through :class:`TenantRepository`. It
opens a transaction as the unprivileged ``dinehub_app`` role and publishes the
resolved tenant on the connection, so the row level policies in ``db/schema.sql``
restrict every statement to that tenant. The helpers below key rows by the
composite ``(tenant_id, id)`` pair instead of letting each endpoint filter by
``id`` alone.

The same transaction also publishes the two booking windows the trigger in
``db/schema.sql`` reads: a reservation that enters ``awaiting_transfer`` is
stamped ``app.transfer_window_minutes`` minutes ahead, and no request body can
change that number.
"""
import os
import re
from contextlib import asynccontextmanager

APP_ROLE = "dinehub_app"
MIGRATION_ROLE = "dinehub_migrator"
DEVELOPMENT_PII_KEY = "dinehub-development-pii-key"

# How long a guest who chose a transfer deposit has to claim it. The search-step
# hold (15 minutes) is unchanged and lives in the trigger; this window is longer
# because the guest has to leave the app, send money from their bank and come back.
DEFAULT_TRANSFER_WINDOW_MINUTES = 30

# Fixed internal table names; anything else is a programming error, never input.
TENANT_TABLES = frozenset({
    "restaurants", "branches", "tables", "menu_items", "staff", "sessions",
    "refresh_tokens", "customers", "reservations", "orders", "order_items",
    "payments", "deposit_methods", "deposit_transfers", "wallet_events",
    "wallet_actions", "reservation_staff_actions", "shifts", "tenant_theme",
    "audit_events",
})
IDENTIFIER = re.compile(r"^[a-z_][a-z0-9_]*$")


def _minutes(name, default):
    try:
        value = int(os.environ.get(name, default))
    except (TypeError, ValueError):
        value = default
    return min(max(value, 1), 1440)


def transfer_window_minutes():
    """The length of the transfer window, in minutes (1..1440)."""
    return _minutes("TRANSFER_WINDOW_MINUTES", DEFAULT_TRANSFER_WINDOW_MINUTES)


def pii_key():
    key = os.environ.get("PII_KEY")
    if key:
        return key
    if os.getenv("DINEHUB_ENV", "").strip().lower() == "production":
        raise RuntimeError("PII_KEY must be set in production.")
    return DEVELOPMENT_PII_KEY


def table_name(name):
    if name not in TENANT_TABLES:
        raise ValueError(f"not a tenant-owned table: {name}")
    return name


def column_name(name):
    if not IDENTIFIER.fullmatch(name) or name == "tenant_id":
        raise ValueError(f"not a settable column: {name}")
    return name


class TenantRepository:
    """Tenant-scoped access to the database."""

    def __init__(self, pool, tenant, principal=None):
        self.pool = pool
        self.tenant = tenant
        self.principal = principal

    @asynccontextmanager
    async def scoped(self, *, platform=False):
        """A transaction that runs as the application role for this tenant."""
        async with self.pool.acquire() as db:
            async with db.transaction():
                await db.execute(f"SET LOCAL ROLE {APP_ROLE}")
                await db.execute("SELECT set_config('app.tenant_id', $1, true)", str(self.tenant.id))
                await db.execute("SELECT set_config('app.pii_key', $1, true)", pii_key())
                await db.execute(
                    "SELECT set_config('app.transfer_window_minutes', $1, true)",
                    str(transfer_window_minutes()),
                )
                if platform:
                    await db.execute("SELECT set_config('app.platform', 'on', true)")
                yield db

    # -- composite-key helpers -------------------------------------------------
    async def one(self, db, table, row_id, *, columns="*", lock=False):
        clause = " FOR UPDATE" if lock else ""
        return await db.fetchrow(
            f"SELECT {columns} FROM {table_name(table)} WHERE tenant_id = $1 AND id = $2{clause}",
            self.tenant.id, row_id,
        )

    async def exists(self, db, table, row_id):
        return await db.fetchval(
            f"SELECT EXISTS(SELECT 1 FROM {table_name(table)} WHERE tenant_id = $1 AND id = $2)",
            self.tenant.id, row_id,
        )

    async def insert(self, db, table, *, returning="id", **values):
        names = [column_name(name) for name in values]
        placeholders = ", ".join(f"${index}" for index in range(2, len(names) + 2))
        columns = ", ".join(["tenant_id", *names])
        statement = f"INSERT INTO {table_name(table)} ({columns}) VALUES ($1, {placeholders})"
        if returning:
            statement += f" RETURNING {column_name(returning)}"
        args = [self.tenant.id, *values.values()]
        return await (db.fetchval if returning else db.execute)(statement, *args)

    async def update(self, db, table, row_id, **values):
        names = [column_name(name) for name in values]
        assignments = ", ".join(f"{name} = ${index + 3}" for index, name in enumerate(names))
        args = [self.tenant.id, row_id, *values.values()]
        return await db.execute(
            f"UPDATE {table_name(table)} SET {assignments} WHERE tenant_id = $1 AND id = $2", *args,
        )

    async def delete(self, db, table, row_id):
        return await db.execute(
            f"DELETE FROM {table_name(table)} WHERE tenant_id = $1 AND id = $2", self.tenant.id, row_id,
        )
