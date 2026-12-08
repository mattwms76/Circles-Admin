-- Author: Grok
-- Session history retention. Apply after the reviewed 0001-0006 installation.
--
-- circles_admin.sessions has no runtime DELETE grant by design: the runtime may
-- only insert a session, update its revoked_at, and read it. Nothing pruned the
-- table, so every sign-in and every step-up re-verification left a row behind
-- forever. This migration adds an owner-callable purge and, where pg_cron is
-- installed, schedules it daily. Without pg_cron the function is still available
-- to the operator's own scheduler; nothing here runs on the request path.
--
-- Rows are kept for a retention window so revoked fingerprints remain available
-- as revocation evidence and audit correlation while an investigation is open.
BEGIN;

DO $prune_preflight$
DECLARE
  v_schema_owner oid;
BEGIN
  SELECT n.nspowner INTO v_schema_owner
  FROM pg_catalog.pg_namespace AS n
  WHERE n.nspname = 'circles_admin';

  IF v_schema_owner IS NULL OR v_schema_owner <> current_user::regrole::oid THEN
    RAISE EXCEPTION 'Session retention migration requires the circles_admin schema owner';
  END IF;
  IF to_regclass('circles_admin.sessions') IS NULL THEN
    RAISE EXCEPTION 'Session retention requires the installed admin session table';
  END IF;
END;
$prune_preflight$;

-- SECURITY DEFINER so the schema owner can run it from a scheduler without the
-- runtime role ever gaining DELETE. It deletes only sessions that are already
-- unusable: revoked or expired beyond the retention window. A provider binding
-- row is removed first because supabase_sessions references sessions with
-- ON DELETE RESTRICT, which is what keeps binding evidence until the session
-- itself is genuinely finished and past retention.
CREATE OR REPLACE FUNCTION circles_admin.prune_admin_sessions(
  p_retain_days integer DEFAULT 30
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, circles_admin
AS $prune$
DECLARE
  v_cutoff timestamptz;
  v_deleted integer;
BEGIN
  IF p_retain_days IS NULL OR p_retain_days < 1 OR p_retain_days > 3650 THEN
    RAISE EXCEPTION 'Session retention must be between 1 and 3650 days'
      USING ERRCODE = '22023';
  END IF;

  v_cutoff := pg_catalog.now() - pg_catalog.make_interval(days => p_retain_days);

  -- Bindings first: the FK is RESTRICT, so a session with a binding cannot be
  -- deleted until its provider history row is gone.
  DELETE FROM circles_admin.supabase_sessions binding
  USING circles_admin.sessions session
  WHERE binding.fingerprint = session.fingerprint
    AND (session.expires_at < v_cutoff OR session.revoked_at < v_cutoff);

  DELETE FROM circles_admin.sessions session
  WHERE session.expires_at < v_cutoff
     OR session.revoked_at < v_cutoff;

  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$prune$;

REVOKE ALL ON FUNCTION circles_admin.prune_admin_sessions(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION circles_admin.prune_admin_sessions(integer) FROM circles_admin_runtime, circles_admin_native_executor;

-- Schedule daily where the extension is present. Guarded so an installation
-- without pg_cron still applies this migration; the operator's scheduler can
-- call circles_admin.prune_admin_sessions(30) instead.
DO $prune_schedule$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_extension WHERE extname = 'pg_cron'
  ) AND NOT EXISTS (
    SELECT 1 FROM cron.job WHERE jobname = 'circles_admin_prune_sessions'
  ) THEN
    PERFORM cron.schedule(
      'circles_admin_prune_sessions',
      '17 4 * * *',
      $job$SELECT circles_admin.prune_admin_sessions(30);$job$
    );
  END IF;
EXCEPTION
  WHEN OTHERS THEN
    -- A scheduler that cannot be written to (permissions, version drift) must
    -- not fail the schema change; the purge function itself is the deliverable.
    RAISE WARNING 'circles_admin session purge was not scheduled: %', SQLERRM;
END;
$prune_schedule$;

COMMIT;
