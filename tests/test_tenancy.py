import secrets
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import httpx
import pytest
import pytest_asyncio

from backend.core import token_hash
from backend.main import app
from backend.repository import pii_key
from backend.security import decode_access, hash_password

pytestmark = pytest.mark.asyncio

NILE = "10000000-0000-4000-8000-000000000001"
CEDAR = "10000000-0000-4000-8000-000000000002"
JEWEL = "10000000-0000-4000-8000-000000000003"
NILE_BRANCH = "20000000-0000-4000-8000-000000000001"
CEDAR_BRANCH = "21000000-0000-4000-8000-000000000002"
JEWEL_BRANCH = "22000000-0000-4000-8000-000000000003"
NILE_TABLE = "30000000-0000-4000-8000-000000000002"
CEDAR_TABLE = "31000000-0000-4000-8000-000000000001"

# Every table the schema says is tenant-owned. Each must carry tenant_id NOT NULL, a
# foreign key to tenants, an index led by tenant_id and a forced row level policy.
TENANT_TABLES = [
    "restaurants", "branches", "directory_profiles", "tables", "menu_items", "menu_categories", "staff",
    "sessions", "refresh_tokens", "customers", "reservations", "orders",
    "order_items", "payments", "deposit_methods", "deposit_transfers",
    "wallet_events", "wallet_actions", "reservation_staff_actions", "shifts",
    "tenant_theme", "audit_events",
]

# Each fixture booking gets a day of its own, so two fixtures can never collide on
# the exclusion constraint when several tests share one disposable database.
FIXTURE_DAY = [40]


def next_fixture_day():
    FIXTURE_DAY[0] += 1
    return FIXTURE_DAY[0]


@pytest_asyncio.fixture
async def client():
    import os

    assert os.getenv("PGDATABASE") or os.getenv("DATABASE_URL"), "Set an isolated seeded test database."
    async with app.router.lifespan_context(app):
        # The bare host name is left free for the resolution tests below, so the
        # calls that need a particular tenant name it with /r/<slug>.
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as http:
            yield http


async def staff_token(tenant_id, branch_id, role):
    """A staff session belonging to one tenant, created the way the API stores it."""
    staff_id = await app.state.db.fetchval(
        """INSERT INTO staff(tenant_id,branch_id,identity_subject,role)
           VALUES($1,$2,$3,$4::staff_role) RETURNING id""",
        UUID(tenant_id), UUID(branch_id) if branch_id else None, f"test:{uuid4()}", role,
    )
    token = secrets.token_urlsafe()
    await app.state.db.execute(
        """INSERT INTO sessions(tenant_id,token_hash,staff_id,expires_at)
           VALUES($1,$2,$3,now()+interval '1 hour')""",
        UUID(tenant_id), token_hash(token), staff_id,
    )
    return token, staff_id


def auth(token, key=None):
    return {"Authorization": f"Bearer {token}", **({"Idempotency-Key": str(key)} if key else {})}


async def all_menu_items(client, slug, branch_id):
    """Every item on one branch's menu, page by page.

    The route pages at 100 rows and Golden Jewel's printed menu is longer than a
    single page, so one capped call would only ever see the first hundred dishes.
    """
    items, cursor = {}, None
    while True:
        params = {"limit": 100, **({"cursor": cursor} if cursor else {})}
        response = await client.get(f"/r/{slug}/v1/branches/{branch_id}/menu", params=params)
        assert response.status_code == 200, response.text
        body = response.json()
        items.update({row["id"]: row for row in body["items"]})
        cursor = body.get("nextCursor")
        if not cursor:
            return items


async def guest_token(client, monkeypatch, slug="nile-table"):
    """A signup-free guest session: one identity token in, one session token out."""
    from types import SimpleNamespace

    import jwt
    from cryptography.hazmat.primitives.asymmetric import rsa

    issuer, audience = "https://issuer.example", "dinehub-test"
    monkeypatch.setenv("IDENTITY_ISSUER", issuer)
    monkeypatch.setenv("IDENTITY_AUDIENCE", audience)
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    monkeypatch.setattr(app.state, "jwks", SimpleNamespace(
        get_signing_key_from_jwt=lambda _proof: SimpleNamespace(key=key.public_key()),
    ))
    phone = "+201" + f"{secrets.randbelow(10**9):09d}"
    proof = jwt.encode({
        "sub": str(uuid4()), "aud": audience, "iss": issuer,
        "exp": datetime.now(UTC) + timedelta(minutes=5), "kind": "customer",
        "phone_number": phone, "phone_number_verified": True,
    }, key, algorithm="RS256")
    created = await client.post(f"/r/{slug}/v1/sessions", json={"identityToken": proof})
    assert created.status_code == 201, created.text
    return created.json()["sessionToken"], phone


async def foreign_rows(tenant_id, table_id):
    """A seated party plus an order, written straight into one tenant."""
    reservation_id, order_id = uuid4(), uuid4()
    days = next_fixture_day()
    await app.state.db.execute(
        """INSERT INTO reservations(id,tenant_id,table_id,party_size,slot,status,
                  idempotency_key,request_hash,deposit_piastres)
           VALUES($1,$2,$3,2,tstzrange(now()+($4::int * interval '1 day') + interval '30 days',
                  now()+($4::int * interval '1 day') + interval '30 days 90 minutes'),
                  'seated',$5,sha256('fixture'::bytea),0)""",
        reservation_id, UUID(tenant_id), UUID(table_id), days, uuid4(),
    )
    await app.state.db.execute(
        """INSERT INTO orders(id,tenant_id,reservation_id,idempotency_key,request_hash,
                  total_piastres,release_at)
           VALUES($1,$2,$3,$4,sha256('fixture'::bytea),9000,now()-interval '1 minute')""",
        order_id, UUID(tenant_id), reservation_id, uuid4(),
    )
    return reservation_id, order_id


async def test_reception_of_one_tenant_cannot_reach_another(client):
    """Deliverable 9(a): tenant A's reception sees 403/404 on every tenant B object."""
    reception, _ = await staff_token(NILE, NILE_BRANCH, "reception")
    own_booking, _ = await foreign_rows(NILE, NILE_TABLE)
    foreign_booking, foreign_order = await foreign_rows(CEDAR, CEDAR_TABLE)

    # The same token and route succeed inside its own tenant, so the failures below
    # are isolation rather than a broken fixture.
    mine = await client.get(f"/r/nile-table/v1/reservations/{own_booking}", headers=auth(reception))
    assert mine.status_code == 200, mine.text
    own_menu = await client.get(f"/r/nile-table/v1/branches/{NILE_BRANCH}/menu", headers=auth(reception))
    assert own_menu.status_code == 200, own_menu.text

    attempts = {
        "reservation": await client.get(
            f"/r/nile-table/v1/reservations/{foreign_booking}", headers=auth(reception)),
        "order": await client.get(
            f"/r/nile-table/v1/orders/{foreign_order}", headers=auth(reception)),
        # The party sits at its own table, but the destination belongs to tenant B:
        # the destination is invisible, so the party cannot be found.
        "table": await client.post(
            f"/r/nile-table/v1/tables/{NILE_TABLE}/move",
            json={"reservationId": str(own_booking), "destinationTableId": CEDAR_TABLE},
            headers=auth(reception, uuid4())),
        "menu": await client.get(
            f"/r/nile-table/v1/branches/{CEDAR_BRANCH}/menu", headers=auth(reception)),
    }
    assert {name: response.status_code for name, response in attempts.items()} == {
        "reservation": 404, "order": 404, "table": 404, "menu": 404,
    }
    for response in attempts.values():
        assert response.json()["error"]["code"] == "NOT_FOUND"

    # Nothing of tenant B leaks through a listing either.
    listed = await client.get("/r/nile-table/v1/reservations", headers=auth(reception))
    assert listed.status_code == 200
    assert str(foreign_booking) not in {row["id"] for row in listed.json()["items"]}


async def test_forged_tenant_id_in_body_sees_no_foreign_data(client, monkeypatch):
    """Deliverable 9(b): a body tenant_id is never trusted and buys no foreign rows."""
    token, _ = await guest_token(client, monkeypatch)
    foreign_table = await app.state.db.fetchval(
        """INSERT INTO tables(tenant_id,branch_id,label,capacity,mood)
           SELECT tenant_id,branch_id,$2,capacity,mood FROM tables WHERE id=$1 RETURNING id""",
        UUID(CEDAR_TABLE), f"Fixture {uuid4().hex[:8]}",
    )
    foreign_booking, _ = await foreign_rows(CEDAR, str(foreign_table))
    slot = datetime.now(UTC) + timedelta(days=20, microseconds=secrets.randbelow(500000))
    # The guest picks a start time only; the sitting length is the house default.
    booking = {
        "tableId": "30000000-0000-4000-8000-000000000001", "partySize": 2,
        "slot": {"startAt": slot.isoformat()},
    }
    for field in ("tenantId", "tenant_id"):
        forged = await client.post(
            "/r/nile-table/v1/reservations", json={**booking, field: CEDAR},
            headers=auth(token, uuid4()),
        )
        assert forged.status_code == 403, forged.text
        assert forged.json()["error"]["code"] == "FORBIDDEN"

    # The same call without the forged field is accepted and lands on tenant A.
    accepted = await client.post(
        "/r/nile-table/v1/reservations", json=booking, headers=auth(token, uuid4()))
    assert accepted.status_code == 201, accepted.text
    assert accepted.json()["id"] != str(foreign_booking)
    tenant_of = await app.state.db.fetchval(
        "SELECT tenant_id FROM reservations WHERE id=$1", UUID(accepted.json()["id"]))
    assert str(tenant_of) == NILE

    # Every forged attempt is in the append-only audit log as a cross-tenant denial.
    denials = await app.state.db.fetchval(
        """SELECT count(*) FROM audit_events
           WHERE result='deny' AND object->>'crossTenant'='true'""")
    assert denials >= 2


async def test_three_storefronts_render_with_their_own_theme_and_menu(client):
    """Deliverable 9(c): every seeded storefront has its own theme and its own menu."""
    nile = await client.get("/r/nile-table/v1/theme")
    cedar = await client.get("/r/cedar-grill/v1/theme")
    jewel = await client.get("/r/golden-jewel/v1/theme")
    assert (nile.status_code, cedar.status_code, jewel.status_code) == (200, 200, 200)
    assert (nile.json()["slug"], cedar.json()["slug"], jewel.json()["slug"]) == (
        "nile-table", "cedar-grill", "golden-jewel")
    assert (nile.json()["name"], cedar.json()["name"], jewel.json()["name"]) == (
        "Nile Table", "Cedar Grill", "Golden Jewel")
    assert nile.json()["default"] is False
    assert cedar.json()["default"] is False and jewel.json()["default"] is False
    for key in ("primary", "secondary", "accent", "bg", "surface", "text"):
        assert nile.json()["theme"][key] != cedar.json()["theme"][key], key
        # Golden Jewel's identity is its own: no colour is borrowed from Cedar Grill.
        assert jewel.json()["theme"][key] != cedar.json()["theme"][key], key

    nile_items = await all_menu_items(client, "nile-table", NILE_BRANCH)
    cedar_items = await all_menu_items(client, "cedar-grill", CEDAR_BRANCH)
    jewel_items = await all_menu_items(client, "golden-jewel", JEWEL_BRANCH)
    assert nile_items and cedar_items and jewel_items
    assert not set(nile_items) & set(cedar_items)
    assert not set(jewel_items) & set(nile_items)
    assert not set(jewel_items) & set(cedar_items)
    assert {row["name"] for row in nile_items.values()}.isdisjoint(
        {row["name"] for row in cedar_items.values()})

    # Each storefront card carries both languages, a story and the moods the dish
    # suits. The card contract is about the three seeded menus; other suites create
    # bare menu rows in the same branch for their order tests, so the seeded ids
    # (4000… Nile Table, 4100… Cedar Grill, 4200… Golden Jewel) are the ones checked.
    # Golden Jewel now carries the hotel's whole printed menu, so the 120 dishes
    # beyond the original sample have a name in both languages but no marketing
    # copy of their own: the tagline and story are asserted on the 44 rows that do.
    cards = [row for row in [*nile_items.values(), *cedar_items.values(), *jewel_items.values()]
             if str(row["id"]).startswith(("40000000-", "41000000-", "42000000-"))]
    assert len(cards) == 164
    with_copy = [row for row in cards if row["taglineAr"] or row["taglineEn"]]
    assert len(with_copy) == 44
    for row in with_copy:
        assert row["taglineAr"] and row["taglineEn"], row["name"]
        assert row["storyAr"] and row["storyEn"], row["name"]
        assert row["pricePiastres"] > 0 and row["moodTags"], row["name"]
    for row in cards:
        assert row["categorySlug"], row["name"]
        assert row["pricePiastres"] > 0, row["name"]

    # The same palette is served for the staff dashboard.
    staff = await staff_token(NILE, NILE_BRANCH, "manager")
    dashboard = await client.get("/r/nile-table/v1/theme", headers=auth(staff))
    assert dashboard.status_code == 200
    assert dashboard.json()["theme"]["primary"] == nile.json()["theme"]["primary"]

    # A subdomain resolves the same tenant without any path prefix.
    subdomain = await client.get("/v1/theme", headers={"Host": "cedar-grill.test"})
    assert subdomain.status_code == 200 and subdomain.json()["slug"] == "cedar-grill"


async def test_every_tenant_table_is_isolated_by_forced_rls(client):
    """Deliverables 1 and 3: tenant_id, FK, index and a forced policy on every table."""
    rows = await app.state.db.fetch(
        """SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity,
                  (SELECT a.attnotnull FROM pg_attribute a
                   WHERE a.attrelid=c.oid AND a.attname='tenant_id' AND NOT a.attisdropped) AS not_null
           FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
           WHERE n.nspname='public' AND c.relkind='r' AND c.relname = ANY($1::text[])""",
        TENANT_TABLES,
    )
    assert {row["relname"] for row in rows} == set(TENANT_TABLES)
    for row in rows:
        assert row["not_null"], row["relname"]
        assert row["relrowsecurity"] and row["relforcerowsecurity"], row["relname"]

    referenced = {
        row["relname"] for row in await app.state.db.fetch(
            """SELECT c.relname FROM pg_constraint con
               JOIN pg_class c ON c.oid = con.conrelid
               JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = ANY(con.conkey)
               WHERE con.contype='f' AND con.confrelid = 'tenants'::regclass AND a.attname='tenant_id'""")
    }
    indexed = {
        row["relname"] for row in await app.state.db.fetch(
            """SELECT c.relname FROM pg_index i
               JOIN pg_class c ON c.oid = i.indrelid
               JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = i.indkey[0]
               WHERE a.attname = 'tenant_id' AND c.relname = ANY($1::text[])""",
            TENANT_TABLES)
    }
    assert referenced == set(TENANT_TABLES)
    assert indexed == set(TENANT_TABLES)

    # The request role can never bypass the policies, and a migration role is separate.
    roles = await app.state.db.fetchrow(
        "SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname='dinehub_app'")
    assert roles["rolsuper"] is False and roles["rolbypassrls"] is False
    assert await app.state.db.fetchval(
        "SELECT count(*) FROM pg_roles WHERE rolname='dinehub_migrator'") == 1

    # Bound to one tenant, the application role sees that tenant's rows and nothing else.
    async with app.state.db.acquire() as db, db.transaction():
        await db.execute("SET LOCAL ROLE dinehub_app")
        await db.execute("SELECT set_config('app.tenant_id',$1,true)", CEDAR)
        assert {str(row["tenant_id"]) for row in await db.fetch("SELECT DISTINCT tenant_id FROM menu_items")} == {CEDAR}
        assert await db.fetchval("SELECT count(*) FROM menu_items WHERE tenant_id=$1", UUID(NILE)) == 0


async def test_access_tokens_are_short_lived_and_refresh_tokens_rotate(client):
    """Deliverable 6: argon2id login, 15 minute access tokens, single-use refresh."""
    email, password = f"owner-{uuid4()}@nile-table.test", "correct horse battery staple"
    await app.state.db.execute(
        """INSERT INTO staff(tenant_id,identity_subject,email,password_hash,role)
           VALUES($1,$2,$3,$4,'owner')""",
        UUID(NILE), f"test:{uuid4()}", email, hash_password(password),
    )
    rejected = await client.post(
        "/r/nile-table/v1/auth/login", json={"email": email, "password": "wrong"})
    assert rejected.status_code == 401

    login = await client.post(
        "/r/nile-table/v1/auth/login", json={"email": email, "password": password})
    assert login.status_code == 201, login.text
    body = login.json()
    assert body["expiresIn"] == 900
    claims = decode_access(body["accessToken"])
    assert claims["typ"] == "access" and claims["role"] == "owner" and claims["tenant"] == NILE
    assert timedelta(minutes=14, seconds=50) < timedelta(seconds=claims["exp"] - claims["iat"]) <= timedelta(minutes=15)
    stored = await app.state.db.fetchval(
        "SELECT password_hash FROM staff WHERE email=$1", email)
    assert stored.startswith("$argon2id$")

    rotated = await client.post("/r/nile-table/v1/auth/refresh", json={"refreshToken": body["refreshToken"]})
    assert rotated.status_code == 201, rotated.text
    assert rotated.json()["refreshToken"] != body["refreshToken"]
    assert decode_access(rotated.json()["accessToken"])["tenant"] == NILE
    replay = await client.post("/r/nile-table/v1/auth/refresh", json={"refreshToken": body["refreshToken"]})
    assert replay.status_code == 401
    assert (await client.get("/r/nile-table/v1/auth/me", headers=auth(rotated.json()["accessToken"]))).status_code == 200


async def test_customer_phone_is_encrypted_at_rest(client, monkeypatch):
    """Deliverable 7: phone, name and email are pgcrypto ciphertext under PII_KEY."""
    _, phone = await guest_token(client, monkeypatch)
    async with app.state.db.acquire() as db:
        await db.execute("SELECT set_config('app.pii_key',$1,false)", pii_key())
        row = await db.fetchrow(
            """SELECT encode(phone_enc,'escape') AS raw, decrypt_pii(phone_enc) AS plain,
                      name_enc, email_enc FROM customers
               WHERE tenant_id=$2 AND phone_hash=phone_lookup($1, $2)""",
            phone, UUID(NILE),
        )
    assert row is not None, "the guest session should have stored a customer"
    assert row["plain"] == phone
    assert phone not in row["raw"]
    assert row["name_enc"] is None and row["email_enc"] is None


async def test_platform_admin_is_the_only_cross_tenant_audit_reader(client, monkeypatch):
    """Deliverable 8: denials are logged and only platform_admin reads across tenants."""
    reception, _ = await staff_token(NILE, NILE_BRANCH, "reception")
    assert (await client.get("/r/nile-table/v1/platform/audit", headers=auth(reception))).status_code == 403
    assert (await client.get("/r/nile-table/v1/platform/audit")).status_code == 401

    token, _ = await guest_token(client, monkeypatch)
    slot = datetime.now(UTC) + timedelta(days=25, microseconds=secrets.randbelow(500000))
    forged = await client.post(
        "/r/nile-table/v1/reservations",
        json={"tenantId": CEDAR, "tableId": "30000000-0000-4000-8000-000000000001", "partySize": 2,
              "slot": {"startAt": slot.isoformat()}},
        headers=auth(token, uuid4()),
    )
    assert forged.status_code == 403

    email, password = f"platform-{uuid4()}@dinehub.test", "platform password value"
    await app.state.db.execute(
        "INSERT INTO platform_admins(identity_subject,email,password_hash) VALUES($1,$2,$3)",
        f"platform:{uuid4()}", email, hash_password(password),
    )
    login = await client.post(
        "/r/nile-table/v1/auth/login", json={"email": email, "password": password, "scope": "platform"})
    assert login.status_code == 201, login.text
    assert login.json()["principal"]["type"] == "platform_admin"
    view = await client.get("/r/nile-table/v1/platform/audit", headers=auth(login.json()["accessToken"]))
    assert view.status_code == 200, view.text
    denials = [row for row in view.json()["items"] if row["result"] == "deny"]
    assert denials and any((row["object"] or {}).get("crossTenant") for row in denials)
    assert {row["tenantId"] for row in denials} >= {NILE, CEDAR} or any(
        row["tenantId"] == NILE for row in denials)
