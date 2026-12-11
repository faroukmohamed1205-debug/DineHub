-- Restaurant onboarding (audit work group 4).
--
-- A platform operator creates a restaurant as a resumable draft, completes its
-- branch, menu and deposit destination, and publishes it once the manager has an
-- activation link. Two rules shape this file:
--
--  * The API role must not gain general administration rights. `db/postgres-access.sql`
--    already revokes INSERT/UPDATE/DELETE on `public.tenants` from `dinehub_app`,
--    and every tenant-owned table carries forced row level security. The single
--    privileged step is one SECURITY DEFINER function owned by `dinehub_migrator`,
--    which creates the tenant, its theme, its first restaurant, its first branch
--    and the owner's staff row in one transaction.
--  * A draft is not a tenant. Drafts live in their own table with no `tenant_id`,
--    so they never reach `active_tenant_directory` and cannot take a booking.
--
-- Apply as the migration role, offline, with the API and the worker stopped.
-- Rollback: DROP the two tables and the function below; nothing else in the
-- schema references them.

BEGIN;

-- A resumable setup draft. `payload` holds the branch, tables, menu and deposit
-- destination the operator entered but has not published yet; `idempotency_key`
-- makes a double click or a retry after a dropped connection replay instead of
-- creating a second restaurant.
CREATE TABLE public.onboarding_drafts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    idempotency_key uuid NOT NULL UNIQUE,
    request_hash bytea NOT NULL CHECK (octet_length(request_hash) = 32),
    slug public.tenant_slug NOT NULL UNIQUE,
    name text NOT NULL CHECK (length(btrim(name)) > 0),
    time_zone text NOT NULL DEFAULT 'Africa/Cairo',
    status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
    payload jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload) = 'object'),
    created_by uuid REFERENCES public.platform_admins (id),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    published_tenant_id uuid REFERENCES public.tenants (id)
);
CREATE INDEX onboarding_drafts_open ON public.onboarding_drafts (created_at DESC, id)
    WHERE status = 'draft';

-- One single-use activation link per staff member. Only the SHA-256 digest is
-- stored, so a database dump cannot be replayed as an activation. The manager
-- picks their own password when they open the link: nobody types a shared
-- secret and nobody copies an identity token by hand.
CREATE TABLE public.staff_activations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES public.tenants,
    staff_id uuid NOT NULL,
    token_hash bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
    expires_at timestamptz NOT NULL,
    used_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, staff_id) REFERENCES public.staff (tenant_id, id)
);
CREATE INDEX staff_activations_live ON public.staff_activations (tenant_id, expires_at)
    WHERE used_at IS NULL;

ALTER TABLE public.staff_activations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_activations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.staff_activations
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- The one privileged step. It runs as its owner (`dinehub_migrator`) so the caller
-- never needs table rights on `tenants`, and it publishes the new tenant on the
-- connection before touching the tenant-owned tables, which keeps every forced row
-- level policy satisfied. The activation row is written here too, because at this
-- point the caller's own tenant scope is still the operator's, not the new
-- restaurant's. `search_path` is pinned so the definer's name resolution cannot be
-- redirected.
CREATE FUNCTION public.provision_tenant(
    p_slug text,
    p_name text,
    p_time_zone text,
    p_branch_name text,
    p_branch_address text,
    p_owner_email text,
    p_theme jsonb,
    p_activation_hash bytea,
    p_activation_expires timestamptz
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_tenant uuid;
    v_restaurant uuid;
    v_staff uuid;
BEGIN
    INSERT INTO public.tenants (slug, name, status)
    VALUES (p_slug, p_name, 'active')
    RETURNING id INTO v_tenant;

    -- Every INSERT below is checked against app.tenant_id by its row level policy.
    PERFORM set_config('app.tenant_id', v_tenant::text, true);

    INSERT INTO public.tenant_theme (
        tenant_id, logo_url, "primary", secondary, accent, bg, surface, text,
        bg_dark, surface_dark, text_dark, font_ar, font_en, radius
    ) VALUES (
        v_tenant,
        NULLIF(p_theme->>'logoUrl', ''),
        COALESCE(NULLIF(p_theme->>'primary', ''), '#245344'),
        COALESCE(NULLIF(p_theme->>'secondary', ''), '#0b6754'),
        COALESCE(NULLIF(p_theme->>'accent', ''), '#c9a227'),
        COALESCE(NULLIF(p_theme->>'bg', ''), '#f8f3ea'),
        COALESCE(NULLIF(p_theme->>'surface', ''), '#fffcf6'),
        COALESCE(NULLIF(p_theme->>'text', ''), '#212a24'),
        COALESCE(NULLIF(p_theme->>'bgDark', ''), '#141a18'),
        COALESCE(NULLIF(p_theme->>'surfaceDark', ''), '#1e2724'),
        COALESCE(NULLIF(p_theme->>'textDark', ''), '#f2ede3'),
        COALESCE(NULLIF(p_theme->>'fontAr', ''), 'Noto Sans Arabic'),
        COALESCE(NULLIF(p_theme->>'fontEn', ''), 'Noto Sans'),
        COALESCE((NULLIF(p_theme->>'radius', ''))::smallint, 18)
    );

    INSERT INTO public.restaurants (tenant_id, name)
    VALUES (v_tenant, p_name)
    RETURNING id INTO v_restaurant;

    INSERT INTO public.branches (tenant_id, restaurant_id, name, address, time_zone)
    VALUES (v_tenant, v_restaurant, p_branch_name, p_branch_address, p_time_zone);

    -- The owner exists before anyone can sign in; the activation link is what
    -- turns it into a usable login, and until then `password_hash` stays NULL.
    INSERT INTO public.staff (tenant_id, branch_id, identity_subject, email, role, enabled)
    VALUES (v_tenant, NULL, 'activation:' || gen_random_uuid()::text, p_owner_email, 'owner', true)
    RETURNING id INTO v_staff;

    INSERT INTO public.staff_activations (tenant_id, staff_id, token_hash, expires_at)
    VALUES (v_tenant, v_staff, p_activation_hash, p_activation_expires);

    RETURN v_tenant;
END;
$$;

-- The runtime role owns nothing and holds no direct DML on `tenants`; it only gets
-- the two tables it genuinely needs plus EXECUTE on the single provisioning step.
GRANT SELECT, INSERT, UPDATE ON public.onboarding_drafts TO dinehub_app;
GRANT SELECT, INSERT, UPDATE ON public.staff_activations TO dinehub_app;
GRANT EXECUTE ON FUNCTION public.provision_tenant(
    text, text, text, text, text, text, jsonb, bytea, timestamptz
) TO dinehub_app;
REVOKE ALL ON public.onboarding_drafts, public.staff_activations FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.provision_tenant(
    text, text, text, text, text, text, jsonb, bytea, timestamptz
) FROM PUBLIC;

COMMIT;
