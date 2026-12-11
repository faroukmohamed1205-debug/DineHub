from backend import customers
from backend.repository import pii_key


async def guest_customer(pool, phone, tenant=None):
    if phone is None:
        return None
    async with pool.acquire() as db, db.transaction():
        await db.execute("SELECT set_config('app.pii_key', $1, true)", pii_key())
        if tenant is not None:
            await db.execute("SELECT set_config('app.tenant_id', $1, true)", str(tenant))
        return await customers.ensure(db, phone)
