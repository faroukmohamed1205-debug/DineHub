BEGIN;
SET LOCAL ROLE dinehub_migrator;
ALTER TABLE staff ADD COLUMN auth_version integer NOT NULL DEFAULT 0,
    ADD COLUMN invite_digest bytea, ADD COLUMN invite_until timestamptz;
CREATE UNIQUE INDEX staff_invite_token ON staff(invite_digest) WHERE invite_digest IS NOT NULL;
ALTER TABLE branches ADD COLUMN paused_until timestamptz;
CREATE FUNCTION manage_directory(actor uuid, branch uuid, details jsonb, publish boolean, accepting boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
    IF publish IS NOT NULL THEN
        IF current_setting('app.platform',true) IS DISTINCT FROM 'on' OR
           NOT EXISTS(SELECT FROM platform_admins WHERE id=actor AND enabled) THEN
            RAISE insufficient_privilege;
        END IF;
        UPDATE directory_profiles SET published=publish WHERE branch_id=branch;
    ELSIF details IS NOT NULL THEN
        IF NOT EXISTS(SELECT FROM staff WHERE id=actor AND enabled AND role='owner') THEN
            RAISE insufficient_privilege;
        END IF;
        INSERT INTO directory_profiles(tenant_id,branch_id,profile) VALUES(current_tenant(),branch,details)
        ON CONFLICT(tenant_id) DO UPDATE SET profile=excluded.profile,branch_id=excluded.branch_id,published=false;
    ELSE
        IF NOT EXISTS(SELECT FROM staff WHERE id=actor AND enabled AND
            (role='owner' OR (role='manager' AND branch_id=branch))) THEN
            RAISE insufficient_privilege;
        END IF;
        UPDATE directory_profiles SET accepting_reservations=accepting WHERE branch_id=branch;
    END IF;
END $$;
REVOKE ALL ON FUNCTION manage_directory(uuid,uuid,jsonb,boolean,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION manage_directory(uuid,uuid,jsonb,boolean,boolean) TO dinehub_app;
COMMIT;
