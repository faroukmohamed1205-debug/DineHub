-- Run inside the migration runner's transaction as dinehub_migrator.
LOCK TABLE customers, sessions, deposit_transfers IN ACCESS EXCLUSIVE MODE;

CREATE OR REPLACE FUNCTION phone_lookup(phone text, tenant uuid) RETURNS bytea LANGUAGE sql STABLE AS $$
    SELECT hmac('dinehub-phone-v1:' || tenant::text || ':' || phone,
                current_setting('app.pii_key'), 'sha256')
$$;

REVOKE EXECUTE ON FUNCTION phone_lookup(text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION phone_lookup(text, uuid) TO dinehub_app;

DO $$
DECLARE
    tenant uuid;
    key text := current_setting('app.pii_key');
BEGIN
    IF NOT EXISTS (
        SELECT FROM pg_attribute WHERE attrelid = 'sessions'::regclass
          AND attname = 'customer_phone' AND NOT attisdropped
    ) THEN
        RETURN; -- Fresh schema or an already-committed upgrade.
    END IF;

    ALTER TABLE sessions ADD COLUMN customer_id uuid;
    ALTER TABLE deposit_transfers ADD COLUMN receipt_url_enc bytea,
        ADD COLUMN receipt_image_enc bytea, ADD COLUMN transfer_reference_enc bytea,
        ADD COLUMN receipt_closed_at timestamptz;

    -- FORCE RLS applies even to the table owner. Include suspended tenants.
    FOR tenant IN SELECT id FROM tenants ORDER BY id LOOP
        PERFORM set_config('app.tenant_id', tenant::text, true);
        -- Check the old key and integrity before converting the lookup index.
        IF EXISTS (
            SELECT FROM customers
            WHERE phone_hash IS DISTINCT FROM digest(decrypt_pii(phone_enc), 'sha256')
        ) THEN
            RAISE EXCEPTION 'Customer phone verification failed';
        END IF;
        PERFORM decrypt_pii(name_enc), decrypt_pii(email_enc) FROM customers;

        UPDATE customers SET phone_hash = phone_lookup(decrypt_pii(phone_enc), tenant);
        INSERT INTO customers (tenant_id, phone_hash, phone_enc)
            SELECT tenant, phone_lookup(s.customer_phone, tenant),
                   pgp_sym_encrypt(s.customer_phone, key)
            FROM (SELECT DISTINCT customer_phone FROM sessions WHERE customer_phone IS NOT NULL) s
            ON CONFLICT (tenant_id, phone_hash) DO NOTHING;

        UPDATE sessions s SET customer_id = c.id
        FROM customers c WHERE c.tenant_id = s.tenant_id
          AND c.phone_hash = phone_lookup(s.customer_phone, tenant);
        IF EXISTS (
            SELECT FROM sessions s
            LEFT JOIN customers c ON c.tenant_id = s.tenant_id AND c.id = s.customer_id
            WHERE s.customer_phone IS NOT NULL
              AND decrypt_pii(c.phone_enc) IS DISTINCT FROM s.customer_phone::text
        ) THEN
            RAISE EXCEPTION 'Session identity conversion verification failed';
        END IF;

        UPDATE deposit_transfers
        SET receipt_url_enc = pgp_sym_encrypt(receipt_image_url, key),
            receipt_image_enc = pgp_sym_encrypt_bytea(receipt_image, key),
            transfer_reference_enc = pgp_sym_encrypt(transfer_reference, key),
            -- Older expired claims have no recorded closure time.
            receipt_closed_at = CASE WHEN status = 'expired' THEN transaction_timestamp() END;

        IF EXISTS (
            SELECT FROM deposit_transfers
            WHERE decrypt_pii(receipt_url_enc) IS DISTINCT FROM receipt_image_url
               OR pgp_sym_decrypt_bytea(receipt_image_enc, key) IS DISTINCT FROM receipt_image
               OR decrypt_pii(transfer_reference_enc) IS DISTINCT FROM transfer_reference
        ) THEN
            RAISE EXCEPTION 'Receipt conversion verification failed';
        END IF;
    END LOOP;

    ALTER TABLE sessions
        ADD FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id),
        ADD CONSTRAINT sessions_one_principal CHECK (num_nonnulls(customer_id, staff_id, platform_admin_id) = 1),
        DROP COLUMN customer_phone;
    ALTER TABLE deposit_transfers
        ALTER COLUMN transfer_reference_enc SET NOT NULL,
        ADD CONSTRAINT review_requires_receipt CHECK (
            status <> 'awaiting_review' OR receipt_url_enc IS NOT NULL OR receipt_image_enc IS NOT NULL),
        ADD CONSTRAINT receipt_type_requires_image CHECK (
            receipt_content_type IS NULL OR receipt_image_enc IS NOT NULL),
        DROP COLUMN receipt_image_url, DROP COLUMN receipt_image, DROP COLUMN transfer_reference;
END
$$;
