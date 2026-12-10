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
CREATE TYPE reservation_status AS ENUM ('pending', 'confirmed', 'seated', 'completed', 'cancelled', 'expired');
CREATE TYPE order_status AS ENUM ('placed', 'preparing', 'ready', 'served', 'cancelled');
-- Roles that belong to one tenant's staff roster.
CREATE TYPE staff_role AS ENUM ('owner', 'manager', 'reception', 'kitchen');
-- Every principal the platform can authenticate, including platform operators
-- and the signup-free guest.
CREATE TYPE app_role AS ENUM ('platform_admin', 'owner', 'manager', 'reception', 'kitchen', 'customer');
CREATE TYPE payment_method AS ENUM ('cash', 'wallet');
CREATE TYPE payment_status AS ENUM ('pending', 'paid', 'failed', 'voided', 'refunded');
CREATE DOMAIN phone_e164 AS text CHECK (VALUE ~ '^[+][1-9][0-9]{7,14}$');
CREATE DOMAIN piastres AS bigint CHECK (VALUE BETWEEN 0 AND 9007199254740991);
CREATE DOMAIN hex_colour AS text CHECK (VALUE ~ '^#[0-9a-f]{6}$');
CREATE DOMAIN tenant_slug AS text CHECK (VALUE ~ '^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])?$');

-- Two database roles keep tenancy enforceable. `dinehub_migrator` owns the schema
-- and runs migrations; `dinehub_app` is the only role a tenant request ever runs
-- as. The application role is never a superuser and never holds BYPASSRLS, so the
-- row level policies below always apply to it.
--
-- Let the connecting role assume both, which is what the API does per request.
DO $$
BEGIN
    EXECUTE format('GRANT dinehub_app TO %I', current_user);
    EXECUTE format('GRANT dinehub_migrator TO %I', current_user);
EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'role membership grant skipped: %', SQLERRM;
END $$;

CREATE TABLE tenants (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    slug tenant_slug NOT NULL UNIQUE,
    name text NOT NULL,
    status tenant_status NOT NULL DEFAULT 'active',
    created_at timestamptz NOT NULL DEFAULT statement_timestamp()
);

-- The palette the guest app and the staff dashboard publish as CSS variables.
-- A tenant without a row here falls back to the default theme in the clients.
-- `primary` is a reserved word in SQL, so the column is always quoted.
CREATE TABLE tenant_theme (
    tenant_id uuid PRIMARY KEY REFERENCES tenants,
    logo_url text,
    "primary" hex_colour NOT NULL,
    secondary hex_colour NOT NULL,
    accent hex_colour NOT NULL,
    bg hex_colour NOT NULL,
    surface hex_colour NOT NULL,
    text hex_colour NOT NULL,
    font_ar text NOT NULL,
    font_en text NOT NULL,
    radius smallint NOT NULL CHECK (radius BETWEEN 0 AND 32)
);

-- The single tenant every pre-Stage-10 row is backfilled into. It is built from
-- the restaurant data that shipped before multi-tenancy.
INSERT INTO tenants (id, slug, name)
VALUES ('10000000-0000-4000-8000-000000000001', 'nile-table', 'Nile Table');
INSERT INTO tenant_theme (tenant_id, logo_url, "primary", secondary, accent, bg, surface, text, font_ar, font_en, radius)
VALUES ('10000000-0000-4000-8000-000000000001', '/nile-table.svg', '#245344', '#0b6754', '#c9a227',
        '#f8f3ea', '#fffcf6', '#212a24', 'Noto Sans Arabic', 'Noto Sans', 18);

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

CREATE TABLE menu_items (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL DEFAULT current_tenant() REFERENCES tenants,
    branch_id uuid NOT NULL,
    name text NOT NULL,
    description text NOT NULL DEFAULT '',
    -- The guest card shows a one-line tagline and a short story, in both languages.
    tagline_ar text NOT NULL DEFAULT '',
    tagline_en text NOT NULL DEFAULT '',
    story_ar text NOT NULL DEFAULT '',
    story_en text NOT NULL DEFAULT '',
    image_url text,
    -- Mood filters tag dishes, not only tables.
    mood_tags table_mood[] NOT NULL DEFAULT '{}',
    price_piastres piastres NOT NULL,
    prep_minutes smallint NOT NULL DEFAULT 15 CHECK (prep_minutes BETWEEN 1 AND 240),
    available boolean NOT NULL DEFAULT true,
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id)
);
CREATE INDEX menu_items_by_branch ON menu_items (tenant_id, branch_id, id);
CREATE INDEX menu_items_by_mood ON menu_items USING gin (mood_tags);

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

CREATE TABLE sessions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL DEFAULT current_tenant() REFERENCES tenants,
    token_hash bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
    customer_phone phone_e164,
    staff_id uuid,
    platform_admin_id uuid REFERENCES platform_admins,
    expires_at timestamptz NOT NULL,
    revoked_at timestamptz,
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, staff_id) REFERENCES staff (tenant_id, id),
    CHECK (num_nonnulls(customer_phone, staff_id, platform_admin_id) = 1)
);
CREATE INDEX sessions_by_tenant ON sessions (tenant_id);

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
    status reservation_status NOT NULL DEFAULT 'pending',
    no_show boolean NOT NULL DEFAULT false,
    idempotency_key uuid NOT NULL,
    request_hash bytea NOT NULL CHECK (octet_length(request_hash) = 32),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    expires_at timestamptz NOT NULL,
    deposit_piastres piastres NOT NULL,
    active_position smallint,
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, idempotency_key),
    FOREIGN KEY (tenant_id, table_id) REFERENCES tables (tenant_id, id),
    FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id),
    CHECK (NOT no_show OR status = 'cancelled'),
    CHECK (expires_at = created_at + interval '15 minutes'),
    CHECK (
        (status IN ('pending', 'confirmed', 'seated')
         AND active_position IS NOT NULL AND active_position BETWEEN 1 AND 3)
        OR (status IN ('completed', 'cancelled', 'expired') AND active_position IS NULL)
    ),
    CONSTRAINT reservations_no_overlap
        EXCLUDE USING gist (tenant_id WITH =, table_id WITH =, slot WITH &&)
        WHERE (status IN ('pending', 'confirmed', 'seated'))
);

-- Terminal records retain their historical slot and release both booking indexes.
CREATE UNIQUE INDEX reservations_unique_table_slot ON reservations (tenant_id, table_id, slot)
    WHERE status IN ('pending', 'confirmed', 'seated');
CREATE UNIQUE INDEX reservations_max_three_active ON reservations (tenant_id, customer_id, active_position)
    WHERE status IN ('pending', 'confirmed', 'seated');
CREATE INDEX reservations_pending_deadline ON reservations (tenant_id, expires_at, id) WHERE status = 'pending';
CREATE INDEX reservations_by_customer ON reservations (tenant_id, customer_id, created_at DESC, id);
CREATE INDEX reservations_by_tenant ON reservations (tenant_id, id);

CREATE FUNCTION set_reservation_state() RETURNS trigger LANGUAGE plpgsql AS $$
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
            (OLD.status = 'pending' AND NEW.status IN ('confirmed', 'cancelled', 'expired'))
            OR (OLD.status = 'confirmed' AND NEW.status IN ('seated', 'cancelled'))
            OR (OLD.status = 'seated' AND NEW.status = 'completed')
        ) THEN
            RAISE EXCEPTION 'invalid reservation transition' USING ERRCODE = '23514';
        END IF;
        IF OLD.status = 'pending' AND NEW.status = 'confirmed' AND clock_timestamp() >= OLD.expires_at THEN
            RAISE EXCEPTION 'reservation hold expired' USING ERRCODE = '23514';
        END IF;
        IF OLD.status = 'pending' AND NEW.status = 'expired' AND clock_timestamp() < OLD.expires_at THEN
            RAISE EXCEPTION 'reservation hold has not expired' USING ERRCODE = '23514';
        END IF;
        NEW.active_position = CASE WHEN NEW.status IN ('pending', 'confirmed', 'seated')
                                   THEN OLD.active_position ELSE NULL END;
        RETURN NEW;
    END IF;

    NEW.created_at = clock_timestamp();
    NEW.expires_at = NEW.created_at + interval '15 minutes';
    IF NEW.customer_id IS NULL THEN
        IF NEW.status <> 'seated' OR NEW.deposit_piastres <> 0 THEN
            RAISE EXCEPTION 'walk-ins must be seated with no deposit' USING ERRCODE = '23514';
        END IF;
        NEW.active_position = 1;
        RETURN NEW;
    END IF;
    IF NEW.status <> 'pending' THEN
        RAISE EXCEPTION 'new reservations must be pending' USING ERRCODE = '23514';
    END IF;
    -- Serialize allocation per customer. The unique index also guards concurrent snapshots.
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.tenant_id::text || ':' || NEW.customer_id::text, 0));
    SELECT position INTO NEW.active_position
    FROM generate_series(1, 3) AS positions(position)
    WHERE NOT EXISTS (
        SELECT 1 FROM reservations
        WHERE tenant_id = NEW.tenant_id
          AND customer_id = NEW.customer_id
          AND status IN ('pending', 'confirmed', 'seated')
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
    idempotency_key uuid PRIMARY KEY,
    request_hash bytea NOT NULL CHECK (octet_length(request_hash) = 32),
    tenant_id uuid NOT NULL DEFAULT current_tenant() REFERENCES tenants,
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

-- Wallet adapter bookkeeping, tenant-owned like everything else.
CREATE TABLE wallet_events (
    id text PRIMARY KEY,
    payload_hash bytea NOT NULL,
    tenant_id uuid NOT NULL DEFAULT current_tenant() REFERENCES tenants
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
        'restaurants', 'branches', 'tables', 'menu_items', 'staff', 'sessions',
        'refresh_tokens', 'customers', 'reservations', 'orders', 'order_items',
        'payments', 'wallet_events', 'wallet_actions', 'reservation_staff_actions',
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
GRANT SELECT ON tenants, platform_admins TO dinehub_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO dinehub_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO dinehub_app;
-- Audit history is append-only for the application role too.
REVOKE UPDATE, DELETE ON audit_events FROM dinehub_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO dinehub_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO dinehub_app;

COMMIT;
