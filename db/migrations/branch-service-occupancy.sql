-- Stop the API and worker. Run as dinehub_migration with ON_ERROR_STOP.
BEGIN;
SET LOCAL ROLE dinehub_migrator;
LOCK TABLE public.branches, public.reservations IN ACCESS EXCLUSIVE MODE;
ALTER TABLE public.branches ADD COLUMN IF NOT EXISTS service_hours jsonb
    CHECK (service_hours IS NULL OR (jsonb_typeof(service_hours) = 'array' AND jsonb_array_length(service_hours) = 7));
ALTER TABLE public.reservations
    ADD COLUMN IF NOT EXISTS extended_until timestamptz CHECK (extended_until IS NULL OR extended_until > upper(slot)),
    ADD COLUMN IF NOT EXISTS released_at timestamptz CHECK (released_at IS NULL OR status IN ('seated','completed')),
    ADD COLUMN IF NOT EXISTS service_slot tstzrange GENERATED ALWAYS AS
        (tstzrange(lower(slot), COALESCE(extended_until, upper(slot)), '[)')) STORED;
-- An older deployment may have admitted two parties. Reject that migration
-- transaction so staff can reconcile the actual occupants before retrying.
CREATE UNIQUE INDEX IF NOT EXISTS reservations_one_occupant
    ON public.reservations (tenant_id, table_id) WHERE status = 'seated' AND released_at IS NULL;
ALTER TABLE public.reservations DROP CONSTRAINT reservations_no_overlap,
    ADD CONSTRAINT reservations_no_overlap EXCLUDE USING gist
        (tenant_id WITH =, table_id WITH =, service_slot WITH &&)
        WHERE (released_at IS NULL AND status IN ('held','awaiting_transfer','awaiting_review','confirmed','seated'));
DROP INDEX public.reservations_unique_table_slot;
CREATE UNIQUE INDEX reservations_unique_table_slot ON public.reservations (tenant_id, table_id, service_slot)
    WHERE released_at IS NULL AND status IN ('held','awaiting_transfer','awaiting_review','confirmed','seated');
COMMIT;
