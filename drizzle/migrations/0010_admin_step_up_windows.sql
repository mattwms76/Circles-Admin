-- Author: Grok
-- Step-up windows: after a verified step-up, a short run of related sensitive
-- actions may proceed without a fresh provider token. Apply only to an approved
-- isolated or production migration workflow after 0009; this file is not live SQL.
--
-- A window is state, never a credential: it holds no token, no provider identity
-- and no secret. It is bound to one operator and one session fingerprint, so a
-- different session cannot use it, and it expires on its own clock and on use
-- count, whichever comes first.
BEGIN;

CREATE TABLE IF NOT EXISTS circles_admin.step_up_windows (
  id uuid PRIMARY KEY,
  operator_id uuid NOT NULL REFERENCES circles_admin.operators(id) ON DELETE CASCADE,
  session_fingerprint text NOT NULL CHECK (session_fingerprint ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz NOT NULL,
  uses_remaining integer NOT NULL CHECK (uses_remaining BETWEEN 0 AND 3),
  created_at timestamptz NOT NULL DEFAULT now()
);
-- One window per operator and session. Granting a window is a single upsert on
-- this key, so two racing verifications cannot leave two windows (and two sets
-- of uses) behind.
CREATE UNIQUE INDEX IF NOT EXISTS circles_admin_step_up_windows_session_uniq
  ON circles_admin.step_up_windows (operator_id, session_fingerprint);

REVOKE ALL ON TABLE circles_admin.step_up_windows
  FROM PUBLIC, anon, authenticated, service_role, circles_admin_native_executor;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE circles_admin.step_up_windows
  TO circles_admin_runtime;

COMMIT;
