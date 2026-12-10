-- The demo signs in as `dinehub-demo:<role>` without an identity provider, so the
-- membership has to exist in the branch the client picked. Seeding it per branch
-- rather than for two hard-coded branch ids is what lets the demo work on the
-- tenant a bare host opens on, and on any tenant reached by subdomain or /r/<slug>.
INSERT INTO staff (tenant_id, branch_id, identity_subject, role)
SELECT branch.tenant_id, branch.id, 'dinehub-demo:' || demo.role, demo.role::staff_role
FROM branches AS branch
CROSS JOIN (VALUES ('manager'), ('reception'), ('kitchen')) AS demo(role)
ON CONFLICT (tenant_id, identity_subject) DO NOTHING;
