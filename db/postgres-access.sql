-- Run as database administrator after the baseline or on an existing DineHub database.
-- The public schema must be dedicated to DineHub and its extensions.
BEGIN;
-- Transfer application objects without moving extension objects or ownership
-- outside this database's application schema. The baseline already uses this
-- owner when applied as dinehub_migration with SET ROLE dinehub_migrator.
SELECT format('ALTER %s %s OWNER TO dinehub_migrator',
              CASE c.relkind WHEN 'v' THEN 'VIEW' ELSE 'TABLE' END, c.oid::regclass)
FROM pg_class c
WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v')
  AND c.relowner <> 'dinehub_migrator'::regrole
  AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.classid = 'pg_class'::regclass
                  AND d.objid = c.oid AND d.deptype = 'e')
\gexec
SELECT format('ALTER SEQUENCE %s OWNER TO dinehub_migrator', c.oid::regclass)
FROM pg_class c
WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'S'
  AND c.relowner <> 'dinehub_migrator'::regrole
  AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.classid = 'pg_class'::regclass
                  AND d.objid = c.oid AND d.deptype = 'e')
\gexec
SELECT format('ALTER %s %s OWNER TO dinehub_migrator',
              CASE t.typtype WHEN 'd' THEN 'DOMAIN' ELSE 'TYPE' END, t.oid::regtype)
FROM pg_type t
WHERE t.typnamespace = 'public'::regnamespace AND t.typtype IN ('d', 'e')
  AND t.typowner <> 'dinehub_migrator'::regrole
  AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.classid = 'pg_type'::regclass
                  AND d.objid = t.oid AND d.deptype = 'e')
\gexec
SELECT format('ALTER ROUTINE %s OWNER TO dinehub_migrator', p.oid::regprocedure)
FROM pg_proc p
WHERE p.pronamespace = 'public'::regnamespace AND p.proowner <> 'dinehub_migrator'::regrole
  AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass
                  AND d.objid = p.oid AND d.deptype = 'e')
\gexec

SET LOCAL ROLE dinehub_migrator;
CREATE OR REPLACE VIEW public.active_tenant_directory AS
    SELECT id, slug, name FROM public.tenants WHERE status = 'active';
RESET ROLE;

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, dinehub_api;
-- Table-level REVOKE does not remove the temporary column grants used for rollback.
REVOKE SELECT (id, slug, name, status) ON public.tenants FROM PUBLIC, dinehub_api;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, dinehub_api;
REVOKE EXECUTE ON ALL ROUTINES IN SCHEMA public FROM PUBLIC, dinehub_api;
GRANT EXECUTE ON ALL ROUTINES IN SCHEMA public TO dinehub_app, dinehub_migrator;
ALTER DEFAULT PRIVILEGES FOR ROLE dinehub_migrator REVOKE EXECUTE ON ROUTINES FROM PUBLIC;
REVOKE ALL ON public.active_tenant_directory FROM dinehub_app;
REVOKE INSERT, UPDATE, DELETE ON public.tenants FROM dinehub_app;
GRANT SELECT ON public.active_tenant_directory TO dinehub_api;

-- A pre-existing login must not bypass the separation via object ownership.
DO $$
BEGIN
    IF EXISTS (
        SELECT FROM pg_shdepend
        WHERE refclassid = 'pg_authid'::regclass
          AND refobjid IN ('dinehub_api'::regrole, 'dinehub_app'::regrole)
          AND deptype = 'o'
    ) THEN
        RAISE EXCEPTION 'DineHub runtime roles must not own database objects';
    END IF;
END
$$;
COMMIT;
