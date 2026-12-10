-- Run with psql -v ON_ERROR_STOP=1 as dinehub_migration, with the API stopped.
BEGIN;
SET LOCAL ROLE dinehub_migrator;
LOCK TABLE public.reservation_staff_actions, public.wallet_events IN ACCESS EXCLUSIVE MODE;

-- Every previously valid row is valid under the wider key. Widen the indexes
-- in place so historical fingerprints and processed events remain replayable.
DO $$
BEGIN
    IF (SELECT pg_get_constraintdef(oid) FROM pg_constraint
        WHERE conrelid = 'public.reservation_staff_actions'::regclass AND contype = 'p')
        IS DISTINCT FROM 'PRIMARY KEY (tenant_id, idempotency_key)' THEN
        ALTER TABLE public.reservation_staff_actions
            DROP CONSTRAINT reservation_staff_actions_pkey,
            ADD PRIMARY KEY (tenant_id, idempotency_key);
    END IF;
    IF (SELECT pg_get_constraintdef(oid) FROM pg_constraint
        WHERE conrelid = 'public.wallet_events'::regclass AND contype = 'p')
        IS DISTINCT FROM 'PRIMARY KEY (tenant_id, id)' THEN
        ALTER TABLE public.wallet_events
            DROP CONSTRAINT wallet_events_pkey,
            ADD PRIMARY KEY (tenant_id, id);
    END IF;
END
$$;
COMMIT;
