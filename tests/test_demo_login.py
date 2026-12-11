"""The local demo's sign-in must pass the ABAC policy.

Both demo clients mint a session with ``POST /v1/dev/sessions`` before they hold
any credential, so the request arrives as ``anonymous``. Stage 10 replaced the
open dev routes with the single policy file and left that path out, so the guest
app's «ادخل بحساب العرض المحلي» button and the staff dashboard's sign-in answered
401 while the menu and the theme loaded fine. These tests are the regression
guard: the row exists, it is still tenant-scoped, and the route really mints a
session when DEV_AUTH=1 registers it.

Whether the route is registered is proved by calling it, never by reading
``app.routes``: FastAPI keeps an included router as one ``_IncludedRouter`` entry
that carries no path of its own, so the routes inside it are invisible there even
when the app serves them.
"""
import os
from uuid import UUID

import httpx
import pytest
import pytest_asyncio

from backend.authorization import Attributes, action_of, load_enforcer
from backend.main import app

pytestmark = pytest.mark.asyncio
PATH = "/v1/dev/sessions"
# Golden Jewel, the tenant a bare host opens on, and its Ismailia Corniche branch.
TENANT = "10000000-0000-4000-8000-000000000003"
OTHER_TENANT = "10000000-0000-4000-8000-000000000002"
BRANCH = "22000000-0000-4000-8000-000000000003"
# The path the clients actually call: a tenant prefix is rewritten away before
# routing, so the demo login is reachable on every tenant, not just the default.
SLUG_PATH = "/r/golden-jewel" + PATH


def anonymous(tenant_id, path=PATH):
    """The two attribute bags the middleware hands Casbin for a tokenless request."""
    subject = Attributes(
        role="anonymous", tenantId=tenant_id, branchId="", discountCeilingPiastres=0,
        shiftOpen=False, platform=False, authenticated=False,
    )
    obj = Attributes(path=path, tenantId=tenant_id, discountPiastres=0, method="POST")
    return subject, obj


def test_the_demo_login_is_a_create_an_anonymous_guest_may_make():
    assert action_of("POST", PATH) == "create"
    subject, obj = anonymous(TENANT)
    assert load_enforcer().enforce(subject, obj, "create") is True


def test_the_demo_login_still_cannot_be_pointed_at_another_tenant():
    subject, _ = anonymous(TENANT)
    _, foreign = anonymous(OTHER_TENANT)
    assert load_enforcer().enforce(subject, foreign, "create") is False


@pytest_asyncio.fixture
async def plain():
    """The app a real deployment builds: no ``DEV_AUTH``, so no demo login route."""
    assert os.getenv("PGDATABASE") or os.getenv("DATABASE_URL"), "Set an isolated seeded test database."
    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as http:
            yield http


async def test_the_demo_route_does_not_exist_without_dev_auth(plain):
    """The row above opens nothing on a real deployment: the route is not there."""
    response = await plain.post(SLUG_PATH, json={"role": "customer"})
    assert response.status_code == 404, response.text


@pytest_asyncio.fixture
async def demo():
    """The app as ``DEV_AUTH=1`` builds it, from the factory rather than a reload.

    A module reload would rebind ``backend.main.app`` to this second app; when
    the fixture closed its lifespan it closed that app's pool, and every later
    test that reached the app through the module failed with "pool is closed".
    The factory leaves the shipped module-level ``app`` untouched.
    """
    from backend.main import create_app

    application = create_app(dev_auth=True)
    async with application.router.lifespan_context(application):
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=application), base_url="http://test",
        ) as http:
            yield application, http


async def test_building_the_demo_app_leaves_the_shipped_app_alone(demo):
    """The regression guard for the reload: after the demo app is built,
    ``backend.main.app`` is still the app every other test file uses."""
    import backend.main as main

    assert main.app is app
    assert main.app is not demo[0]


async def test_the_demo_button_mints_a_customer_session(demo):
    """What the guest app does: one anonymous POST in, one customer session out."""
    from backend.demo import DEMO_PHONE

    _, http = demo
    response = await http.post(SLUG_PATH, json={"role": "customer"})
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["principal"] == {"type": "customer", "phone": DEMO_PHONE}
    assert body["sessionToken"] and body["expiresAt"]


async def test_a_guest_may_not_name_a_branch(demo):
    """The demo customer belongs to the whole tenant, so a branch is not its choice."""
    _, http = demo
    refused = await http.post(SLUG_PATH, json={"role": "customer", "branchId": BRANCH})
    assert refused.status_code == 403, refused.text
    assert refused.json()["error"]["code"] == "FORBIDDEN"


async def test_the_staff_demo_signs_in_on_the_branch_it_picked(demo):
    """The dashboard picks Golden Jewel's own branch, so that branch must answer."""
    application, http = demo
    await application.state.db.execute(
        """INSERT INTO staff(tenant_id,branch_id,identity_subject,role)
           VALUES($1,$2,'dinehub-demo:reception','reception'),
                 ($1,$2,'dinehub-demo:kitchen','kitchen')
           ON CONFLICT (tenant_id, identity_subject) DO NOTHING""",
        UUID(TENANT), UUID(BRANCH),
    )
    named = await http.post(SLUG_PATH, json={"role": "reception", "branchId": BRANCH})
    assert named.status_code == 201, named.text
    principal = named.json()["principal"]
    assert principal["role"] == "reception"
    assert UUID(str(principal["branchId"])) == UUID(BRANCH)

    # No branch named is the smoke script's path: the tenant's own branch answers.
    fallback = await http.post(SLUG_PATH, json={"role": "kitchen"})
    assert fallback.status_code == 201, fallback.text
    assert fallback.json()["principal"]["role"] == "kitchen"
