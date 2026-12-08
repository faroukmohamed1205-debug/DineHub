BEGIN;
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TYPE table_mood AS ENUM ('quiet', 'family', 'friends', 'window', 'study');
CREATE TYPE reservation_status AS ENUM ('pending', 'confirmed', 'seated', 'completed', 'cancelled', 'expired');
CREATE TYPE order_status AS ENUM ('placed', 'preparing', 'ready', 'served', 'cancelled');
CREATE TYPE staff_role AS ENUM ('manager', 'reception', 'kitchen');
CREATE TYPE payment_method AS ENUM ('cash', 'wallet');
CREATE TYPE payment_status AS ENUM ('pending', 'paid', 'failed', 'voided', 'refunded');
CREATE DOMAIN phone_e164 AS text CHECK (VALUE ~ '^[+][1-9][0-9]{7,14}$');
CREATE DOMAIN piastres AS bigint CHECK (VALUE BETWEEN 0 AND 9007199254740991);

CREATE TABLE restaurants (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL
);

CREATE TABLE branches (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    restaurant_id uuid NOT NULL REFERENCES restaurants,
    name text NOT NULL,
    address text NOT NULL,
    time_zone text NOT NULL DEFAULT 'Africa/Cairo',
    deposit_piastres piastres NOT NULL DEFAULT 0
);

CREATE TABLE tables (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    branch_id uuid NOT NULL REFERENCES branches,
    label text NOT NULL,
    capacity smallint NOT NULL CHECK (capacity > 0),
    mood table_mood NOT NULL,
    UNIQUE (branch_id, label)
);

CREATE TABLE menu_items (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    branch_id uuid NOT NULL REFERENCES branches,
    name text NOT NULL,
    description text NOT NULL DEFAULT '',
    price_piastres piastres NOT NULL,
    available boolean NOT NULL DEFAULT true
);
CREATE INDEX menu_items_by_branch ON menu_items (branch_id, id);

CREATE TABLE staff (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    branch_id uuid NOT NULL REFERENCES branches,
    identity_subject text NOT NULL,
    role staff_role NOT NULL,
    enabled boolean NOT NULL DEFAULT true,
    UNIQUE (branch_id, identity_subject)
);

CREATE TABLE sessions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    token_hash bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
    customer_phone phone_e164,
    staff_id uuid REFERENCES staff,
    expires_at timestamptz NOT NULL,
    revoked_at timestamptz,
    CHECK (num_nonnulls(customer_phone, staff_id) = 1)
);

CREATE TABLE reservations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    table_id uuid NOT NULL REFERENCES tables,
    customer_phone phone_e164 NOT NULL,
    party_size smallint NOT NULL CHECK (party_size > 0),
    slot tstzrange NOT NULL CHECK (
        NOT isempty(slot) AND lower_inc(slot) AND NOT upper_inc(slot)
        AND NOT lower_inf(slot) AND NOT upper_inf(slot)
        AND isfinite(lower(slot)) AND isfinite(upper(slot))
    ),
    status reservation_status NOT NULL DEFAULT 'pending',
    idempotency_key uuid NOT NULL UNIQUE,
    request_hash bytea NOT NULL CHECK (octet_length(request_hash) = 32),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    expires_at timestamptz NOT NULL,
    deposit_piastres piastres NOT NULL,
    active_position smallint,
    CHECK (expires_at = created_at + interval '15 minutes'),
    CHECK (
        (status IN ('pending', 'confirmed', 'seated')
         AND active_position IS NOT NULL AND active_position BETWEEN 1 AND 3)
        OR (status IN ('completed', 'cancelled', 'expired') AND active_position IS NULL)
    ),
    CONSTRAINT reservations_no_overlap
        EXCLUDE USING gist (table_id WITH =, slot WITH &&)
        WHERE (status IN ('pending', 'confirmed', 'seated'))
);

-- Terminal records retain their historical slot and release both booking indexes.
CREATE UNIQUE INDEX reservations_unique_table_slot ON reservations (table_id, slot)
    WHERE status IN ('pending', 'confirmed', 'seated');
CREATE UNIQUE INDEX reservations_max_three_active ON reservations (customer_phone, active_position)
    WHERE status IN ('pending', 'confirmed', 'seated');
CREATE INDEX reservations_pending_deadline ON reservations (expires_at, id) WHERE status = 'pending';
CREATE INDEX reservations_by_customer ON reservations (customer_phone, created_at DESC, id);

CREATE FUNCTION set_reservation_state() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF ROW(NEW.id, NEW.table_id, NEW.customer_phone, NEW.party_size, NEW.slot,
               NEW.idempotency_key, NEW.request_hash, NEW.created_at, NEW.expires_at,
               NEW.deposit_piastres)
           IS DISTINCT FROM
           ROW(OLD.id, OLD.table_id, OLD.customer_phone, OLD.party_size, OLD.slot,
               OLD.idempotency_key, OLD.request_hash, OLD.created_at, OLD.expires_at,
               OLD.deposit_piastres) THEN
            RAISE EXCEPTION 'reservation identity and quote are immutable' USING ERRCODE = '23514';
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

    IF NEW.status <> 'pending' THEN
        RAISE EXCEPTION 'new reservations must be pending' USING ERRCODE = '23514';
    END IF;
    -- Serialize allocation per phone. The unique index also guards concurrent snapshots.
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.customer_phone::text, 0));
    NEW.created_at = clock_timestamp();
    NEW.expires_at = NEW.created_at + interval '15 minutes';
    SELECT position INTO NEW.active_position
    FROM generate_series(1, 3) AS positions(position)
    WHERE NOT EXISTS (
        SELECT 1 FROM reservations
        WHERE customer_phone = NEW.customer_phone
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

CREATE TABLE orders (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    reservation_id uuid NOT NULL REFERENCES reservations,
    status order_status NOT NULL DEFAULT 'placed',
    idempotency_key uuid NOT NULL UNIQUE,
    request_hash bytea NOT NULL CHECK (octet_length(request_hash) = 32),
    total_piastres piastres NOT NULL,
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    release_at timestamptz NOT NULL
);
CREATE INDEX orders_by_reservation ON orders (reservation_id, created_at, id);
CREATE INDEX orders_kitchen_release ON orders (release_at, id) WHERE status = 'placed';

CREATE TABLE order_items (
    order_id uuid NOT NULL REFERENCES orders,
    menu_item_id uuid NOT NULL REFERENCES menu_items,
    item_name text NOT NULL,
    quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 99),
    unit_price_piastres piastres NOT NULL,
    line_total_piastres piastres GENERATED ALWAYS AS (quantity * unit_price_piastres) STORED,
    PRIMARY KEY (order_id, menu_item_id)
);

CREATE TABLE payments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    reservation_id uuid NOT NULL REFERENCES reservations,
    purpose text NOT NULL CHECK (purpose IN ('deposit', 'balance')),
    method payment_method NOT NULL,
    status payment_status NOT NULL DEFAULT 'pending',
    amount_piastres piastres NOT NULL CHECK (amount_piastres > 0),
    refunded_piastres piastres NOT NULL DEFAULT 0,
    provider_reference text UNIQUE,
    idempotency_key uuid NOT NULL UNIQUE,
    request_hash bytea NOT NULL CHECK (octet_length(request_hash) = 32),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    CHECK (
        (status = 'refunded' AND refunded_piastres = amount_piastres)
        OR (status = 'paid' AND refunded_piastres < amount_piastres)
        OR (status IN ('pending', 'failed', 'voided') AND refunded_piastres = 0)
    )
);
CREATE UNIQUE INDEX payments_one_live_per_purpose ON payments (reservation_id, purpose)
    WHERE status IN ('pending', 'paid');

COMMIT;
