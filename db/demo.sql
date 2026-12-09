INSERT INTO staff (branch_id, identity_subject, role)
SELECT '20000000-0000-4000-8000-000000000001', 'dinehub-demo:' || role, role::staff_role
FROM (VALUES ('manager'), ('reception'), ('kitchen')) AS demo(role)
ON CONFLICT (branch_id, identity_subject) DO NOTHING;
