-- Stage 10 moves every object this file used to add at boot into db/schema.sql,
-- where it is owned by dinehub_migrator and covered by row level security.
-- The boot-time guard stays so an older database fails loudly instead of running
-- Stage 10 code against a schema without tenants.
DO $$
BEGIN
    IF to_regclass('public.tenants') IS NULL THEN
        RAISE EXCEPTION 'db/schema.sql must be applied: Stage 10 requires the tenants table';
    END IF;
    IF to_regclass('public.tenant_theme') IS NULL THEN
        RAISE EXCEPTION 'db/schema.sql must be applied: Stage 10 requires tenant_theme';
    END IF;
END $$;
