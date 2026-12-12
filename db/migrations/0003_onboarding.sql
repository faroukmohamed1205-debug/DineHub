BEGIN;
SET LOCAL ROLE dinehub_migrator;
CREATE TABLE onboarding_drafts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    slug tenant_slug UNIQUE NOT NULL,
    created_by uuid NOT NULL REFERENCES platform_admins,
    revision integer NOT NULL DEFAULT 1,
    state text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','pending_review','approved','active','suspended','rejected')),
    payload jsonb NOT NULL DEFAULT '{}',
    destination_approved boolean NOT NULL DEFAULT false,
    venue uuid UNIQUE REFERENCES tenants,
    created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE onboarding_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE onboarding_drafts FORCE ROW LEVEL SECURITY;
CREATE POLICY platform_only ON onboarding_drafts USING (current_setting('app.platform',true)='on');
REVOKE ALL ON onboarding_drafts FROM PUBLIC,dinehub_app;
GRANT SELECT,INSERT,UPDATE ON onboarding_drafts TO dinehub_app;
ALTER TABLE branches ADD COLUMN booking_minutes smallint CHECK(booking_minutes BETWEEN 15 AND 480),
    ADD COLUMN booking_capacity integer CHECK(booking_capacity>0),
    ADD COLUMN closures jsonb NOT NULL DEFAULT '[]',
    ADD COLUMN cancellation_notice_minutes integer NOT NULL DEFAULT 0 CHECK(cancellation_notice_minutes>=0);
ALTER TABLE staff ADD COLUMN activation_digest bytea,
    ADD COLUMN activation_expires timestamptz;
CREATE UNIQUE INDEX activation_once ON staff(activation_digest) WHERE activation_digest IS NOT NULL;

-- The caller has no direct tenant DML. Only provision a locked approved draft.
CREATE FUNCTION onboard_transition(draft uuid, operator_id uuid, target text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE d onboarding_drafts; venue_id uuid; restaurant uuid; branch uuid;
BEGIN
    IF current_setting('app.platform',true) IS DISTINCT FROM 'on'
       OR NOT EXISTS(SELECT FROM platform_admins WHERE id=operator_id AND enabled) THEN
        RAISE insufficient_privilege;
    END IF;
    SELECT * INTO STRICT d FROM onboarding_drafts WHERE id=draft FOR UPDATE;
    IF d.state='approved' AND target='active' AND d.destination_approved THEN
        INSERT INTO tenants(slug,name) VALUES(d.slug,d.payload#>>'{profile,name,ar}') RETURNING id INTO venue_id;
        PERFORM set_config('app.tenant_id',venue_id::text,true);
        INSERT INTO restaurants(name) VALUES(d.payload#>>'{profile,name,ar}') RETURNING id INTO restaurant;
        INSERT INTO branches(restaurant_id,name,address,time_zone,service_hours,deposit_piastres,
                             booking_minutes,booking_capacity,closures,cancellation_notice_minutes)
        VALUES(restaurant,d.payload->>'branchName',d.payload->>'branchAddress',d.payload->>'timeZone',
               d.payload#>'{serviceHours,days}',(d.payload->>'depositPiastres')::bigint,
               (d.payload->>'durationMinutes')::int,(d.payload->>'capacity')::int,d.payload->'closures',
               (d.payload->>'cancellationNoticeMinutes')::int) RETURNING id INTO branch;
        INSERT INTO directory_profiles(tenant_id,branch_id,profile,published,accepting_reservations)
        VALUES(venue_id,branch,d.payload->'profile',true,true);
    ELSIF (d.state='active' AND target='suspended') OR (d.state='suspended' AND target='active') THEN
        venue_id := d.venue;
        UPDATE tenants SET status=target::tenant_status WHERE id=venue_id;
        PERFORM set_config('app.tenant_id',venue_id::text,true);
    ELSE
        RAISE invalid_parameter_value;
    END IF;
    RETURN venue_id;
END $$;
REVOKE ALL ON FUNCTION onboard_transition(uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION onboard_transition(uuid,uuid,text) TO dinehub_app;
COMMIT;
