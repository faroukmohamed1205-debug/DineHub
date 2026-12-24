-- DineHub schema. Apply it with psql as a role that may create roles (a superuser
-- in CI and in the container entrypoint): see docs/multi-tenancy.md.
--
-- The two database roles must be created *outside* a transaction block, because
-- CREATE ROLE refuses to run inside one and a DO block is always a transaction.
-- psql's \gexec runs each row the query returns as a statement, which gives us the
-- IF NOT EXISTS behaviour CREATE ROLE itself lacks. The query deliberately has no
-- trailing semicolon: \gexec executes the buffer it sits after.
SELECT format('CREATE ROLE %I NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE', wanted.role_name)
FROM unnest(ARRAY['dinehub_migrator', 'dinehub_app']) AS wanted(role_name)
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = wanted.role_name)
  AND (SELECT rolsuper OR rolcreaterole FROM pg_roles WHERE rolname = current_user)
\gexec

BEGIN;
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TYPE tenant_status AS ENUM ('active', 'suspended');
CREATE TYPE table_mood AS ENUM ('quiet', 'family', 'friends', 'window', 'study');
-- Stage 11 replaces `pending` with `held` and adds the two transfer states plus
-- `rejected`. The enum values are created here, never with ALTER TYPE ADD VALUE,
-- because this file is applied to an empty database in CI: the type does not exist
-- before BEGIN, so a value added inside the transaction would be unusable in it.
CREATE TYPE reservation_status AS ENUM (
    'held', 'awaiting_transfer', 'awaiting_review', 'confirmed',
    'seated', 'completed', 'cancelled', 'expired', 'rejected'
);
CREATE TYPE order_status AS ENUM ('placed', 'preparing', 'ready', 'served', 'cancelled');
-- Roles that belong to one tenant's staff roster.
CREATE TYPE staff_role AS ENUM ('owner', 'manager', 'reception', 'kitchen');
-- Every principal the platform can authenticate, including platform operators
-- and the signup-free guest.
CREATE TYPE app_role AS ENUM ('platform_admin', 'owner', 'manager', 'reception', 'kitchen', 'customer');
-- `transfer` is a bank/wallet deposit made outside the platform: the customer sends
-- the money to the restaurant's own account and claims it with a receipt. It is
-- never captured by the wallet adapter and never confirmed from the customer side.
CREATE TYPE payment_method AS ENUM ('cash', 'wallet', 'transfer');
CREATE TYPE payment_status AS ENUM ('pending', 'paid', 'failed', 'voided', 'refunded');
-- How a tenant wants to receive a transfer deposit.
CREATE TYPE deposit_method AS ENUM ('instapay', 'vodafone_cash', 'etisalat_cash', 'orange_cash');
CREATE TYPE transfer_status AS ENUM ('awaiting_review', 'confirmed', 'rejected', 'expired');
CREATE DOMAIN phone_e164 AS text CHECK (VALUE ~ '^[+][1-9][0-9]{7,14}$');
CREATE DOMAIN piastres AS bigint CHECK (VALUE BETWEEN 0 AND 9007199254740991);
CREATE DOMAIN hex_colour AS text CHECK (VALUE ~ '^#[0-9a-f]{6}$');
CREATE DOMAIN tenant_slug AS text CHECK (VALUE ~ '^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])?$');

CREATE TABLE tenants (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    slug tenant_slug NOT NULL UNIQUE,
    name text NOT NULL,
    status tenant_status NOT NULL DEFAULT 'active',
    created_at timestamptz NOT NULL DEFAULT statement_timestamp()
);

-- Narrow pre-tenant read for host/path resolution and the background worker.
CREATE VIEW active_tenant_directory AS
    SELECT id, slug, name FROM tenants WHERE status = 'active';

-- The palette the guest app and the staff dashboard publish as CSS variables.
-- A tenant without a row here falls back to the default theme in the clients.
-- `primary` is a reserved word in SQL, so the column is always quoted.
--
-- The three `*_dark` columns are the light-mode palette's dark counterpart: the
-- clients swap `bg`, `surface` and `text` for them when the guest asks for dark
-- mode. They are NOT NULL so no tenant can publish a null dark colour and leave a
-- client guessing; the defaults match the clients' own fallback theme.
CREATE TABLE tenant_theme (
    tenant_id uuid PRIMARY KEY REFERENCES tenants,
    logo_url text,
    "primary" hex_colour NOT NULL,
    secondary hex_colour NOT NULL,
    accent hex_colour NOT NULL,
    bg hex_colour NOT NULL,
    surface hex_colour NOT NULL,
    text hex_colour NOT NULL,
    bg_dark hex_colour NOT NULL DEFAULT '#171917',
    surface_dark hex_colour NOT NULL DEFAULT '#222522',
    text_dark hex_colour NOT NULL DEFAULT '#f3efe7',
    font_ar text NOT NULL,
    font_en text NOT NULL,
    radius smallint NOT NULL CHECK (radius BETWEEN 0 AND 32)
);

-- Non-operating scope for platform refresh tokens and audit foreign keys.
-- It has no restaurant, staff or public directory entry.
INSERT INTO tenants(id,slug,name,status)
VALUES ('00000000-0000-4000-8000-000000000001','admin','DineHub','suspended');

-- A row is stamped with the tenant of the request that created it. Statements that
-- arrive outside a tenant scope (migrations, fixtures) land on the backfilled tenant.
CREATE FUNCTION current_tenant() RETURNS uuid LANGUAGE sql STABLE AS $$
    SELECT COALESCE(NULLIF(current_setting('app.tenant_id', true), '')::uuid,
                    '10000000-0000-4000-8000-000000000001'::uuid)
$$;

CREATE TABLE restaurants (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL DEFAULT current_tenant() REFERENCES tenants,
    name text NOT NULL,
    UNIQUE (tenant_id, id)
);
CREATE INDEX restaurants_by_tenant ON restaurants (tenant_id);

CREATE TABLE branches (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL DEFAULT current_tenant() REFERENCES tenants,
    restaurant_id uuid NOT NULL,
    name text NOT NULL,
    address text NOT NULL,
    time_zone text NOT NULL DEFAULT 'Africa/Cairo',
    service_hours jsonb CHECK (service_hours IS NULL OR
        (jsonb_typeof(service_hours) = 'array' AND jsonb_array_length(service_hours) = 7)),
    deposit_piastres piastres NOT NULL DEFAULT 0,
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, restaurant_id) REFERENCES restaurants (tenant_id, id)
);
CREATE INDEX branches_by_tenant ON branches (tenant_id);

CREATE TABLE tables (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL DEFAULT current_tenant() REFERENCES tenants,
    branch_id uuid NOT NULL,
    label text NOT NULL,
    capacity smallint NOT NULL CHECK (capacity > 0),
    mood table_mood NOT NULL,
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, branch_id, label),
    FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id)
);
CREATE INDEX tables_by_tenant ON tables (tenant_id);

-- The sections a printed menu is divided into. Each branch keeps its own list, in
-- the order its menu is printed: a hotel's 21 pages do not divide the way a
-- two-page restaurant menu does, so the sections belong to the branch rather than
-- to the platform. `section` groups them for the guest app's navigation (food,
-- drinks, dessert) and `pdf_page` is where the section starts in the printed
-- menu, which is the first thing someone checking a price needs.
--
-- `slug` is the stable key a menu item points at. It is unique per branch, so the
-- same word ("salads") can name a section in two different restaurants.
CREATE TABLE menu_categories (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL DEFAULT current_tenant() REFERENCES tenants,
    branch_id uuid NOT NULL,
    slug text NOT NULL CHECK (slug ~ '^[a-z][a-z0-9-]*$'),
    name_ar text NOT NULL,
    name_en text NOT NULL,
    section text NOT NULL CHECK (section IN ('food', 'drinks', 'dessert')),
    sort_order smallint NOT NULL DEFAULT 0,
    pdf_page smallint CHECK (pdf_page IS NULL OR pdf_page > 0),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, branch_id, slug),
    FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id)
);
CREATE INDEX menu_categories_by_branch ON menu_categories (tenant_id, branch_id);

CREATE TABLE menu_items (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL DEFAULT current_tenant() REFERENCES tenants,
    branch_id uuid NOT NULL,
    name text NOT NULL,
    description text NOT NULL DEFAULT '',
    -- The hotel prints every item twice, in Arabic and in English. Both are stored
    -- so the guest app switches language without a second request, and so a price
    -- checked against the printed menu reads the same words the guest does.
    name_ar text NOT NULL DEFAULT '',
    description_ar text NOT NULL DEFAULT '',
    -- The printed section the item belongs to, as menu_categories.slug. It is a slug
    -- rather than a foreign key on purpose: a menu row written by a test or an
    -- integration that has no section yet must still insert, and renaming a section
    -- must not cascade through the menu. 'other' is the honest answer for such a row.
    category_slug text NOT NULL DEFAULT 'other' CHECK (category_slug ~ '^[a-z][a-z0-9-]*$'),
    -- The guest card shows a one-line tagline and a short story, in both languages.
    tagline_ar text NOT NULL DEFAULT '',
    tagline_en text NOT NULL DEFAULT '',
    story_ar text NOT NULL DEFAULT '',
    story_en text NOT NULL DEFAULT '',
    image_url text,
    -- Mood filters tag dishes, not only tables.
    mood_tags table_mood[] NOT NULL DEFAULT '{}',
    price_piastres piastres NOT NULL,
    -- A drink the hotel prices by size carries its second price here; the cheapest
    -- price is price_piastres and the dearest is this one. Neither is averaged,
    -- rounded or dropped, and the size choices in choice_groups carry both prices so
    -- the guest app can show the price of the size actually chosen.
    price_max_piastres piastres CHECK (price_max_piastres IS NULL OR price_max_piastres >= price_piastres),
    -- The choice groups the kitchen offers for one item: how a fish is cooked, which
    -- sauce, which size. An array of groups, each with a bilingual label and its
    -- choices, and a choice carries pricePiastres when picking it changes the price:
    --   [{"id","labelEn","labelAr","required",
    --     "choices":[{"id","labelEn","labelAr"}]}]
    -- An array, never null, so a one-price item stores '[]' and the guest app has no
    -- null to branch on.
    choice_groups jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(choice_groups) = 'array'),
    -- The operator's transcription of the printed menu flags the few items it could
    -- not read with certainty. They are seeded and flagged rather than dropped or
    -- guessed, and `review_note` says what the hotel still has to confirm.
    needs_review boolean NOT NULL DEFAULT false,
    review_note text,
    -- The page of the printed menu the item came from, for a price check.
    pdf_page smallint CHECK (pdf_page IS NULL OR pdf_page > 0),
    prep_minutes smallint NOT NULL DEFAULT 15 CHECK (prep_minutes BETWEEN 1 AND 240),
    available boolean NOT NULL DEFAULT true,
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id),
    -- A flagged item must say what needs confirming; an unflagged one must not.
    CHECK (NOT needs_review OR review_note IS NOT NULL)
);
CREATE INDEX menu_items_by_branch ON menu_items (tenant_id, branch_id, id);
CREATE INDEX menu_items_by_mood ON menu_items USING gin (mood_tags);
-- The guest app groups the menu by section, so the read is led by the section.
CREATE INDEX menu_items_by_category ON menu_items (tenant_id, branch_id, category_slug);

CREATE TABLE staff (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL DEFAULT current_tenant() REFERENCES tenants,
    branch_id uuid,
    identity_subject text NOT NULL,
    email text,
    password_hash text,
    role staff_role NOT NULL,
    enabled boolean NOT NULL DEFAULT true,
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, identity_subject),
    FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id),
    CHECK (branch_id IS NOT NULL OR role = 'owner')
);
CREATE INDEX staff_by_tenant ON staff (tenant_id);

-- Platform operators live outside every tenant: they are the only principals
-- allowed to read the cross-tenant audit view.
CREATE TABLE platform_admins (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    identity_subject text NOT NULL UNIQUE,
    email text,
    password_hash text,
    enabled boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT statement_timestamp()
);

-- Rotating refresh tokens: a token is single use, its replacement is recorded and
-- replaying a rotated token revokes the whole family.
CREATE TABLE refresh_tokens (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL DEFAULT current_tenant() REFERENCES tenants,
    staff_id uuid,
    platform_admin_id uuid REFERENCES platform_admins,
    token_hash bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
    issued_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    expires_at timestamptz NOT NULL,
    rotated_at timestamptz,
    revoked_at timestamptz,
    replaced_by uuid,
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, staff_id) REFERENCES staff (tenant_id, id),
    CHECK (num_nonnulls(staff_id, platform_admin_id) = 1)
);
CREATE INDEX refresh_tokens_by_tenant ON refresh_tokens (tenant_id);
CREATE INDEX refresh_tokens_live ON refresh_tokens (token_hash)
    WHERE revoked_at IS NULL AND rotated_at IS NULL;

-- Customer PII is never stored in the clear: `phone_hash` is a blind index used for
-- lookup and the three columns below are pgp_sym_encrypt ciphertext under the key
-- in `app.pii_key`, which the API sets per transaction from PII_KEY.
CREATE TABLE customers (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL DEFAULT current_tenant() REFERENCES tenants,
    phone_hash bytea NOT NULL CHECK (octet_length(phone_hash) = 32),
    phone_enc bytea NOT NULL,
    name_enc bytea,
    email_enc bytea,
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, phone_hash)
);
CREATE INDEX customers_by_tenant ON customers (tenant_id);

-- Decryption helper so every reader of customer PII goes through one definition.
CREATE FUNCTION decrypt_pii(ciphertext bytea) RETURNS text LANGUAGE sql STABLE AS $$
    SELECT CASE WHEN ciphertext IS NULL THEN NULL
                ELSE pgp_sym_decrypt(ciphertext, current_setting('app.pii_key')) END
$$;

-- Tenant-scoped keyed phone lookup. The key is provided by the caller's transaction.
CREATE FUNCTION phone_lookup(phone text, tenant uuid) RETURNS bytea LANGUAGE sql STABLE AS $$
    SELECT hmac('dinehub-phone-v1:' || tenant::text || ':' || phone,
                current_setting('app.pii_key'), 'sha256')
$$;

CREATE TABLE sessions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL DEFAULT current_tenant() REFERENCES tenants,
    token_hash bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
    customer_id uuid,
    staff_id uuid,
    platform_admin_id uuid REFERENCES platform_admins,
    expires_at timestamptz NOT NULL,
    revoked_at timestamptz,
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id),
    FOREIGN KEY (tenant_id, staff_id) REFERENCES staff (tenant_id, id),
    CONSTRAINT sessions_one_principal CHECK (num_nonnulls(customer_id, staff_id, platform_admin_id) = 1)
);
CREATE INDEX sessions_by_tenant ON sessions (tenant_id);

-- A reservation's `slot` length is a house rule, not a customer choice: Stage 11
-- removes the sitting-duration field from the booking form and the API fills the
-- end of the slot from its own default. `expires_at` is the search-step hold (15
-- minutes, the window in which the guest pays); `transfer_expires_at` is the
-- longer window in which a guest who chose a transfer deposit must claim it.
CREATE TABLE reservations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL DEFAULT current_tenant() REFERENCES tenants,
    table_id uuid NOT NULL,
    customer_id uuid,
    party_size smallint NOT NULL CHECK (party_size > 0),
    slot tstzrange NOT NULL CHECK (
        NOT isempty(slot) AND lower_inc(slot) AND NOT upper_inc(slot)
        AND NOT lower_inf(slot) AND NOT upper_inf(slot)
        AND isfinite(lower(slot)) AND isfinite(upper(slot))
    ),
    extended_until timestamptz CHECK (extended_until IS NULL OR extended_until > upper(slot)),
    released_at timestamptz,
    service_slot tstzrange GENERATED ALWAYS AS
        (tstzrange(lower(slot), COALESCE(extended_until, upper(slot)), '[)')) STORED,
    status reservation_status NOT NULL DEFAULT 'held',
    no_show boolean NOT NULL DEFAULT false,
    idempotency_key uuid NOT NULL,
    request_hash bytea NOT NULL CHECK (octet_length(request_hash) = 32),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    expires_at timestamptz NOT NULL,
    transfer_expires_at timestamptz,
    deposit_piastres piastres NOT NULL,
    active_position smallint,
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, idempotency_key),
    FOREIGN KEY (tenant_id, table_id) REFERENCES tables (tenant_id, id),
    FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id),
    CHECK (released_at IS NULL OR status IN ('seated','completed')),
    CHECK (NOT no_show OR status = 'cancelled'),
    CHECK (expires_at = created_at + interval '15 minutes'),
    CHECK (status <> 'awaiting_transfer' OR transfer_expires_at IS NOT NULL),
    CHECK (
        (status IN ('held', 'awaiting_transfer', 'awaiting_review', 'confirmed', 'seated')
         AND active_position IS NOT NULL AND active_position BETWEEN 1 AND 3)
        OR (status IN ('completed', 'cancelled', 'expired', 'rejected') AND active_position IS NULL)
    ),
    CONSTRAINT reservations_no_overlap
        EXCLUDE USING gist (tenant_id WITH =, table_id WITH =, service_slot WITH &&)
        WHERE (released_at IS NULL AND status IN ('held', 'awaiting_transfer', 'awaiting_review', 'confirmed', 'seated'))
);

-- Scheduled overlap and physical occupation have separate constraints.
CREATE UNIQUE INDEX reservations_unique_table_slot ON reservations (tenant_id, table_id, service_slot)
    WHERE released_at IS NULL AND status IN ('held', 'awaiting_transfer', 'awaiting_review', 'confirmed', 'seated');
CREATE UNIQUE INDEX reservations_one_occupant ON reservations (tenant_id, table_id)
    WHERE status = 'seated' AND released_at IS NULL;
CREATE UNIQUE INDEX reservations_max_three_active ON reservations (tenant_id, customer_id, active_position)
    WHERE status IN ('held', 'awaiting_transfer', 'awaiting_review', 'confirmed', 'seated');
CREATE INDEX reservations_hold_deadline ON reservations (tenant_id, expires_at, id) WHERE status = 'held';
CREATE INDEX reservations_transfer_deadline ON reservations (tenant_id, transfer_expires_at, id)
    WHERE status = 'awaiting_transfer';
CREATE INDEX reservations_by_customer ON reservations (tenant_id, customer_id, created_at DESC, id);
CREATE INDEX reservations_by_tenant ON reservations (tenant_id, id);

CREATE FUNCTION set_reservation_state() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    -- The transfer window is a house setting, not a client input: the trigger stamps
    -- it whenever a reservation enters `awaiting_transfer`, so no request body can
    -- widen or shorten it. `awaiting_review` has no deadline at all — the transition
    -- whitelist below lets only a reception decision leave it, so the background
    -- sweeper can never race the receptionist who has the claim open.
    window_minutes integer :=
        COALESCE(NULLIF(current_setting('app.transfer_window_minutes', true), ''), '30')::integer;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        -- table_id is deliberately not part of the immutable set: moving a seated
        -- party changes it, and the move rules below validate that change. Every
        -- other identity and quote field may never change after insert.
        IF ROW(NEW.id, NEW.tenant_id, NEW.customer_id, NEW.party_size, NEW.slot,
               NEW.idempotency_key, NEW.request_hash, NEW.created_at, NEW.expires_at,
               NEW.deposit_piastres)
           IS DISTINCT FROM
           ROW(OLD.id, OLD.tenant_id, OLD.customer_id, OLD.party_size, OLD.slot,
               OLD.idempotency_key, OLD.request_hash, OLD.created_at, OLD.expires_at,
               OLD.deposit_piastres) THEN
            RAISE EXCEPTION 'reservation identity and quote are immutable' USING ERRCODE = '23514';
        END IF;
        IF NEW.table_id IS DISTINCT FROM OLD.table_id AND NOT (
            OLD.status = 'seated' AND NEW.status = 'seated'
            AND EXISTS (
                SELECT 1 FROM tables src JOIN tables dst
                       ON dst.tenant_id = src.tenant_id AND dst.branch_id = src.branch_id
                WHERE src.tenant_id = OLD.tenant_id AND src.id = OLD.table_id
                  AND dst.id = NEW.table_id AND dst.capacity >= NEW.party_size
            )
        ) THEN
            RAISE EXCEPTION 'invalid table move' USING ERRCODE = '23514';
        END IF;
        IF OLD.status <> NEW.status AND NOT (
            (OLD.status = 'held' AND NEW.status IN ('awaiting_transfer', 'confirmed', 'cancelled', 'expired'))
            OR (OLD.status = 'awaiting_transfer' AND NEW.status IN ('awaiting_review', 'cancelled', 'expired'))
            OR (OLD.status = 'awaiting_review' AND NEW.status IN ('confirmed', 'rejected', 'cancelled'))
            OR (OLD.status = 'confirmed' AND NEW.status IN ('seated', 'cancelled'))
            OR (OLD.status = 'seated' AND NEW.status = 'completed')
        ) THEN
            RAISE EXCEPTION 'invalid reservation transition' USING ERRCODE = '23514';
        END IF;
        IF OLD.status = 'held' AND NEW.status = 'confirmed' AND clock_timestamp() >= OLD.expires_at THEN
            RAISE EXCEPTION 'reservation hold expired' USING ERRCODE = '23514';
        END IF;
        IF OLD.status = 'held' AND NEW.status = 'expired' AND clock_timestamp() < OLD.expires_at THEN
            RAISE EXCEPTION 'reservation hold has not expired' USING ERRCODE = '23514';
        END IF;
        IF OLD.status = 'awaiting_transfer' AND NEW.status = 'expired'
           AND clock_timestamp() < OLD.transfer_expires_at THEN
            RAISE EXCEPTION 'transfer window has not expired' USING ERRCODE = '23514';
        END IF;
        -- The transfer window is owned by the trigger, never by a client update.
        IF NEW.status = 'awaiting_transfer' AND OLD.status <> 'awaiting_transfer' THEN
            NEW.transfer_expires_at = clock_timestamp() + make_interval(mins => window_minutes);
        ELSE
            NEW.transfer_expires_at = OLD.transfer_expires_at;
        END IF;
        NEW.active_position = CASE
            WHEN NEW.status IN ('held', 'awaiting_transfer', 'awaiting_review', 'confirmed', 'seated')
            THEN OLD.active_position ELSE NULL END;
        RETURN NEW;
    END IF;

    NEW.created_at = clock_timestamp();
    NEW.expires_at = NEW.created_at + interval '15 minutes';
    NEW.transfer_expires_at = NULL;
    IF NEW.customer_id IS NULL THEN
        IF NEW.status <> 'seated' OR NEW.deposit_piastres <> 0 THEN
            RAISE EXCEPTION 'walk-ins must be seated with no deposit' USING ERRCODE = '23514';
        END IF;
        NEW.active_position = 1;
        RETURN NEW;
    END IF;
    IF NEW.status <> 'held' THEN
        RAISE EXCEPTION 'new reservations must be held' USING ERRCODE = '23514';
    END IF;
    -- Serialize allocation per customer. The unique index also guards concurrent snapshots.
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.tenant_id::text || ':' || NEW.customer_id::text, 0));
    SELECT position INTO NEW.active_position
    FROM generate_series(1, 3) AS positions(position)
    WHERE NOT EXISTS (
        SELECT 1 FROM reservations
        WHERE tenant_id = NEW.tenant_id
          AND customer_id = NEW.customer_id
          AND status IN ('held', 'awaiting_transfer', 'awaiting_review', 'confirmed', 'seated')
          AND active_position = positions.position
    )
    ORDER BY position LIMIT 1;

    IF NEW.active_position IS NULL THEN
        RAISE EXCEPTION 'maximum active reservations reached'
            USING ERRCODE = '23514', CONSTRAINT = 'reservations_max_three_active';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER reservations_state
    BEFORE INSERT OR UPDATE ON reservations
    FOR EACH ROW EXECUTE FUNCTION set_reservation_state();

-- A staff action carries its own idempotency key so a retried no-show or move
-- replays instead of double-posting.
CREATE TABLE reservation_staff_actions (
    id uuid NOT NULL,
    idempotency_key uuid NOT NULL,
    request_hash bytea NOT NULL CHECK (octet_length(request_hash) = 32),
    tenant_id uuid NOT NULL DEFAULT current_tenant() REFERENCES tenants,
    PRIMARY KEY (tenant_id, idempotency_key),
    FOREIGN KEY (tenant_id, id) REFERENCES reservations (tenant_id, id)
);
CREATE INDEX reservation_staff_actions_by_tenant ON reservation_staff_actions (tenant_id);

CREATE TABLE orders (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL DEFAULT current_tenant() REFERENCES tenants,
    reservation_id uuid NOT NULL,
    status order_status NOT NULL DEFAULT 'placed',
    idempotency_key uuid NOT NULL,
    request_hash bytea NOT NULL CHECK (octet_length(request_hash) = 32),
    total_piastres piastres NOT NULL,
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    release_at timestamptz NOT NULL,
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, idempotency_key),
    FOREIGN KEY (tenant_id, reservation_id) REFERENCES reservations (tenant_id, id)
);
CREATE INDEX orders_by_reservation ON orders (tenant_id, reservation_id, created_at, id);
CREATE INDEX orders_kitchen_release ON orders (tenant_id, release_at, id) WHERE status = 'placed';

CREATE TABLE order_items (
    tenant_id uuid NOT NULL DEFAULT current_tenant() REFERENCES tenants,
    order_id uuid NOT NULL,
    menu_item_id uuid NOT NULL,
    item_name text NOT NULL,
    quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 99),
    unit_price_piastres piastres NOT NULL,
    line_total_piastres piastres GENERATED ALWAYS AS (quantity * unit_price_piastres) STORED,
    prep_minutes smallint NOT NULL DEFAULT 15 CHECK (prep_minutes > 0),
    status order_status NOT NULL DEFAULT 'placed' CHECK (status IN ('placed', 'preparing', 'ready')),
    prep_started_at timestamptz,
    PRIMARY KEY (order_id, menu_item_id),
    FOREIGN KEY (tenant_id, order_id) REFERENCES orders (tenant_id, id),
    FOREIGN KEY (tenant_id, menu_item_id) REFERENCES menu_items (tenant_id, id)
);
-- 0005_order_variants.sql
ALTER TABLE menu_items ADD COLUMN sold_out_until timestamptz;
ALTER TABLE order_items
    ADD COLUMN line_id uuid NOT NULL DEFAULT gen_random_uuid(),
    ADD COLUMN item_name_ar text,
    ADD COLUMN selected_options jsonb NOT NULL DEFAULT '[]' CHECK(jsonb_typeof(selected_options)='array'),
    ADD COLUMN additional_piastres piastres NOT NULL DEFAULT 0,
    ADD COLUMN notes text CHECK(length(notes)<=500),
    DROP CONSTRAINT order_items_pkey,
    ADD PRIMARY KEY(order_id,line_id);
CREATE INDEX order_item_lookup ON order_items(tenant_id,order_id,menu_item_id);

CREATE FUNCTION preserve_line_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF ROW(NEW.tenant_id,NEW.order_id,NEW.line_id,NEW.menu_item_id,NEW.item_name,NEW.item_name_ar,
           NEW.quantity,NEW.unit_price_piastres,NEW.additional_piastres,NEW.selected_options,NEW.notes,NEW.prep_minutes)
       IS DISTINCT FROM
       ROW(OLD.tenant_id,OLD.order_id,OLD.line_id,OLD.menu_item_id,OLD.item_name,OLD.item_name_ar,
           OLD.quantity,OLD.unit_price_piastres,OLD.additional_piastres,OLD.selected_options,OLD.notes,OLD.prep_minutes)
    THEN
        RAISE EXCEPTION 'Order snapshots are immutable' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER immutable_line BEFORE UPDATE ON order_items FOR EACH ROW EXECUTE FUNCTION preserve_line_snapshot();

CREATE INDEX order_items_by_tenant ON order_items (tenant_id);

CREATE TABLE payments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL DEFAULT current_tenant() REFERENCES tenants,
    reservation_id uuid NOT NULL,
    purpose text NOT NULL CHECK (purpose IN ('deposit', 'balance')),
    method payment_method NOT NULL,
    status payment_status NOT NULL DEFAULT 'pending',
    amount_piastres piastres NOT NULL CHECK (amount_piastres > 0),
    refunded_piastres piastres NOT NULL DEFAULT 0,
    provider_reference text,
    checkout_url text,
    idempotency_key uuid NOT NULL,
    request_hash bytea NOT NULL CHECK (octet_length(request_hash) = 32),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, idempotency_key),
    UNIQUE (tenant_id, provider_reference),
    FOREIGN KEY (tenant_id, reservation_id) REFERENCES reservations (tenant_id, id),
    CHECK (
        (status = 'refunded' AND refunded_piastres = amount_piastres)
        OR (status = 'paid' AND refunded_piastres < amount_piastres)
        OR (status IN ('pending', 'failed', 'voided') AND refunded_piastres = 0)
    )
);
CREATE UNIQUE INDEX payments_one_live_per_purpose ON payments (tenant_id, reservation_id, purpose)
    WHERE status IN ('pending', 'paid');
CREATE INDEX payments_by_tenant ON payments (tenant_id, id);

-- Where a tenant wants a transfer deposit sent: one row per method it accepts.
-- The guest app renders the label, the number (or InstaPay address) and the QR, and
-- the customer pays from their own bank or wallet app — nothing is captured here.
CREATE TABLE deposit_methods (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL DEFAULT current_tenant() REFERENCES tenants,
    method deposit_method NOT NULL,
    account_label text NOT NULL CHECK (length(btrim(account_label)) > 0),
    account_number text CHECK (account_number IS NULL OR account_number ~ '^[0-9]{6,32}$'),
    instapay_address text CHECK (instapay_address IS NULL OR instapay_address ~ '^[^@[:space:]]+@[^@[:space:]]+$'),
    qr_image_url text NOT NULL CHECK (qr_image_url ~ '^(https?://|/)'),
    active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, method),
    CHECK (CASE WHEN method = 'instapay' THEN instapay_address IS NOT NULL
                ELSE account_number IS NOT NULL END)
);
CREATE INDEX deposit_methods_by_tenant ON deposit_methods (tenant_id, id);

-- One customer claim per reservation: the receipt the guest uploaded and the
-- reference their bank gave them. Reception confirms it (the reservation becomes
-- `confirmed`) or rejects it with a reason (the reservation becomes `rejected` and
-- the table is released). Nothing on the customer side can move this to confirmed.
CREATE TABLE deposit_transfers (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL DEFAULT current_tenant() REFERENCES tenants,
    reservation_id uuid NOT NULL,
    payment_id uuid NOT NULL,
    method deposit_method NOT NULL,
    account_label text NOT NULL,
    account_number text,
    instapay_address text,
    amount_piastres piastres NOT NULL CHECK (amount_piastres > 0),
    transfer_reference_enc bytea NOT NULL,
    receipt_url_enc bytea,
    receipt_image_enc bytea,
    receipt_closed_at timestamptz,
    receipt_content_type text CHECK (receipt_content_type IS NULL
        OR receipt_content_type IN ('image/png', 'image/jpeg', 'image/webp')),
    status transfer_status NOT NULL DEFAULT 'awaiting_review',
    submitted_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    reviewed_at timestamptz,
    reviewed_by uuid,
    rejection_reason text,
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, reservation_id),
    FOREIGN KEY (tenant_id, reservation_id) REFERENCES reservations (tenant_id, id),
    FOREIGN KEY (tenant_id, payment_id) REFERENCES payments (tenant_id, id),
    FOREIGN KEY (tenant_id, reviewed_by) REFERENCES staff (tenant_id, id),
    CONSTRAINT review_requires_receipt CHECK (
        status <> 'awaiting_review' OR receipt_url_enc IS NOT NULL OR receipt_image_enc IS NOT NULL
    ),
    CONSTRAINT receipt_type_requires_image CHECK (receipt_content_type IS NULL OR receipt_image_enc IS NOT NULL),
    -- A decided claim always names its reviewer; a pending or expired one never does.
    CHECK ((status IN ('confirmed', 'rejected')) = (reviewed_at IS NOT NULL)),
    CHECK ((status = 'rejected') = (rejection_reason IS NOT NULL))
);
CREATE INDEX deposit_transfers_by_tenant ON deposit_transfers (tenant_id, id);
CREATE INDEX deposit_transfers_review ON deposit_transfers (tenant_id, status, submitted_at, id);

-- Wallet adapter bookkeeping, tenant-owned like everything else.
CREATE TABLE wallet_events (
    id text NOT NULL,
    payload_hash bytea NOT NULL,
    tenant_id uuid NOT NULL DEFAULT current_tenant() REFERENCES tenants,
    PRIMARY KEY (tenant_id, id)
);
CREATE INDEX wallet_events_by_tenant ON wallet_events (tenant_id);

CREATE TABLE wallet_actions (
    payment_id uuid NOT NULL,
    action text NOT NULL CHECK (action IN ('create','refund','reconcile','void')),
    amount_piastres piastres NOT NULL,
    due_at timestamptz NOT NULL DEFAULT now(),
    tenant_id uuid NOT NULL DEFAULT current_tenant() REFERENCES tenants,
    PRIMARY KEY (payment_id, action),
    FOREIGN KEY (tenant_id, payment_id) REFERENCES payments (tenant_id, id)
);
CREATE INDEX wallet_actions_by_tenant ON wallet_actions (tenant_id);

-- A cashier's shift decides whether that person may hand money back.
CREATE TABLE shifts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL DEFAULT current_tenant() REFERENCES tenants,
    branch_id uuid NOT NULL,
    staff_id uuid NOT NULL,
    opened_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    closed_at timestamptz,
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id),
    FOREIGN KEY (tenant_id, staff_id) REFERENCES staff (tenant_id, id)
);
CREATE UNIQUE INDEX shifts_one_open_per_staff ON shifts (tenant_id, staff_id) WHERE closed_at IS NULL;
CREATE INDEX shifts_by_tenant ON shifts (tenant_id);

-- Append-only history. Every denial and every cross-tenant attempt is written here,
-- so every row names the tenant it was recorded for.
CREATE TABLE audit_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES tenants,
    actor_id uuid,
    role app_role NOT NULL,
    ip inet,
    action text NOT NULL,
    object jsonb NOT NULL DEFAULT '{}'::jsonb,
    result text NOT NULL CHECK (result IN ('allow', 'deny')),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
CREATE INDEX audit_events_by_tenant ON audit_events (tenant_id, created_at DESC, id);
CREATE INDEX audit_events_denials ON audit_events (created_at DESC, id) WHERE result = 'deny';

CREATE FUNCTION audit_events_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'audit_events is append-only' USING ERRCODE = '42501';
END;
$$;
CREATE TRIGGER audit_events_no_update BEFORE UPDATE OR DELETE ON audit_events
    FOR EACH STATEMENT EXECUTE FUNCTION audit_events_append_only();

-- Row Level Security: every tenant-owned table answers only for app.tenant_id.
DO $$
DECLARE owned text;
BEGIN
    FOREACH owned IN ARRAY ARRAY[
        'restaurants', 'branches', 'tables', 'menu_categories', 'menu_items', 'staff', 'sessions',
        'refresh_tokens', 'customers', 'reservations', 'orders', 'order_items',
        'payments', 'deposit_methods', 'deposit_transfers',
        'wallet_events', 'wallet_actions', 'reservation_staff_actions',
        'shifts', 'tenant_theme', 'audit_events'
    ] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', owned);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', owned);
        EXECUTE format($policy$
            CREATE POLICY tenant_isolation ON %I
            USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
            WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
        $policy$, owned);
    END LOOP;
END $$;

-- A platform operator reads across tenants only when the request explicitly says so.
-- Inserts stay bound by `tenant_isolation` alone: a permissive insert policy would
-- OR away the tenant check and let one tenant write into another's history.
CREATE POLICY audit_events_platform_read ON audit_events FOR SELECT
    USING (current_setting('app.platform', true) = 'on');

GRANT USAGE ON SCHEMA public TO dinehub_app, dinehub_migrator;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO dinehub_app;
CREATE TABLE IF NOT EXISTS directory_profiles (
    tenant_id uuid PRIMARY KEY REFERENCES tenants,
    branch_id uuid NOT NULL,
    published boolean NOT NULL DEFAULT false,
    accepting_reservations boolean NOT NULL DEFAULT false,
    profile jsonb NOT NULL CHECK (jsonb_typeof(profile)='object'),
    FOREIGN KEY (tenant_id,branch_id) REFERENCES branches(tenant_id,id)
);
ALTER TABLE directory_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE directory_profiles FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON directory_profiles;
CREATE POLICY tenant_isolation ON directory_profiles
    USING (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
    WITH CHECK (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);
REVOKE ALL ON directory_profiles FROM dinehub_app;
GRANT SELECT ON directory_profiles TO dinehub_app;
GRANT SELECT ON tenants, platform_admins TO dinehub_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO dinehub_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO dinehub_app;
-- Audit history is append-only for the application role too.
REVOKE UPDATE, DELETE ON audit_events FROM dinehub_app;
-- 0004_management.sql
ALTER TABLE staff ADD COLUMN auth_version integer NOT NULL DEFAULT 0,
    ADD COLUMN invite_digest bytea, ADD COLUMN invite_until timestamptz;
CREATE UNIQUE INDEX staff_invite_token ON staff(invite_digest) WHERE invite_digest IS NOT NULL;
ALTER TABLE branches ADD COLUMN paused_until timestamptz;
CREATE FUNCTION manage_directory(actor uuid, branch uuid, details jsonb, publish boolean, accepting boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
    IF publish IS NOT NULL THEN
        IF current_setting('app.platform',true) IS DISTINCT FROM 'on' OR
           NOT EXISTS(SELECT FROM platform_admins WHERE id=actor AND enabled) THEN
            RAISE insufficient_privilege;
        END IF;
        UPDATE directory_profiles SET published=publish WHERE branch_id=branch;
    ELSIF details IS NOT NULL THEN
        IF NOT EXISTS(SELECT FROM staff WHERE id=actor AND enabled AND role='owner') THEN
            RAISE insufficient_privilege;
        END IF;
        INSERT INTO directory_profiles(tenant_id,branch_id,profile) VALUES(current_tenant(),branch,details)
        ON CONFLICT(tenant_id) DO UPDATE SET profile=excluded.profile,branch_id=excluded.branch_id,published=false;
    ELSE
        IF NOT EXISTS(SELECT FROM staff WHERE id=actor AND enabled AND
            (role='owner' OR (role='manager' AND branch_id=branch))) THEN
            RAISE insufficient_privilege;
        END IF;
        UPDATE directory_profiles SET accepting_reservations=accepting WHERE branch_id=branch;
    END IF;
END $$;
REVOKE ALL ON FUNCTION manage_directory(uuid,uuid,jsonb,boolean,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION manage_directory(uuid,uuid,jsonb,boolean,boolean) TO dinehub_app;

ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO dinehub_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO dinehub_app;

CREATE TABLE IF NOT EXISTS customer_accounts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    phone_digest bytea UNIQUE CHECK (octet_length(phone_digest)=32),
    phone_enc bytea,
    name_enc bytea,
    locale text NOT NULL DEFAULT 'ar' CHECK (locale IN ('ar','en')),
    created_at timestamptz NOT NULL DEFAULT now(),
    deleted_at timestamptz,
    CHECK ((deleted_at IS NULL AND phone_enc IS NOT NULL AND phone_digest IS NOT NULL)
        OR (deleted_at IS NOT NULL AND phone_enc IS NULL AND phone_digest IS NULL AND name_enc IS NULL))
);
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS phone_verified_at timestamptz;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS account_id uuid REFERENCES customer_accounts,
    ADD COLUMN IF NOT EXISTS verified_at timestamptz,
    ADD COLUMN IF NOT EXISTS erased_at timestamptz,
    ALTER COLUMN phone_enc DROP NOT NULL;
DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='customers'::regclass AND conname='customer_erasure') THEN
        ALTER TABLE customers ADD CONSTRAINT customer_erasure CHECK (
            (erased_at IS NULL AND phone_enc IS NOT NULL AND (account_id IS NULL OR verified_at IS NOT NULL))
            OR (erased_at IS NOT NULL AND phone_enc IS NULL AND name_enc IS NULL AND email_enc IS NULL
                AND verified_at IS NULL AND account_id IS NULL));
    END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS customers_account ON customers(tenant_id,account_id) WHERE account_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS customer_favorites (
    account_id uuid REFERENCES customer_accounts,
    restaurant_id uuid REFERENCES restaurants,
    PRIMARY KEY(account_id,restaurant_id)
);
ALTER TABLE customer_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE customer_accounts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS account_owner ON customer_accounts;
CREATE POLICY account_owner ON customer_accounts
    USING (id=NULLIF(current_setting('app.account_id',true),'')::uuid
        OR phone_digest=decode(NULLIF(current_setting('app.account_digest',true),''),'hex'));
ALTER TABLE customer_favorites ENABLE ROW LEVEL SECURITY;
ALTER TABLE customer_favorites FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS favorite_owner ON customer_favorites;
CREATE POLICY favorite_owner ON customer_favorites
    USING (account_id=NULLIF(current_setting('app.account_id',true),'')::uuid);
GRANT SELECT, INSERT, UPDATE ON customer_accounts TO dinehub_app;
GRANT SELECT, INSERT, DELETE ON customer_favorites TO dinehub_app;
REVOKE DELETE ON customer_accounts FROM dinehub_app;

-- 0003_onboarding.sql
CREATE TABLE onboarding_drafts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    slug tenant_slug UNIQUE NOT NULL,
    created_by uuid NOT NULL REFERENCES platform_admins,
    revision integer NOT NULL DEFAULT 1,
    state text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','pending_review','approved','active','suspended','rejected')),
    payload jsonb NOT NULL DEFAULT '{}',
    destination_approved boolean NOT NULL DEFAULT false,
    venue uuid UNIQUE REFERENCES tenants,
    created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE onboarding_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE onboarding_drafts FORCE ROW LEVEL SECURITY;
CREATE POLICY platform_only ON onboarding_drafts USING (current_setting('app.platform',true)='on');
REVOKE ALL ON onboarding_drafts FROM PUBLIC,dinehub_app;
GRANT SELECT,INSERT,UPDATE ON onboarding_drafts TO dinehub_app;
ALTER TABLE branches ADD COLUMN booking_minutes smallint CHECK(booking_minutes BETWEEN 15 AND 480),
    ADD COLUMN booking_capacity integer CHECK(booking_capacity>0),
    ADD COLUMN closures jsonb NOT NULL DEFAULT '[]',
    ADD COLUMN cancellation_notice_minutes integer NOT NULL DEFAULT 0 CHECK(cancellation_notice_minutes>=0);
ALTER TABLE staff ADD COLUMN activation_digest bytea,
    ADD COLUMN activation_expires timestamptz;
CREATE UNIQUE INDEX activation_once ON staff(activation_digest) WHERE activation_digest IS NOT NULL;

-- The caller has no direct tenant DML. Only provision a locked approved draft.
CREATE FUNCTION onboard_transition(draft uuid, operator_id uuid, target text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE d onboarding_drafts; venue_id uuid; restaurant uuid; branch uuid;
BEGIN
    IF current_setting('app.platform',true) IS DISTINCT FROM 'on'
       OR NOT EXISTS(SELECT FROM platform_admins WHERE id=operator_id AND enabled) THEN
        RAISE insufficient_privilege;
    END IF;
    SELECT * INTO STRICT d FROM onboarding_drafts WHERE id=draft FOR UPDATE;
    IF d.state='approved' AND target='active' AND d.destination_approved THEN
        INSERT INTO tenants(slug,name) VALUES(d.slug,d.payload#>>'{profile,name,ar}') RETURNING id INTO venue_id;
        PERFORM set_config('app.tenant_id',venue_id::text,true);
        INSERT INTO restaurants(name) VALUES(d.payload#>>'{profile,name,ar}') RETURNING id INTO restaurant;
        INSERT INTO branches(restaurant_id,name,address,time_zone,service_hours,deposit_piastres,
                             booking_minutes,booking_capacity,closures,cancellation_notice_minutes)
        VALUES(restaurant,d.payload->>'branchName',d.payload->>'branchAddress',d.payload->>'timeZone',
               d.payload#>'{serviceHours,days}',(d.payload->>'depositPiastres')::bigint,
               (d.payload->>'durationMinutes')::int,(d.payload->>'capacity')::int,d.payload->'closures',
               (d.payload->>'cancellationNoticeMinutes')::int) RETURNING id INTO branch;
        INSERT INTO directory_profiles(tenant_id,branch_id,profile,published,accepting_reservations)
        VALUES(venue_id,branch,d.payload->'profile',true,true);
    ELSIF (d.state='active' AND target='suspended') OR (d.state='suspended' AND target='active') THEN
        venue_id := d.venue;
        UPDATE tenants SET status=target::tenant_status WHERE id=venue_id;
        PERFORM set_config('app.tenant_id',venue_id::text,true);
    ELSE
        RAISE invalid_parameter_value;
    END IF;
    RETURN venue_id;
END $$;
REVOKE ALL ON FUNCTION onboard_transition(uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION onboard_transition(uuid,uuid,text) TO dinehub_app;
CREATE TABLE IF NOT EXISTS email_members (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email_digest bytea NOT NULL UNIQUE,
 password_hash text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS email_members_created ON email_members(created_at DESC);
ALTER TABLE email_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE email_members FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS email_members_platform ON email_members;
CREATE POLICY email_members_platform ON email_members USING (current_setting('app.platform',true)='on');
GRANT SELECT, INSERT ON email_members TO dinehub_app;
ALTER TABLE email_members ADD COLUMN IF NOT EXISTS confirmed_at timestamptz,
 ADD COLUMN IF NOT EXISTS version bigint NOT NULL DEFAULT 1,
 ADD COLUMN IF NOT EXISTS account_id uuid UNIQUE REFERENCES customer_accounts(id);
GRANT DELETE ON email_members TO dinehub_app;
GRANT UPDATE (password_hash,confirmed_at,version,account_id) ON email_members TO dinehub_app;
COMMIT;
