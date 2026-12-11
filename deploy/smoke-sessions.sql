-- Run only against an isolated demo database seeded with Nile Table.
-- Output is two short-lived bearer credentials. Capture it privately.
BEGIN;
\getenv smoke_key PII_KEY
SELECT set_config('app.pii_key', $1, true) IS NOT NULL AS key_loaded
\bind :smoke_key
\gset
\unset smoke_key

WITH customer AS (
    INSERT INTO customers (phone_hash, phone_enc)
    VALUES (phone_lookup('+201000000001', current_tenant()),
            pgp_sym_encrypt('+201000000001', current_setting('app.pii_key')))
    ON CONFLICT (tenant_id, phone_hash) DO UPDATE SET phone_hash = EXCLUDED.phone_hash
    RETURNING id
), manager AS (
    INSERT INTO staff (branch_id, identity_subject, role)
    VALUES ('20000000-0000-4000-8000-000000000001', 'urn:dinehub:deploy:smoke-manager', 'manager')
    ON CONFLICT (tenant_id, identity_subject) DO UPDATE SET branch_id = EXCLUDED.branch_id, role = 'manager', enabled = true
    RETURNING id
), credentials AS MATERIALIZED (
    SELECT 1 AS position, gen_random_uuid()::text || gen_random_uuid()::text AS token,
           id AS customer_id, NULL::uuid AS staff_id FROM customer
    UNION ALL
    SELECT 2, gen_random_uuid()::text || gen_random_uuid()::text, NULL, id FROM manager
), inserted AS (
    INSERT INTO sessions (token_hash, customer_id, staff_id, expires_at)
    SELECT sha256(convert_to(token, 'UTF8')), customer_id, staff_id, now() + interval '20 minutes'
    FROM credentials
    RETURNING token_hash
)
SELECT token FROM credentials JOIN inserted ON token_hash = sha256(convert_to(token, 'UTF8'))
ORDER BY position;
COMMIT;
