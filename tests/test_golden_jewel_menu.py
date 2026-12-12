"""Golden Jewel's menu is the hotel's full catalogue, not a sample.

The source is the operator's own transcription of the hotel's 21-page printed menu
(``menu.json`` in faroukmohamed1205-debug/golden-jewel-robot-menu): 139 items in 17
sections, each with an Arabic and an English name and description, the choice groups
the kitchen actually offers (how a fish is cooked, which sauce, which size), and two
hot drinks the menu prints with a second price for the larger cup.

These tests hold the import to that catalogue. The numbers below are the ones the
import produces, counted from the source twice; they are written out rather than
derived so a change in the source or in the seed has to be acknowledged here.
"""
import json
import os
from uuid import UUID

import httpx
import pytest
import pytest_asyncio

from backend.main import app

pytestmark = pytest.mark.asyncio

JEWEL = "10000000-0000-4000-8000-000000000003"
JEWEL_BRANCH = "22000000-0000-4000-8000-000000000003"

# The catalogue's own ids. Other suites write bare menu rows into the seeded
# branches for their order tests, so the import is counted by its own id prefix
# (4200… Golden Jewel) rather than by everything in the branch.
CATALOGUE_PREFIX = "42000000-"
ITEMS = 139
CATEGORIES = 17
WITH_CHOICES = 12
TWO_PRICES = 2
NEEDS_REVIEW = 3

TURKISH_COFFEE = UUID("42000000-0000-4000-8000-000000000094")
ESPRESSO = UUID("42000000-0000-4000-8000-000000000097")
OM_ALI = UUID("42000000-0000-4000-8000-000000000016")

CATALOGUE = f"tenant_id = $1 AND branch_id = $2 AND id::text LIKE '{CATALOGUE_PREFIX}%'"
SCOPE = (UUID(JEWEL), UUID(JEWEL_BRANCH))


@pytest_asyncio.fixture
async def client():
    assert os.getenv("PGDATABASE") or os.getenv("DATABASE_URL"), "Set an isolated seeded test database."
    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as http:
            yield http


def groups_of(row):
    """Choice groups as a list, whichever way the driver hands jsonb back."""
    value = row["choice_groups"]
    return json.loads(value) if isinstance(value, str) else value


async def test_the_whole_catalogue_is_seeded(client):
    """Deliverable 1: all 139 items in all 17 sections, and no item without one."""
    assert await app.state.db.fetchval(
        f"SELECT count(*) FROM menu_items WHERE {CATALOGUE}", *SCOPE) == ITEMS
    assert await app.state.db.fetchval(
        "SELECT count(*) FROM menu_categories WHERE tenant_id = $1 AND branch_id = $2",
        *SCOPE) == CATEGORIES

    # Every item names a section that exists for its branch, so nothing is left in a
    # group the guest app cannot label.
    orphaned = await app.state.db.fetchval(
        f"""SELECT count(*) FROM menu_items m WHERE {CATALOGUE.replace('tenant_id', 'm.tenant_id')
                                                   .replace('branch_id', 'm.branch_id')
                                                   .replace('id::text', 'm.id::text')}
            AND NOT EXISTS (SELECT 1 FROM menu_categories c
                            WHERE c.tenant_id = m.tenant_id AND c.branch_id = m.branch_id
                              AND c.slug = m.category_slug)""",
        *SCOPE,
    )
    assert orphaned == 0

    # The sections are bilingual too: the guest app switches language for the
    # navigation as well as the dishes.
    sections = await app.state.db.fetch(
        "SELECT slug, name_ar, name_en, section FROM menu_categories "
        "WHERE tenant_id = $1 AND branch_id = $2", *SCOPE)
    assert {row["slug"] for row in sections} == {
        "appetizers", "salads", "soups", "pizza", "sandwiches", "main", "fish", "pasta",
        "sides", "soft", "water", "hot", "fresh-juice", "mocktails", "milkshakes", "iced",
        "desserts",
    }
    assert all(row["name_ar"] and row["name_en"] for row in sections)
    assert {row["section"] for row in sections} == {"food", "drinks", "dessert"}


async def test_a_known_dish_carries_both_languages(client):
    """Deliverable 1: the Arabic and the English text both survive the import."""
    coffee = await app.state.db.fetchrow(
        "SELECT name, name_ar, description, description_ar, price_piastres, category_slug "
        "FROM menu_items WHERE id = $1", TURKISH_COFFEE)
    assert coffee["name"] == "Turkish Coffee"
    assert coffee["name_ar"] == "قهوة تركى"
    assert coffee["price_piastres"] == 3500
    assert coffee["category_slug"] == "hot"

    om_ali = await app.state.db.fetchrow(
        "SELECT name, name_ar, description, description_ar, price_piastres, category_slug "
        "FROM menu_items WHERE id = $1", OM_ALI)
    assert (om_ali["name"], om_ali["name_ar"]) == ("Om Ali", "أم على")
    assert om_ali["description"].startswith("Baked crispy flaky puff pastry")
    assert "العجينة" in om_ali["description_ar"]
    assert (om_ali["price_piastres"], om_ali["category_slug"]) == (8500, "desserts")

    # Every imported item carries both of its names, not just the two spot-checked.
    missing = await app.state.db.fetchval(
        f"""SELECT count(*) FROM menu_items
            WHERE {CATALOGUE} AND (name_ar = '' OR name = '')""", *SCOPE)
    assert missing == 0


async def test_choice_groups_reach_the_guest_app(client):
    """Deliverable 3: the groups the kitchen offers are stored and published."""
    with_choices = await app.state.db.fetch(
        f"""SELECT id, name, choice_groups FROM menu_items
            WHERE {CATALOGUE} AND jsonb_array_length(choice_groups) > 0""", *SCOPE)
    assert len(with_choices) == WITH_CHOICES

    coffee = next(row for row in with_choices if row["id"] == TURKISH_COFFEE)
    groups = groups_of(coffee)
    assert [group["id"] for group in groups] == ["size"]
    assert (groups[0]["labelEn"], groups[0]["labelAr"]) == ("Size", "الحجم")
    assert groups[0]["required"] is True
    assert [(choice["id"], choice["pricePiastres"]) for choice in groups[0]["choices"]] == [
        ("single", 3500), ("double", 5500)]

    # A one-price dish stores an empty array rather than a null to branch on.
    empty = await app.state.db.fetchval(
        f"""SELECT count(*) FROM menu_items
            WHERE {CATALOGUE} AND choice_groups = '[]'::jsonb""", *SCOPE)
    assert empty == ITEMS - WITH_CHOICES

    # The menu endpoint publishes the section and the groups, so the guest app can
    # render the pickers from one response.
    response = await client.get(
        f"/r/golden-jewel/v1/branches/{JEWEL_BRANCH}/menu", params={"limit": 100})
    assert response.status_code == 200, response.text
    published = {row["id"]: row for row in response.json()["items"]}.get(str(TURKISH_COFFEE))
    assert published is not None
    assert published["categorySlug"] == "hot"
    assert published["choiceGroups"][0]["labelAr"] == "الحجم"
    assert published["priceMaxPiastres"] == 5500


async def test_a_drink_priced_by_size_keeps_both_prices(client):
    """Deliverable 3: a second printed price is stored, never averaged or dropped."""
    rows = await app.state.db.fetch(
        f"""SELECT name, price_piastres, price_max_piastres FROM menu_items
            WHERE {CATALOGUE} AND price_max_piastres IS NOT NULL ORDER BY name""", *SCOPE)
    assert len(rows) == TWO_PRICES
    assert {row["name"]: (row["price_piastres"], row["price_max_piastres"]) for row in rows} == {
        "Turkish Coffee": (3500, 5500),
        "Espresso Coffee": (6000, 7000),
    }
    # The size choices carry the same two figures, so the guest sees the price of the
    # cup actually chosen.
    espresso = await app.state.db.fetchrow(
        "SELECT choice_groups FROM menu_items WHERE id = $1", ESPRESSO)
    assert [choice["pricePiastres"] for choice in groups_of(espresso)[0]["choices"]] == [6000, 7000]


async def test_no_golden_jewel_price_is_missing_or_zero(client):
    """Deliverable 1: every price is a real piastre figure, never null or zero."""
    bad = await app.state.db.fetch(
        f"""SELECT id, name, price_piastres FROM menu_items
            WHERE {CATALOGUE} AND (price_piastres IS NULL OR price_piastres <= 0)""", *SCOPE)
    assert bad == []
    assert await app.state.db.fetchval(
        f"SELECT count(*) FROM menu_items WHERE {CATALOGUE} AND price_piastres > 0",
        *SCOPE) == ITEMS
    # Piastres, not pounds: the cheapest item on the printed menu is a 20-pound water
    # and the dearest a 380-pound mixed grill.
    span = await app.state.db.fetchrow(
        f"SELECT min(price_piastres) AS low, max(price_piastres) AS high FROM menu_items WHERE {CATALOGUE}",
        *SCOPE)
    assert span["low"] == 2000 and span["high"] >= 38000


async def test_the_three_unconfirmed_items_are_kept_and_flagged(client):
    """Deliverable 4: the items the transcription doubts are seeded and marked."""
    flagged = await app.state.db.fetch(
        f"""SELECT name, category_slug, needs_review, review_note, available
            FROM menu_items WHERE {CATALOGUE} AND needs_review ORDER BY name""", *SCOPE)
    assert len(flagged) == NEEDS_REVIEW
    assert all(row["review_note"] and row["review_note"].strip() for row in flagged)
    assert len({row["review_note"] for row in flagged}) == NEEDS_REVIEW
    # Flagged is not dropped: they are on the menu and orderable until the hotel says
    # otherwise.
    assert all(row["available"] for row in flagged)
    assert await app.state.db.fetchval(
        f"SELECT count(*) FROM menu_items WHERE {CATALOGUE} AND NOT needs_review",
        *SCOPE) == ITEMS - NEEDS_REVIEW


async def test_the_catalogue_pages_past_one_hundred(client):
    """139 items cannot arrive in one page: the guest app pages and gets them all."""
    seen, pages, cursor = set(), 0, None
    while True:
        params = {"limit": 100, **({"cursor": cursor} if cursor else {})}
        response = await client.get(f"/r/golden-jewel/v1/branches/{JEWEL_BRANCH}/menu", params=params)
        assert response.status_code == 200, response.text
        body = response.json()
        pages += 1
        seen.update(row["id"] for row in body["items"])
        cursor = body["nextCursor"]
        if not cursor:
            break
    assert pages >= 2
    catalogue = {item for item in seen if item.startswith(CATALOGUE_PREFIX)}
    assert len(catalogue) == ITEMS
