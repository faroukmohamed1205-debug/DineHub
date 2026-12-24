BEGIN;
SET LOCAL ROLE dinehub_migrator;
ALTER TABLE email_members ADD COLUMN IF NOT EXISTS confirmed_at timestamptz,
 ADD COLUMN IF NOT EXISTS version bigint NOT NULL DEFAULT 1,
 ADD COLUMN IF NOT EXISTS account_id uuid UNIQUE REFERENCES customer_accounts(id);
GRANT DELETE ON email_members TO dinehub_app;
GRANT UPDATE (password_hash,confirmed_at,version,account_id) ON email_members TO dinehub_app;
COMMIT;
