-- Bind a request ID to its payload for control-plane (non-native) actions.
--
-- The approved installer already adds these columns for the native path; this
-- migration is idempotent so a database that has only 0001-0003 gets the same
-- shape. Existing audit rows keep a NULL digest (compared by action/target only).
-- The digest is a SHA-256 of the canonical action JSON; it is never reversible
-- to a note or other private value.
BEGIN;
ALTER TABLE circles_admin.audit
  ADD COLUMN IF NOT EXISTS request_digest char(64);
DO $audit_digest_check$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'circles_admin.audit'::regclass
      AND conname = 'circles_admin_audit_request_digest_check'
  ) THEN
    ALTER TABLE circles_admin.audit ADD CONSTRAINT circles_admin_audit_request_digest_check
      CHECK (request_digest IS NULL OR request_digest ~ '^[a-f0-9]{64}$');
  END IF;
END;
$audit_digest_check$;
COMMIT;
