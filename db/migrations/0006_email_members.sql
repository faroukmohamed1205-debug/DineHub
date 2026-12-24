BEGIN;
SET LOCAL ROLE dinehub_migrator;
CREATE TABLE IF NOT EXISTS email_members (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email_digest bytea NOT NULL UNIQUE,
 password_hash text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS email_members_created ON email_members(created_at DESC);
ALTER TABLE email_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE email_members FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS email_members_platform ON email_members;
CREATE POLICY email_members_platform ON email_members USING (current_setting('app.platform',true)='on');
GRANT SELECT, INSERT ON email_members TO dinehub_app;
COMMIT;
