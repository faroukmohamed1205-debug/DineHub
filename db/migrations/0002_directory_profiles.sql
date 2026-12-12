BEGIN;
SET LOCAL ROLE dinehub_migrator;
CREATE TABLE IF NOT EXISTS directory_profiles (
    tenant_id uuid PRIMARY KEY REFERENCES tenants,
    branch_id uuid NOT NULL,
    published boolean NOT NULL DEFAULT false,
    accepting_reservations boolean NOT NULL DEFAULT false,
    profile jsonb NOT NULL CHECK (jsonb_typeof(profile)='object'),
    FOREIGN KEY (tenant_id,branch_id) REFERENCES branches(tenant_id,id)
);
ALTER TABLE directory_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE directory_profiles FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON directory_profiles;
CREATE POLICY tenant_isolation ON directory_profiles
    USING (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
    WITH CHECK (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);
REVOKE ALL ON directory_profiles FROM dinehub_app;
GRANT SELECT ON directory_profiles TO dinehub_app;
COMMIT;
