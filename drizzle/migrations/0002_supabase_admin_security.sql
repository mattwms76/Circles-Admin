-- Author: Grok
-- Supabase administrator security hardening for the selected circles_app model.
--
-- Apply only after 0001_circles_admin_schema.sql, circles-admin-grants.sql, and
-- circles-admin-parity-grants.sql. This is additive to the mobile model: it does
-- not alter circles_app_runtime grants or its existing runtime policies.
--
-- Managed Supabase Auth note: auth is owned by supabase_admin. The approved
-- postgres principal has existing USAGE (without grant option) plus the exact
-- table SELECT authority required below, but cannot delegate schema access to a
-- sealed executor. Therefore the three fixed, schema-qualified helpers below are
-- intentionally owned by postgres (a NONSUPERUSER CREATEROLE BYPASSRLS owner).
-- They have locked search paths, no caller-controlled SQL, and no PUBLIC,
-- anon, or authenticated EXECUTE privilege. Do not replace them with auth JWT
-- metadata checks or grant membership in authenticated/service_role.
BEGIN;

DO $preflight$
DECLARE
  v_role record;
BEGIN
  SELECT rolsuper, rolcreaterole, rolbypassrls
  INTO v_role
  FROM pg_catalog.pg_roles
  WHERE rolname = current_user;

  IF NOT FOUND OR current_user <> 'postgres' OR v_role.rolsuper OR NOT v_role.rolcreaterole OR NOT v_role.rolbypassrls THEN
    RAISE EXCEPTION
      'Supabase admin security migration requires the non-superuser postgres owner with CREATEROLE and BYPASSRLS';
  END IF;

  IF NOT has_schema_privilege(current_user, 'auth', 'USAGE')
     OR NOT has_column_privilege(current_user, 'auth.users', 'id', 'SELECT')
     OR NOT has_column_privilege(current_user, 'auth.users', 'id', 'REFERENCES')
     OR NOT has_column_privilege(current_user, 'auth.users', 'banned_until', 'SELECT')
     OR NOT has_column_privilege(current_user, 'auth.users', 'deleted_at', 'SELECT')
     OR NOT has_column_privilege(current_user, 'auth.sessions', 'id', 'SELECT')
     OR NOT has_column_privilege(current_user, 'auth.sessions', 'user_id', 'SELECT')
     OR NOT has_column_privilege(current_user, 'auth.sessions', 'aal', 'SELECT')
     OR NOT has_column_privilege(current_user, 'auth.sessions', 'not_after', 'SELECT') THEN
    RAISE EXCEPTION
      'postgres must already have auth schema USAGE, auth.users(id) REFERENCES, and exact Auth SELECT columns; this migration must not delegate auth schema usage';
  END IF;

  IF NOT has_schema_privilege(current_user, 'circles_admin', 'USAGE')
     OR NOT has_schema_privilege(current_user, 'circles_app', 'USAGE') THEN
    RAISE EXCEPTION 'circles_admin and circles_app must be installed before Supabase auth hardening';
  END IF;
END;
$preflight$;

-- Keep the admin-plane schema private. The dedicated runtime and sealed native
-- executor retain their existing USAGE grants from the preceding installation.
REVOKE ALL ON SCHEMA circles_admin FROM PUBLIC, anon, authenticated;
REVOKE CREATE ON SCHEMA circles_admin FROM PUBLIC, anon, authenticated,
  circles_admin_runtime, circles_admin_native_executor;

-- A mapping is provisioned/revoked only by the database owner. It intentionally
-- does not change an operator's operator open_id or the selected source identity.
CREATE TABLE IF NOT EXISTS circles_admin.auth_subjects (
  auth_user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  operator_id uuid NOT NULL UNIQUE REFERENCES circles_admin.operators(id) ON DELETE RESTRICT,
  status varchar(16) NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'revoked'))
);

-- Provider-session history is attached to the durable application session. There
-- is deliberately no FK to auth.sessions: provider logout or hard deletion must
-- make authorization fail while retaining the binding as revocation evidence.
CREATE TABLE IF NOT EXISTS circles_admin.supabase_sessions (
  fingerprint char(64) PRIMARY KEY
    REFERENCES circles_admin.sessions(fingerprint) ON DELETE RESTRICT,
  auth_user_id uuid NOT NULL,
  provider_session_id uuid NOT NULL,
  token_expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS circles_admin_supabase_sessions_subject_idx
  ON circles_admin.supabase_sessions (auth_user_id, provider_session_id);

-- The durable session tag prevents a deleted/missing binding from silently
-- becoming an ordinary operator session. Existing durable sessions keep their recorded provider.
ALTER TABLE circles_admin.sessions
  ADD COLUMN IF NOT EXISTS auth_provider varchar(16) NOT NULL DEFAULT 'email';
DO $session_provider_check$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint
    WHERE conrelid = 'circles_admin.sessions'::regclass
      AND conname = 'circles_admin_sessions_auth_provider_check'
  ) THEN
    ALTER TABLE circles_admin.sessions
      ADD CONSTRAINT circles_admin_sessions_auth_provider_check
      CHECK (auth_provider IN ('email', 'supabase'));
  END IF;
END;
$session_provider_check$;

ALTER TABLE circles_admin.auth_subjects ENABLE ROW LEVEL SECURITY;
ALTER TABLE circles_admin.auth_subjects FORCE ROW LEVEL SECURITY;
ALTER TABLE circles_admin.supabase_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE circles_admin.supabase_sessions FORCE ROW LEVEL SECURITY;

-- No runtime, native executor, API role, or PUBLIC principal can inspect or
-- mutate raw Supabase UUID mappings or provider-session bindings. postgres owns
-- these tables and the fixed helpers below read them under BYPASSRLS.
REVOKE ALL ON circles_admin.auth_subjects, circles_admin.supabase_sessions
  FROM PUBLIC, anon, authenticated, circles_admin_runtime, circles_admin_native_executor;
REVOKE ALL ON ALL TABLES IN SCHEMA circles_admin FROM PUBLIC, anon, authenticated;

-- Replace every legacy PUBLIC-targeted policy on the original six control-plane
-- tables. Named role policies retain the existing console's required operations;
-- no DELETE policy is supplied for mutable control-plane tables.
DO $remove_public_policies$
DECLARE
  v_policy record;
BEGIN
  FOR v_policy IN
    SELECT p.schemaname, p.tablename, p.policyname
    FROM pg_catalog.pg_policies p
    WHERE p.schemaname = 'circles_admin'
      AND p.tablename IN ('operators', 'sessions', 'audit', 'settings', 'entity_state', 'report_reviews')
      AND 'public' = ANY(p.roles)
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I',
      v_policy.policyname, v_policy.schemaname, v_policy.tablename);
  END LOOP;
END;
$remove_public_policies$;

-- Revoke broad legacy control-plane table grants, then restore only the current
-- application SQL contract. In particular, runtime may create/revoke a durable
-- session but cannot tag it as a provider-bound Supabase session.
REVOKE ALL ON circles_admin.operators, circles_admin.sessions, circles_admin.audit,
  circles_admin.settings, circles_admin.entity_state, circles_admin.report_reviews
  FROM circles_admin_runtime;
GRANT SELECT, INSERT, UPDATE ON circles_admin.operators TO circles_admin_runtime;
GRANT SELECT (fingerprint, operator_id, app_id, expires_at, revoked_at)
  ON circles_admin.sessions TO circles_admin_runtime;
GRANT INSERT (fingerprint, operator_id, app_id, expires_at)
  ON circles_admin.sessions TO circles_admin_runtime;
GRANT UPDATE (revoked_at) ON circles_admin.sessions TO circles_admin_runtime;
GRANT SELECT, INSERT ON circles_admin.audit TO circles_admin_runtime;
GRANT SELECT, INSERT, UPDATE ON circles_admin.settings TO circles_admin_runtime;
GRANT SELECT, INSERT, UPDATE ON circles_admin.entity_state TO circles_admin_runtime;
GRANT SELECT, INSERT ON circles_admin.report_reviews TO circles_admin_runtime;

-- Preserve the sealed native executor's exact read/lock/audit contract. It does
-- not receive provider-tag update authority or mutable audit authority.
REVOKE ALL ON circles_admin.operators, circles_admin.sessions, circles_admin.audit
  FROM circles_admin_native_executor;
GRANT SELECT ON circles_admin.operators, circles_admin.sessions
  TO circles_admin_native_executor;
GRANT UPDATE (last_active_at) ON circles_admin.operators
  TO circles_admin_native_executor;
GRANT UPDATE (created_at) ON circles_admin.sessions
  TO circles_admin_native_executor;
GRANT SELECT (actor_operator_id, request_id), INSERT ON circles_admin.audit
  TO circles_admin_native_executor;
REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON circles_admin.audit
  FROM circles_admin_runtime, circles_admin_native_executor;

-- Explicit RLS policies for runtime control-plane behavior.
DROP POLICY IF EXISTS circles_admin_runtime_operators_select ON circles_admin.operators;
DROP POLICY IF EXISTS circles_admin_runtime_operators_insert ON circles_admin.operators;
DROP POLICY IF EXISTS circles_admin_runtime_operators_update ON circles_admin.operators;
CREATE POLICY circles_admin_runtime_operators_select ON circles_admin.operators
  FOR SELECT TO circles_admin_runtime USING (true);
CREATE POLICY circles_admin_runtime_operators_insert ON circles_admin.operators
  FOR INSERT TO circles_admin_runtime WITH CHECK (true);
CREATE POLICY circles_admin_runtime_operators_update ON circles_admin.operators
  FOR UPDATE TO circles_admin_runtime USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS circles_admin_runtime_sessions_select ON circles_admin.sessions;
DROP POLICY IF EXISTS circles_admin_runtime_sessions_insert ON circles_admin.sessions;
DROP POLICY IF EXISTS circles_admin_runtime_sessions_update ON circles_admin.sessions;
CREATE POLICY circles_admin_runtime_sessions_select ON circles_admin.sessions
  FOR SELECT TO circles_admin_runtime USING (true);
CREATE POLICY circles_admin_runtime_sessions_insert ON circles_admin.sessions
  FOR INSERT TO circles_admin_runtime WITH CHECK (auth_provider = 'email');
CREATE POLICY circles_admin_runtime_sessions_update ON circles_admin.sessions
  FOR UPDATE TO circles_admin_runtime USING (true)
  WITH CHECK (auth_provider IN ('email', 'supabase'));

DROP POLICY IF EXISTS circles_admin_runtime_audit_select ON circles_admin.audit;
DROP POLICY IF EXISTS circles_admin_runtime_audit_insert ON circles_admin.audit;
CREATE POLICY circles_admin_runtime_audit_select ON circles_admin.audit
  FOR SELECT TO circles_admin_runtime USING (true);
CREATE POLICY circles_admin_runtime_audit_insert ON circles_admin.audit
  FOR INSERT TO circles_admin_runtime WITH CHECK (
    EXISTS (
      SELECT 1 FROM circles_admin.operators o
      WHERE o.id = actor_operator_id
        AND o.status = 'active'
        AND o.role = actor_role
    )
  );

DROP POLICY IF EXISTS circles_admin_runtime_settings_select ON circles_admin.settings;
DROP POLICY IF EXISTS circles_admin_runtime_settings_insert ON circles_admin.settings;
DROP POLICY IF EXISTS circles_admin_runtime_settings_update ON circles_admin.settings;
CREATE POLICY circles_admin_runtime_settings_select ON circles_admin.settings
  FOR SELECT TO circles_admin_runtime USING (true);
CREATE POLICY circles_admin_runtime_settings_insert ON circles_admin.settings
  FOR INSERT TO circles_admin_runtime WITH CHECK (true);
CREATE POLICY circles_admin_runtime_settings_update ON circles_admin.settings
  FOR UPDATE TO circles_admin_runtime USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS circles_admin_runtime_entity_state_select ON circles_admin.entity_state;
DROP POLICY IF EXISTS circles_admin_runtime_entity_state_insert ON circles_admin.entity_state;
DROP POLICY IF EXISTS circles_admin_runtime_entity_state_update ON circles_admin.entity_state;
CREATE POLICY circles_admin_runtime_entity_state_select ON circles_admin.entity_state
  FOR SELECT TO circles_admin_runtime USING (true);
CREATE POLICY circles_admin_runtime_entity_state_insert ON circles_admin.entity_state
  FOR INSERT TO circles_admin_runtime WITH CHECK (true);
CREATE POLICY circles_admin_runtime_entity_state_update ON circles_admin.entity_state
  FOR UPDATE TO circles_admin_runtime USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS circles_admin_runtime_report_reviews_select ON circles_admin.report_reviews;
DROP POLICY IF EXISTS circles_admin_runtime_report_reviews_insert ON circles_admin.report_reviews;
CREATE POLICY circles_admin_runtime_report_reviews_select ON circles_admin.report_reviews
  FOR SELECT TO circles_admin_runtime USING (true);
CREATE POLICY circles_admin_runtime_report_reviews_insert ON circles_admin.report_reviews
  FOR INSERT TO circles_admin_runtime WITH CHECK (true);

-- Preserve explicit executor SELECT/INSERT and restrictive lock-only UPDATE
-- checks. Companion permissive UPDATE policies qualify required row locks after
-- old PUBLIC policies are removed; restrictive WITH CHECK(false) and the trigger
-- both reject actual native-executor control-plane metadata writes.
CREATE OR REPLACE FUNCTION circles_admin.reject_native_control_lock_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $native_lock_guard$
BEGIN
  IF current_user = 'circles_admin_native_executor' THEN
    RAISE EXCEPTION 'circles_admin native executor has lock-only control-plane privileges';
  END IF;
  RETURN NEW;
END;
$native_lock_guard$;
DROP TRIGGER IF EXISTS circles_admin_native_operators_lock_only ON circles_admin.operators;
CREATE TRIGGER circles_admin_native_operators_lock_only
  BEFORE UPDATE ON circles_admin.operators
  FOR EACH ROW EXECUTE FUNCTION circles_admin.reject_native_control_lock_mutation();
DROP TRIGGER IF EXISTS circles_admin_native_sessions_lock_only ON circles_admin.sessions;
CREATE TRIGGER circles_admin_native_sessions_lock_only
  BEFORE UPDATE ON circles_admin.sessions
  FOR EACH ROW EXECUTE FUNCTION circles_admin.reject_native_control_lock_mutation();
REVOKE ALL ON FUNCTION circles_admin.reject_native_control_lock_mutation() FROM PUBLIC, anon, authenticated;

DROP POLICY IF EXISTS circles_admin_native_operators_read ON circles_admin.operators;
DROP POLICY IF EXISTS circles_admin_native_sessions_read ON circles_admin.sessions;
DROP POLICY IF EXISTS circles_admin_native_audit_read ON circles_admin.audit;
DROP POLICY IF EXISTS circles_admin_native_audit_append ON circles_admin.audit;
CREATE POLICY circles_admin_native_operators_read ON circles_admin.operators
  FOR SELECT TO circles_admin_native_executor USING (true);
CREATE POLICY circles_admin_native_sessions_read ON circles_admin.sessions
  FOR SELECT TO circles_admin_native_executor USING (true);
CREATE POLICY circles_admin_native_audit_read ON circles_admin.audit
  FOR SELECT TO circles_admin_native_executor USING (true);
CREATE POLICY circles_admin_native_audit_append ON circles_admin.audit
  FOR INSERT TO circles_admin_native_executor WITH CHECK (true);
DROP POLICY IF EXISTS circles_admin_native_operators_lock ON circles_admin.operators;
DROP POLICY IF EXISTS circles_admin_native_sessions_lock ON circles_admin.sessions;
DROP POLICY IF EXISTS circles_admin_native_operators_lock_permissive ON circles_admin.operators;
DROP POLICY IF EXISTS circles_admin_native_sessions_lock_permissive ON circles_admin.sessions;
CREATE POLICY circles_admin_native_operators_lock_permissive ON circles_admin.operators
  FOR UPDATE TO circles_admin_native_executor USING (true) WITH CHECK (true);
CREATE POLICY circles_admin_native_sessions_lock_permissive ON circles_admin.sessions
  FOR UPDATE TO circles_admin_native_executor USING (true) WITH CHECK (true);
CREATE POLICY circles_admin_native_operators_lock ON circles_admin.operators AS RESTRICTIVE
  FOR UPDATE TO circles_admin_native_executor USING (true) WITH CHECK (false);
CREATE POLICY circles_admin_native_sessions_lock ON circles_admin.sessions AS RESTRICTIVE
  FOR UPDATE TO circles_admin_native_executor USING (true) WITH CHECK (false);

-- Fixed postgres-owned helpers. Fully qualified relation names avoid resolving
-- attacker-controlled objects even if a caller changes its own search_path.
CREATE OR REPLACE FUNCTION circles_admin.lookup_supabase_operator(
  p_auth_user_id uuid,
  p_provider_session_id uuid,
  p_token_expires_at timestamptz
) RETURNS TABLE(
  id uuid,
  name text,
  email text,
  open_id text,
  role text,
  status text
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, circles_admin, auth
AS $lookup$
  SELECT
    o.id,
    o.name::text,
    o.email::text,
    o.open_id::text,
    o.role::text,
    o.status::text
  FROM circles_admin.auth_subjects AS subject
  JOIN circles_admin.operators AS o
    ON o.id = subject.operator_id
  JOIN circles_app.users AS source_user
    ON source_user."openId" = o.open_id
  JOIN auth.users AS auth_user
    ON auth_user.id = subject.auth_user_id
  JOIN auth.sessions AS provider_session
    ON provider_session.id = p_provider_session_id
   AND provider_session.user_id = subject.auth_user_id
  WHERE subject.auth_user_id = p_auth_user_id
    AND subject.status = 'active'
    AND o.status = 'active'
    AND auth_user.deleted_at IS NULL
    AND (auth_user.banned_until IS NULL OR auth_user.banned_until <= now())
    AND provider_session.aal::text = 'aal2'
    AND (provider_session.not_after IS NULL OR provider_session.not_after > now())
    AND p_token_expires_at > now()
  LIMIT 1
$lookup$;

CREATE OR REPLACE FUNCTION circles_admin.bind_supabase_session(
  p_fingerprint text,
  p_auth_user_id uuid,
  p_provider_session_id uuid,
  p_token_expires_at timestamptz
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, circles_admin, auth
AS $bind$
DECLARE
  v_session record;
  v_existing record;
BEGIN
  IF p_fingerprint !~ '^[a-f0-9]{64}$' OR p_token_expires_at <= now() THEN
    RAISE EXCEPTION 'SUPABASE_BINDING_FORBIDDEN invalid durable session or provider expiry'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT s.fingerprint, s.operator_id, s.expires_at, s.revoked_at, s.auth_provider
  INTO v_session
  FROM circles_admin.sessions AS s
  WHERE s.fingerprint = p_fingerprint
  FOR UPDATE;

  IF NOT FOUND
     OR v_session.revoked_at IS NOT NULL
     OR v_session.expires_at <= now()
     OR v_session.expires_at > p_token_expires_at THEN
    RAISE EXCEPTION 'SUPABASE_BINDING_FORBIDDEN durable session is unavailable or exceeds provider expiry'
      USING ERRCODE = 'P0001';
  END IF;

  -- Re-check the full link immediately before binding, including the selected
  -- source identity. The backend's online token validation remains mandatory.
  PERFORM 1
  FROM circles_admin.auth_subjects AS subject
  JOIN circles_admin.operators AS o
    ON o.id = subject.operator_id
  JOIN circles_app.users AS source_user
    ON source_user."openId" = o.open_id
  JOIN auth.users AS auth_user
    ON auth_user.id = subject.auth_user_id
  JOIN auth.sessions AS provider_session
    ON provider_session.id = p_provider_session_id
   AND provider_session.user_id = subject.auth_user_id
  WHERE subject.auth_user_id = p_auth_user_id
    AND subject.operator_id = v_session.operator_id
    AND subject.status = 'active'
    AND o.status = 'active'
    AND auth_user.deleted_at IS NULL
    AND (auth_user.banned_until IS NULL OR auth_user.banned_until <= now())
    AND provider_session.aal::text = 'aal2'
    AND (provider_session.not_after IS NULL OR provider_session.not_after > now())
    AND p_token_expires_at > now();

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SUPABASE_BINDING_FORBIDDEN active linked operator and live aal2 provider session are required'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT b.auth_user_id, b.provider_session_id, b.token_expires_at
  INTO v_existing
  FROM circles_admin.supabase_sessions AS b
  WHERE b.fingerprint = p_fingerprint
  FOR UPDATE;

  IF FOUND THEN
    IF v_session.auth_provider <> 'supabase'
       OR v_existing.auth_user_id IS DISTINCT FROM p_auth_user_id
       OR v_existing.provider_session_id IS DISTINCT FROM p_provider_session_id
       OR v_existing.token_expires_at IS DISTINCT FROM p_token_expires_at THEN
      RAISE EXCEPTION 'SUPABASE_BINDING_FORBIDDEN durable session already has a different provider binding'
        USING ERRCODE = 'P0001';
    END IF;
    RETURN;
  END IF;

  IF v_session.auth_provider <> 'email' THEN
    RAISE EXCEPTION 'SUPABASE_BINDING_FORBIDDEN durable session provider state is invalid'
      USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO circles_admin.supabase_sessions (
    fingerprint, auth_user_id, provider_session_id, token_expires_at
  ) VALUES (
    p_fingerprint, p_auth_user_id, p_provider_session_id, p_token_expires_at
  );

  UPDATE circles_admin.sessions
  SET auth_provider = 'supabase'
  WHERE fingerprint = p_fingerprint
    AND auth_provider = 'email';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SUPABASE_BINDING_FORBIDDEN durable session provider state changed concurrently'
      USING ERRCODE = 'P0001';
  END IF;
END;
$bind$;

CREATE OR REPLACE FUNCTION circles_admin.supabase_session_allowed(
  p_fingerprint text
) RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, circles_admin, auth
AS $allowed$
  SELECT EXISTS (
    SELECT 1
    FROM circles_admin.sessions AS s
    WHERE s.fingerprint = p_fingerprint
      AND s.revoked_at IS NULL
      AND s.expires_at > now()
      AND (
        s.auth_provider = 'email'
        OR (
          s.auth_provider = 'supabase'
          AND EXISTS (
            SELECT 1
            FROM circles_admin.supabase_sessions AS binding
            JOIN circles_admin.auth_subjects AS subject
              ON subject.auth_user_id = binding.auth_user_id
            JOIN circles_admin.operators AS o
              ON o.id = subject.operator_id
             AND o.id = s.operator_id
            JOIN circles_app.users AS source_user
              ON source_user."openId" = o.open_id
            JOIN auth.users AS auth_user
              ON auth_user.id = binding.auth_user_id
            JOIN auth.sessions AS provider_session
              ON provider_session.id = binding.provider_session_id
             AND provider_session.user_id = binding.auth_user_id
            WHERE binding.fingerprint = s.fingerprint
              AND binding.token_expires_at > now()
              AND subject.status = 'active'
              AND o.status = 'active'
              AND auth_user.deleted_at IS NULL
              AND (auth_user.banned_until IS NULL OR auth_user.banned_until <= now())
              AND provider_session.aal::text = 'aal2'
              AND (provider_session.not_after IS NULL OR provider_session.not_after > now())
          )
        )
      )
  )
$allowed$;

-- Session reads are the durable revocation enforcement point. Existing operator
-- sessions remain visible only while live; a tagged Supabase session requires a
-- currently valid mapping, provider user/session, AAL2 and both expiries. The
-- postgres-owned helper avoids recursive RLS; only the two backend roles have EXECUTE.
DROP POLICY IF EXISTS circles_admin_sessions_provider_allowed ON circles_admin.sessions;
CREATE POLICY circles_admin_sessions_provider_allowed ON circles_admin.sessions AS RESTRICTIVE
  FOR SELECT TO circles_admin_runtime, circles_admin_native_executor
  USING (circles_admin.supabase_session_allowed(fingerprint::text));

-- New tables have no caller policy. The runtime uses only the two fixed helpers.
-- Helper ACLs are explicit because PostgreSQL otherwise grants PUBLIC EXECUTE by
-- default. PostgreSQL checks EXECUTE while evaluating an RLS expression, so the
-- boolean predicate is available only to the two trusted backend roles; it
-- returns no Auth fields and remains unavailable to PUBLIC/anon/authenticated.
REVOKE ALL ON FUNCTION circles_admin.lookup_supabase_operator(uuid, uuid, timestamptz)
  FROM PUBLIC, anon, authenticated, circles_admin_native_executor;
REVOKE ALL ON FUNCTION circles_admin.bind_supabase_session(text, uuid, uuid, timestamptz)
  FROM PUBLIC, anon, authenticated, circles_admin_native_executor;
REVOKE ALL ON FUNCTION circles_admin.supabase_session_allowed(text)
  FROM PUBLIC, anon, authenticated, circles_admin_runtime, circles_admin_native_executor;
GRANT EXECUTE ON FUNCTION circles_admin.lookup_supabase_operator(uuid, uuid, timestamptz)
  TO circles_admin_runtime;
GRANT EXECUTE ON FUNCTION circles_admin.bind_supabase_session(text, uuid, uuid, timestamptz)
  TO circles_admin_runtime;
GRANT EXECUTE ON FUNCTION circles_admin.supabase_session_allowed(text)
  TO circles_admin_runtime, circles_admin_native_executor;

-- Every selected mobile table already has RLS. Add a restrictive deny for the
-- Supabase API roles without changing any circles_app_runtime privilege or policy.
DO $source_deny$
DECLARE
  v_table text;
  v_count integer;
BEGIN
  SELECT count(*) INTO v_count
  FROM pg_catalog.pg_tables
  WHERE schemaname = 'circles_app';
  IF v_count <> 27 THEN
    RAISE EXCEPTION 'Expected exactly 27 selected circles_app tables, found %', v_count;
  END IF;

  FOR v_table IN
    SELECT tablename
    FROM pg_catalog.pg_tables
    WHERE schemaname = 'circles_app'
    ORDER BY tablename
  LOOP
    EXECUTE format(
      'DROP POLICY IF EXISTS circles_app_deny_anon_authenticated ON circles_app.%I',
      v_table
    );
    EXECUTE format(
      'CREATE POLICY circles_app_deny_anon_authenticated ON circles_app.%I AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false)',
      v_table
    );
  END LOOP;
END;
$source_deny$;

COMMIT;
