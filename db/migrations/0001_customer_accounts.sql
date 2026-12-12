BEGIN;
SET LOCAL ROLE dinehub_migrator;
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
COMMIT;
