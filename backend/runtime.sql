ALTER TABLE payments ADD COLUMN IF NOT EXISTS checkout_url text;
CREATE TABLE IF NOT EXISTS wallet_events (
    id text PRIMARY KEY,
    payload_hash bytea NOT NULL
);
CREATE TABLE IF NOT EXISTS wallet_actions (
    payment_id uuid NOT NULL REFERENCES payments,
    action text NOT NULL CHECK (action IN ('create','refund','reconcile','void')),
    amount_piastres piastres NOT NULL,
    due_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (payment_id, action)
);

-- Stage 5 upgrades existing databases as well as fresh installs.
ALTER TABLE reservations ALTER COLUMN customer_phone DROP NOT NULL;
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS no_show boolean NOT NULL DEFAULT false
    CHECK (NOT no_show OR status = 'cancelled');

CREATE TABLE IF NOT EXISTS reservation_staff_actions (
    id uuid NOT NULL REFERENCES reservations,
    idempotency_key uuid PRIMARY KEY,
    request_hash bytea NOT NULL CHECK (octet_length(request_hash) = 32)
);

ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS prep_minutes smallint NOT NULL DEFAULT 15
    CHECK (prep_minutes > 0);
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS prep_minutes smallint NOT NULL DEFAULT 15
    CHECK (prep_minutes > 0);
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS status order_status
    CHECK (status IN ('placed', 'preparing', 'ready'));
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS prep_started_at timestamptz;
UPDATE order_items i SET
    status = CASE o.status WHEN 'preparing' THEN 'preparing'::order_status
                          WHEN 'ready' THEN 'ready'::order_status
                          WHEN 'served' THEN 'ready'::order_status
                          ELSE 'placed'::order_status END,
    prep_started_at = CASE WHEN o.status='preparing' THEN o.release_at END,
    prep_minutes = m.prep_minutes
FROM orders o, menu_items m WHERE o.id=i.order_id AND m.id=i.menu_item_id AND i.status IS NULL;
ALTER TABLE order_items ALTER COLUMN status SET DEFAULT 'placed', ALTER COLUMN status SET NOT NULL;

CREATE OR REPLACE FUNCTION set_reservation_state() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF ROW(NEW.id, NEW.customer_phone, NEW.party_size, NEW.slot,
               NEW.idempotency_key, NEW.request_hash, NEW.created_at, NEW.expires_at,
               NEW.deposit_piastres)
           IS DISTINCT FROM
           ROW(OLD.id, OLD.customer_phone, OLD.party_size, OLD.slot,
               OLD.idempotency_key, OLD.request_hash, OLD.created_at, OLD.expires_at,
               OLD.deposit_piastres) THEN
            RAISE EXCEPTION 'reservation identity and quote are immutable' USING ERRCODE = '23514';
        END IF;
        IF NEW.table_id IS DISTINCT FROM OLD.table_id AND NOT (
            OLD.status = 'seated' AND NEW.status = 'seated'
            AND EXISTS (
                SELECT 1 FROM tables src JOIN tables dst USING (branch_id)
                WHERE src.id=OLD.table_id AND dst.id=NEW.table_id AND dst.capacity >= NEW.party_size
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
    IF NEW.customer_phone IS NULL THEN
        IF NEW.status <> 'seated' OR NEW.deposit_piastres <> 0 THEN
            RAISE EXCEPTION 'walk-ins must be seated with no deposit' USING ERRCODE = '23514';
        END IF;
        NEW.active_position = 1;
        RETURN NEW;
    END IF;
    IF NEW.status <> 'pending' THEN
        RAISE EXCEPTION 'new reservations must be pending' USING ERRCODE = '23514';
    END IF;
    -- Serialize allocation per phone. The unique index also guards concurrent snapshots.
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.customer_phone::text, 0));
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
