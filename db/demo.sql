INSERT INTO staff (tenant_id, branch_id, identity_subject, role)
SELECT branch.tenant_id, branch.id, 'dinehub-demo:' || demo.role, demo.role::staff_role
FROM (VALUES
    ('10000000-0000-4000-8000-000000000001'::uuid, '20000000-0000-4000-8000-000000000001'::uuid),
    ('10000000-0000-4000-8000-000000000002'::uuid, '21000000-0000-4000-8000-000000000002'::uuid)
) AS branch(tenant_id, id)
CROSS JOIN (VALUES ('manager'), ('reception'), ('kitchen')) AS demo(role)
ON CONFLICT (tenant_id, identity_subject) DO NOTHING;
