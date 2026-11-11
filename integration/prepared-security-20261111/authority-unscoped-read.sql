-- PREPARED ONLY: requires separate schema-owner installation approval.
-- No source DML, native replacements, role edges, table grants or RLS changes.
BEGIN;
SET LOCAL statement_timeout = '8s';
SET LOCAL lock_timeout = '1s';

DO $preflight$
DECLARE
  v_owner oid;
BEGIN
  IF current_setting('server_version_num')::int NOT BETWEEN 170000 AND 179999 THEN
    RAISE EXCEPTION 'Authority read helper requires PostgreSQL 17';
  END IF;
  SELECT nspowner INTO v_owner FROM pg_catalog.pg_namespace
  WHERE nspname = 'circles_admin';
  IF v_owner IS NULL OR v_owner <> current_user::regrole::oid THEN
    RAISE EXCEPTION 'Authority read helper requires the admin schema owner';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_proc p
      JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'circles_admin' AND p.proname = 'unscoped_read_allowed' LIMIT 1) THEN
    RAISE EXCEPTION 'Authority read helper already exists; refusing replacement';
  END IF;
  IF to_regprocedure('circles_admin.supabase_session_allowed(text)') IS NULL
    OR to_regprocedure('circles_admin.scoped_read_allowed(uuid,text,text,text,text,integer,text)') IS NULL
    OR to_regclass('circles_admin.operators') IS NULL
    OR to_regclass('circles_admin.sessions') IS NULL
    OR to_regclass('circles_app.users') IS NULL
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles
      WHERE rolname = 'circles_admin_runtime' AND NOT rolsuper AND NOT rolbypassrls LIMIT 1)
    OR pg_catalog.pg_has_role('circles_admin_runtime', current_user, 'SET') THEN
    RAISE EXCEPTION 'Authority read helper prerequisites differ';
  END IF;
END;
$preflight$;

-- Boolean only. Preserve the unscoped policy allowing a durable Manus operator
-- without a source account; absence never confers source-platform-admin access.
-- The caller re-reads the role/source facts after this volatile helper returns,
-- on the SAME READ COMMITTED transaction client, through projection and count.
CREATE FUNCTION circles_admin.unscoped_read_allowed(
  p_operator_id uuid, p_open_id text, p_fingerprint text, p_app_id text,
  p_require_private boolean DEFAULT false
) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, circles_admin, circles_app
AS $unscoped_read_allowed$
DECLARE
  v_source_role text;
BEGIN
  IF p_operator_id IS NULL OR p_open_id IS NULL OR p_fingerprint IS NULL
    OR p_app_id IS NULL OR btrim(p_app_id) = '' OR p_require_private IS NULL THEN
    RETURN false;
  END IF;

  -- Same authority order as existing native/scoped work; never lock a circle
  -- before operator/session/source authority. SHARE avoids read lock upgrades.
  PERFORM 1 FROM circles_admin.operators o
  JOIN circles_admin.sessions s ON s.operator_id = o.id
  WHERE o.id = p_operator_id AND o.open_id = p_open_id
    AND o.status = 'active' AND o.role IN ('owner','admin','moderator','analyst')
    AND s.fingerprint = p_fingerprint AND s.app_id = p_app_id
    AND s.revoked_at IS NULL AND s.expires_at > now()
    AND circles_admin.supabase_session_allowed(s.fingerprint::text)
  FOR SHARE OF o, s;
  IF NOT FOUND THEN RETURN false; END IF;

  SELECT u.role::text INTO v_source_role FROM circles_app.users u
  WHERE u."openId" = p_open_id FOR SHARE OF u;

  -- Fresh post-lock snapshot: any demotion/revocation that committed before
  -- these locks was acquired is observed before the caller's final projection.
  RETURN EXISTS (SELECT 1 FROM circles_admin.operators o
    JOIN circles_admin.sessions s ON s.operator_id = o.id
    WHERE o.id = p_operator_id AND o.open_id = p_open_id
      AND o.status = 'active' AND o.role IN ('owner','admin','moderator','analyst')
      AND s.fingerprint = p_fingerprint AND s.app_id = p_app_id
      AND s.revoked_at IS NULL AND s.expires_at > now()
      AND circles_admin.supabase_session_allowed(s.fingerprint::text)
      AND (NOT p_require_private OR (v_source_role = 'admin' AND o.role IN ('owner','admin')))
    LIMIT 1);
END;
$unscoped_read_allowed$;

REVOKE ALL ON FUNCTION circles_admin.unscoped_read_allowed(uuid,text,text,text,boolean)
  FROM PUBLIC, anon, authenticated, service_role, circles_admin_native_executor;
GRANT EXECUTE ON FUNCTION circles_admin.unscoped_read_allowed(uuid,text,text,text,boolean)
  TO circles_admin_runtime;
COMMIT;
