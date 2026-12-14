-- Non-operating scope for platform refresh tokens and audit foreign keys.
-- It has no restaurant, staff or public directory entry.
INSERT INTO tenants(id,slug,name,status)
VALUES ('00000000-0000-4000-8000-000000000001','admin','DineHub','suspended');
