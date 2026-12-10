-- Startup checks only. Schema setup and upgrades run separately as the migration role.
DO $$
BEGIN
    IF to_regclass('public.tenants') IS NULL THEN
        RAISE EXCEPTION 'db/schema.sql must be applied: Stage 10 requires the tenants table';
    END IF;
    IF to_regclass('public.tenant_theme') IS NULL THEN
        RAISE EXCEPTION 'db/schema.sql must be applied: Stage 10 requires tenant_theme';
    END IF;
END $$;

-- Check the one pre-tenant query, including its schema and read grants.
SELECT id, slug, name FROM public.active_tenant_directory LIMIT 0;
