-- Run as the administrator of a dedicated DineHub database on PostgreSQL 16+.
-- Set login passwords separately with psql's \password. Reruns preserve them.
BEGIN;
DO $$
DECLARE
    role_name text;
BEGIN
    FOREACH role_name IN ARRAY ARRAY['dinehub_app', 'dinehub_migrator', 'dinehub_api', 'dinehub_migration']
    LOOP
        IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = role_name) THEN
            EXECUTE format('CREATE ROLE %I', role_name);
        END IF;
    END LOOP;

    IF EXISTS (
        SELECT FROM pg_auth_members m
        JOIN pg_roles member_role ON member_role.oid = m.member
        JOIN pg_roles parent_role ON parent_role.oid = m.roleid
        WHERE member_role.rolname IN ('dinehub_app', 'dinehub_migrator', 'dinehub_api', 'dinehub_migration')
          AND (member_role.rolname, parent_role.rolname) NOT IN
              (('dinehub_api', 'dinehub_app'), ('dinehub_migration', 'dinehub_migrator'))
    ) THEN
        RAISE EXCEPTION 'Remove unexpected DineHub role memberships before provisioning';
    END IF;
END
$$;

ALTER ROLE dinehub_app NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
ALTER ROLE dinehub_migrator NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
ALTER ROLE dinehub_api LOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
ALTER ROLE dinehub_migration LOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
GRANT dinehub_app TO dinehub_api WITH ADMIN FALSE, INHERIT FALSE, SET TRUE;
GRANT dinehub_migrator TO dinehub_migration WITH ADMIN FALSE, INHERIT FALSE, SET TRUE;

DO $$
BEGIN
    IF pg_has_role('dinehub_api', 'dinehub_app', 'USAGE')
       OR pg_has_role('dinehub_migration', 'dinehub_migrator', 'USAGE')
       OR EXISTS (SELECT FROM pg_auth_members
                  WHERE member IN ('dinehub_api'::regrole, 'dinehub_migration'::regrole)
                    AND admin_option)
    THEN
        RAISE EXCEPTION 'DineHub logins must assume their group roles explicitly and cannot grant membership';
    END IF;
END
$$;

-- PUBLIC normally provides CONNECT and TEMPORARY on databases. The database
-- owner retains access. Grant CONNECT separately to any approved operator.
SELECT format('REVOKE ALL ON DATABASE %I FROM PUBLIC, dinehub_api, dinehub_app, dinehub_migration, dinehub_migrator', current_database())
\gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO dinehub_api, dinehub_migration', current_database())
\gexec
REVOKE ALL ON SCHEMA public FROM PUBLIC, dinehub_api, dinehub_app, dinehub_migration, dinehub_migrator;
GRANT USAGE ON SCHEMA public TO dinehub_api, dinehub_app;
GRANT USAGE, CREATE ON SCHEMA public TO dinehub_migrator;

CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
COMMIT;
