-- Run only against an isolated demo database seeded with Nile Table.
-- Output is two short-lived bearer credentials. Capture it privately.
WITH manager AS (
    INSERT INTO staff (branch_id, identity_subject, role)
    VALUES ('20000000-0000-4000-8000-000000000001', 'urn:dinehub:deploy:smoke-manager', 'manager')
    ON CONFLICT (branch_id, identity_subject) DO UPDATE SET role = 'manager', enabled = true
    RETURNING id
), credentials AS MATERIALIZED (
    SELECT 1 AS position, gen_random_uuid()::text || gen_random_uuid()::text AS token,
           '+201000000001'::phone_e164 AS phone, NULL::uuid AS staff_id
    UNION ALL
    SELECT 2, gen_random_uuid()::text || gen_random_uuid()::text, NULL, id FROM manager
), inserted AS (
    INSERT INTO sessions (token_hash, customer_phone, staff_id, expires_at)
    SELECT sha256(convert_to(token, 'UTF8')), phone, staff_id, now() + interval '20 minutes'
    FROM credentials
    RETURNING token_hash
)
SELECT token FROM credentials JOIN inserted ON token_hash = sha256(convert_to(token, 'UTF8'))
ORDER BY position;
