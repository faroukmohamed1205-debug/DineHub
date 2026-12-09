ALTER TABLE payments ADD COLUMN IF NOT EXISTS checkout_url text;
CREATE TABLE IF NOT EXISTS wallet_events (
    id text PRIMARY KEY,
    payload_hash bytea NOT NULL
);
CREATE TABLE IF NOT EXISTS wallet_actions (
    payment_id uuid NOT NULL REFERENCES payments,
    action text NOT NULL CHECK (action IN ('create','refund','reconcile','void')),
    amount_piastres piastres NOT NULL,
    due_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (payment_id, action)
);
