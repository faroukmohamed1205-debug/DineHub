# Decisions log

Short, reversible choices made without stopping the run. Product or money
choices stay with Farouk.

## CI gate for the local demo

Decision: every pull request runs a `Docker demo smoke` job that executes
`bash scripts/demo.sh` and then `bash scripts/demo-smoke.sh`.

Why: the target environment is Farouk's own laptop running the demo under
Docker, and the unit suites plus image builds do not prove that journey works.
When something breaks in CI, the job uploads `demo-boot.log`, `demo-smoke.log`
and the container logs as an artifact, and adds a `::error::` annotation, so a
failure never comes back as a bare "step failed".

Reversible: yes. Drop the `demo` job from `.github/workflows/ci.yml`.

## Development-only sign-in stays the only auth until launch

Decision: the dev sign-in path (`POST /v1/dev/sessions`) is the auth used for
now, and the OTP integration waits for a provider choice.

Why: Farouk set the scope change himself. The path already refuses to exist
when the app runs in production, so it cannot leak into a real deployment.

Reversible: yes, it is replaced by the real provider when one is chosen.

## Theme is a three-way choice, not a dark-mode switch

Decision: the customer sees three theme choices - Dark, Light and Auto - and
**Auto is the default and follows the phone's own system setting** rather than
the app deciding for the customer.

Why: Farouk asked for it directly. A lone dark-mode toggle forces the customer
to fight the app against their own phone, and each restaurant still has its own
palette. The theme contract the server already returns carries both palettes
(`bg` / `surface` / `text` and `bgDark` / `surfaceDark` / `textDark`), so this
is the client resolving which palette to use: no server change and no new
contract field.

Reversible: yes, one client setting. Auto falls back to the light palette where
the system preference cannot be read.

## Golden Jewel's menu: the printed catalogue, not a sample

The branch `feat/full-golden-jewel-menu` replaces the 19-dish Golden Jewel
sample in `db/seed.sql` with the hotel's whole printed menu, transcribed by
Farouk into `menu.json` (139 items, 21 PDF pages). The judgements below are the
ones that had to be made to import it. Each is reversible.

### Category naming: the source's own seventeen slugs, kept verbatim

Decision: the sections are the ones the transcription already uses -
`appetizers, salads, soups, pizza, sandwiches, main, fish, pasta, sides, soft,
water, hot, fresh-juice, mocktails, milkshakes, iced, desserts` - with the
Arabic and English names from the same source.

Why: the transcription was made from the printed menu, so its grouping is the
hotel's own. Renaming them would have meant inventing labels the hotel does not
use and losing the link back to the PDF page each section starts on. The slug
column has a `^[a-z][a-z0-9-]*$` check rather than an enum, so adding a section
later is a seed change, not a migration.

Each section also carries `section` (`food` / `drinks` / `dessert`), which is
what a guest app needs to separate the food menu from the drinks list and the
sweets without hard-coding seventeen slugs.

### A two-price drink: both figures kept, never averaged

Decision: `price_piastres` holds the price of the smaller / first cup and
`price_max_piastres` holds the second printed figure; the size choice group
carries the same two figures on its choices.

Why: Turkish coffee is printed as 35 or 55 and espresso as 60 or 70, so a single
price would either overcharge the small cup or undercharge the large one. The
base column keeps the meaning it always had (what the item costs), the maximum
is a nullable second figure, and the guest sees the exact price of the cup they
pick because the choice carries `pricePiastres` itself. `price_max_piastres` is
constrained to be null or `>= price_piastres`, so the pair can never be stored
backwards.

Two items are affected: Turkish Coffee (3500 / 5500) and Espresso Coffee
(6000 / 7000). Nothing is rounded: piastres throughout, 38000 = 380.00 EGP.

### Choice groups: one jsonb array per item, in the source's shape

Decision: `menu_items.choice_groups` is a jsonb array, empty (`[]`) for an item
with no choices, holding
`{id, labelEn, labelAr, required, choices:[{id, labelEn, labelAr, pricePiastres?}]}`.

Why: cooking method (grilled or fried), sauce and size are not a fixed set - 12
of the 139 items have them, with three different kinds of group - so a table per
kind would have been three migrations and a join for a menu read. jsonb keeps the
whole item in one row, which is what the menu route already returns. An empty
array rather than null means the client never branches on two shapes. A CHECK
holds the column to a json array so a mistake cannot store an object.

### A jsonb column is published as the JSON it holds, not as text

Decision: `representation()` in `backend/core.py` decodes the columns named in
`JSON_COLUMNS` (`{"choice_groups"}`) with `json.loads` when the driver hands them
back as a string, so the menu route publishes `choiceGroups` as an array.

Why: asyncpg returns a `jsonb` column as text and `representation()` only
camelCases the keys, so the first version of this branch published
`choiceGroups` as a JSON *string*. The backend test caught it
(`TypeError: string indices must be integers, not 'str'`), and the cause is real:
"store the choice groups so the guest app can render them" is not met by a string
the client has to parse by hand.

The allowlist is explicit rather than a pool-wide `jsonb` type codec because
`branches.service_hours` is jsonb too and `book()` writes it with `json.dumps`. A
codec would encode it twice on write and change what `service_hours.py` receives
on read. Naming only `choice_groups` means no other route changes shape. The test
was not weakened to match the old behaviour.

Reversible: yes. Remove the entry from `JSON_COLUMNS`, or replace the whole thing
with a codec once `service_hours` is written as a jsonb value rather than a
pre-encoded string.

### needs_review: a boolean plus the note, and the item stays on the menu

Decision: the 3 items the transcription doubts (cheese sambousek, meat
sambousek, soup of the day) are seeded like any other item, with
`needs_review = true`, the source's own note in `review_note`, and the PDF page
in `pdf_page`. They stay `available`, so the demo shows them.

Why: dropping them would hide three real dishes from the hotel's menu, and
guessing would put an invented price or description in front of guests. A flag
plus the note is visible in the data, in the API response and in the manager's
screen later. A CHECK makes a flagged row without a note impossible
(`NOT needs_review OR review_note IS NOT NULL`), so the flag can never be set
without saying what needs confirming.

### `category_slug` carries no foreign key

Decision: `menu_items.category_slug` is a text slug with a format check and a
default of `'other'`, but no foreign key to `menu_categories`.

Why: `menu_categories` is unique per `(tenant_id, branch_id, slug)`, so a foreign
key would have to be composite over three columns and would then refuse the bare
menu rows that other suites and the onboarding flow write into a branch. The
seeded data is checked instead: the menu test asserts every Golden Jewel item
names a section that exists for its branch, and every card in the storefront test
has a non-empty section. If a real orphan ever appears, a migration can add the
composite key once the writers are known.

### The existing rows get real sections, not a blank

Decision: Nile Table's 15 dishes and Cedar Grill's 10 get sections from their own
menus (Nile: 8 sections, Cedar: 5), added as `menu_categories` rows for those
branches in `db/seed.sql`, and the migration backfills every row already stored.

Why: a nullable or blank section would leave the two other demo tenants with a
menu the guest app cannot group, and the task is to add the Golden Jewel menu,
not to break the other two storefronts. Prices, names, descriptions, taglines,
stories, pictures and moods on those 25 rows are untouched.

### The 44-card copy assertion in `tests/test_tenancy.py`

Decision: the storefront test still asserts 44 rows carry a bilingual tagline and
story, and now asserts that all 164 seeded cards carry a section and a positive
price; the total changed from 44 to 164.

Why: the source is a printed menu - it has a name and a description per dish, not
marketing copy - so only the 19 original sample dishes have a tagline and story
(written when the sample was made). Inventing 120 taglines would be inventing
content. The test now says exactly that instead of being weakened: every card
still has a section and a price, and the 44 rows that claim copy still have it in
both languages.

### The seed is split with `\ir`, and the Postgres image copies the directory

Decision: Golden Jewel's catalogue lives in `db/seed/` (sections, items 1-70,
items 71-139) and `db/seed.sql` includes it with psql's `\ir`;
`backend/Postgres.Dockerfile` copies `db/seed` beside the seed script.

Why: 139 items with bilingual text is ~50 KB of SQL, which turns `db/seed.sql`
into a file nobody can review. `\ir` resolves relative to the including script,
so the directory has to be in the image's init directory or the container's first
boot stops at the include - hence the extra COPY. `psql -f db/seed.sql` and the
existing `scripts/demo.sh` path both keep working.

### Two new columns rather than one JSON text column for the dish names

Decision: `menu_items` gains `name_ar` and `description_ar` as text columns
defaulting to `''`, next to the existing `name` / `description` (English).

Why: the hotel's menu is bilingual and Farouk asked for Arabic/English switching.
Separate columns let the API publish both without the client parsing JSON for the
most common field, and the existing `tagline_ar` / `tagline_en` pair already set
that precedent. Defaulting to `''` keeps every existing insert valid, so the
other suites' bare menu rows still work unchanged.
