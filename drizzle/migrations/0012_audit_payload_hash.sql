-- Audit payload fingerprint. Apply only to the approved isolated or production
-- migration workflow after 0001-0008; this file is not live SQL.
--
-- Adds a fingerprint of the action payload to each audit row so idempotent
-- replay can tell a retried request apart from a new request that reuses a
-- request id with different values. Previously replay matched on the action
-- type alone, so a retried request whose value or note had changed silently
-- returned the first request's outcome. The column is nullable: rows written
-- before this migration carry no fingerprint, and replay for those falls back
-- to the previous action-type match rather than breaking in-flight retries.
BEGIN;

ALTER TABLE circles_admin.audit
  ADD COLUMN IF NOT EXISTS payload_hash varchar(64);

COMMIT;
