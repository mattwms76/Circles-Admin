-- PREPARED ONLY — do not execute without explicit change approval, a fresh
-- owner/catalog review, coordinated server activation, and a PostgreSQL 17 rehearsal.
-- Immutable installed baseline: integration/circles-admin-security-install.sql
-- SHA-256: db5ba7c69e8b4e403359c8721c2aa7791e0b79c21245d82d2fae37855c5a44e5
--
-- AUTH-20261027-02 successor. This replaces the sealed routine interface only:
-- each runtime-callable native function and both runtime helpers require the
-- server-derived application ID. native_require_actor binds that value to the
-- durable session row. No source table, RLS policy, raw source-table grant,
-- provider binding, role posture, or account row is created or changed by this
-- prepared artifact. It intentionally has no migration-runner registration.
--
-- Coordinated rollout: the current server calls only the successor signatures.
-- Before this artifact is approved/applied, native write readiness must remain
-- false; do not fall back to the legacy unbound routines. Applying this draft
-- requires a source deployment that passes ENV.appId to all named calls in the
-- same controlled release window.
BEGIN;
-- Execution is approved only for PostgreSQL 17.x. This must run before every
-- persistent CREATE OR REPLACE FUNCTION or DROP FUNCTION in this transaction.
DO $pg17_version_preflight$
DECLARE
  v_server_version_num integer := pg_catalog.current_setting('server_version_num')::integer;
BEGIN
  IF v_server_version_num < 170000 OR v_server_version_num >= 180000 THEN
    RAISE EXCEPTION USING
      ERRCODE = 'P0001',
      MESSAGE = 'PostgreSQL 17.x is required for this prepared artifact',
      DETAIL = 'server_version_num must be >= 170000 and < 180000.';
  END IF;
END;
$pg17_version_preflight$;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
SET LOCAL search_path = pg_catalog;

DO $preflight$
DECLARE
  v_executor oid;
  v_runtime oid;
  v_schema_owner oid;
  v_postgres oid;
  v_expected record;
  v_lock record;
  v_proc pg_catalog.pg_proc%ROWTYPE;
  v_acl record;
  v_count integer;
  v_relid oid;
  v_rls boolean;
  v_force_rls boolean;
BEGIN
  SELECT oid INTO v_postgres
    FROM pg_catalog.pg_roles WHERE rolname = 'postgres' LIMIT 1;
  SELECT oid INTO v_executor
    FROM pg_catalog.pg_roles WHERE rolname = 'circles_admin_native_executor' LIMIT 1;
  SELECT oid INTO v_runtime
    FROM pg_catalog.pg_roles WHERE rolname = 'circles_admin_runtime' LIMIT 1;
  SELECT nspowner INTO v_schema_owner
    FROM pg_catalog.pg_namespace WHERE nspname = 'circles_admin' LIMIT 1;
  IF current_user <> 'postgres'
     OR v_postgres IS NULL
     OR v_executor IS NULL
     OR v_runtime IS NULL
     OR v_schema_owner IS DISTINCT FROM v_postgres THEN
    RAISE EXCEPTION 'Native app-binding successor requires the saved postgres schema owner and sealed roles';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles r
     WHERE r.oid = v_executor
       AND (r.rolcanlogin OR r.rolsuper OR r.rolcreaterole OR r.rolbypassrls OR r.rolinherit)
  ) THEN
    RAISE EXCEPTION 'Native executor role posture differs from the sealed baseline';
  END IF;
  IF pg_catalog.pg_has_role(v_runtime, v_executor, 'SET')
     OR pg_catalog.pg_has_role(v_runtime, v_executor, 'MEMBER') THEN
    RAISE EXCEPTION 'Admin runtime may not SET or inherit the native executor';
  END IF;
  FOR v_expected IN
    SELECT * FROM (VALUES
      ('native_require_actor'::name, 'uuid, text, text'::text, false),
      ('native_append_audit'::name, 'uuid, text, text, integer, uuid, text, text, text, text, text, jsonb'::text, false),
      ('native_profile_correct'::name, 'uuid, text, text, uuid, text, text, integer, text, text, text'::text, true),
      ('native_circle_home'::name, 'uuid, text, text, uuid, text, text, integer, text, jsonb'::text, true),
      ('native_circle_pin'::name, 'uuid, text, text, uuid, text, text, integer, integer'::text, true),
      ('native_membership_approve'::name, 'uuid, text, text, uuid, text, text, integer, integer'::text, true),
      ('native_membership_role'::name, 'uuid, text, text, uuid, text, text, integer, integer, text'::text, true),
      ('native_membership_remove'::name, 'uuid, text, text, uuid, text, text, integer, integer'::text, true),
      ('native_moderation_resolve'::name, 'uuid, text, text, uuid, text, text, integer, integer, text'::text, true),
      ('native_stream_force_end'::name, 'uuid, text, text, uuid, text, text, integer'::text, true),
      ('native_circle_home_read'::name, 'uuid, text, text, integer'::text, true),
      ('native_assert_replay'::name, 'uuid, text, text, text, integer, integer'::text, true)
    ) AS expected(proname, argtypes, runtime_callable)
  LOOP
    SELECT count(*) INTO v_count
      FROM pg_catalog.pg_proc p
      JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'circles_admin'
       AND p.proname = v_expected.proname
       AND p.prokind = 'f';
    IF v_count <> 1 THEN
      RAISE EXCEPTION 'Legacy native function % must have exactly one reviewed signature before successor application',
        v_expected.proname;
    END IF;
    SELECT p.* INTO v_proc
      FROM pg_catalog.pg_proc p
      JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'circles_admin'
       AND p.proname = v_expected.proname
       AND p.prokind = 'f'
       AND pg_catalog.oidvectortypes(p.proargtypes) = v_expected.argtypes
     LIMIT 1;
    IF NOT FOUND
       OR v_proc.proowner <> v_executor
       OR NOT v_proc.prosecdef
       OR NOT ('search_path=pg_catalog, circles_admin, circles_app' = ANY(COALESCE(v_proc.proconfig, ARRAY[]::text[])))
       OR pg_catalog.has_function_privilege('public', v_proc.oid, 'EXECUTE')
       OR (v_expected.runtime_callable
           AND NOT pg_catalog.has_function_privilege(v_runtime, v_proc.oid, 'EXECUTE'))
       OR (NOT v_expected.runtime_callable
           AND pg_catalog.has_function_privilege(v_runtime, v_proc.oid, 'EXECUTE')) THEN
      RAISE EXCEPTION 'Legacy native function % does not match the sealed owner/definer/path/ACL contract',
        v_expected.proname;
    END IF;
    FOR v_acl IN
      SELECT acl.*
        FROM pg_catalog.aclexplode(COALESCE(v_proc.proacl, pg_catalog.acldefault('f', v_proc.proowner))) acl
       WHERE acl.privilege_type = 'EXECUTE'
    LOOP
      IF v_acl.grantee = 0
         OR (v_acl.grantee <> v_proc.proowner
             AND (NOT v_expected.runtime_callable OR v_acl.grantee <> v_runtime)) THEN
        RAISE EXCEPTION 'Legacy native function % has an unreviewed EXECUTE grantee',
          v_expected.proname;
      END IF;
    END LOOP;
  END LOOP;
  FOR v_lock IN
    SELECT *
    FROM (VALUES
      ('circles_app'::name, 'users'::name, 'circles_admin_native_users_lock_only'::name, false),
      ('circles_admin'::name, 'operators'::name, 'circles_admin_native_operators_lock'::name, true),
      ('circles_admin'::name, 'sessions'::name, 'circles_admin_native_sessions_lock'::name, true)
    ) AS lock_contract(schema_name, relation_name, policy_name, expected_force_rls)
  LOOP
    SELECT c.oid, c.relrowsecurity, c.relforcerowsecurity
      INTO v_relid, v_rls, v_force_rls
      FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = v_lock.schema_name
       AND c.relname = v_lock.relation_name
       AND c.relkind IN ('r', 'p')
     LIMIT 1;
    IF v_relid IS NULL OR NOT v_rls
       OR v_force_rls IS DISTINCT FROM v_lock.expected_force_rls THEN
      RAISE EXCEPTION 'Required native lock relation %.% has changed its preserved RLS setting',
        v_lock.schema_name, v_lock.relation_name;
    END IF;
    SELECT count(*) INTO v_count
      FROM pg_catalog.pg_policy p
     WHERE p.polrelid = v_relid
       AND p.polname = v_lock.policy_name
       AND NOT p.polpermissive
       AND p.polcmd = 'w'
       AND p.polroles = ARRAY[v_executor]::oid[]
       AND pg_catalog.pg_get_expr(p.polqual, p.polrelid) IN ('true', '(true)')
       AND pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid) IN ('false', '(false)');
    IF v_count <> 1 THEN
      RAISE EXCEPTION 'Required native lock policy %.% is absent or differs',
        v_lock.schema_name, v_lock.policy_name;
    END IF;
  END LOOP;
END;
$preflight$;

-- The creator retains only the same transaction-local SET capability used by
-- the immutable installer. It is restored before commit and does not grant the
-- runtime any executor membership or SET capability.
DO $ownership_setup$
BEGIN
  PERFORM set_config('circles_admin.native_app_binding_principal', current_user, true);
  PERFORM set_config('circles_admin.native_app_binding_had_set', pg_has_role(current_user, 'circles_admin_native_executor', 'SET')::text, true);
  PERFORM set_config('circles_admin.native_app_binding_had_member', pg_has_role(current_user, 'circles_admin_native_executor', 'MEMBER')::text, true);
  PERFORM set_config('circles_admin.native_app_binding_had_create', has_schema_privilege('circles_admin_native_executor', 'circles_admin', 'CREATE')::text, true);
  IF NOT pg_has_role(current_user, 'circles_admin_native_executor', 'SET') THEN
    EXECUTE format('GRANT circles_admin_native_executor TO %I WITH SET TRUE, INHERIT FALSE', current_user);
  END IF;
  IF NOT has_schema_privilege('circles_admin_native_executor', 'circles_admin', 'CREATE') THEN
    GRANT CREATE ON SCHEMA circles_admin TO circles_admin_native_executor;
  END IF;
END;
$ownership_setup$;
SELECT set_config('role', 'circles_admin_native_executor', true);

CREATE OR REPLACE FUNCTION circles_admin.native_require_actor(
  p_operator_id uuid,
  p_open_id text,
  p_session_fingerprint text,
  p_app_id text
) RETURNS TABLE(source_user_id integer, operator_name text, operator_role text, source_role text)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, circles_admin, circles_app
AS $$
BEGIN
  SELECT u.id, o.name, o.role, u.role::text
  INTO source_user_id, operator_name, operator_role, source_role
  FROM circles_admin.operators o
  JOIN circles_admin.sessions s ON s.operator_id = o.id
  JOIN circles_app.users u ON u."openId" = o.open_id
  WHERE o.id = p_operator_id
    AND o.open_id = p_open_id
    AND s.fingerprint = p_session_fingerprint
    AND p_app_id IS NOT NULL
    AND p_app_id <> ''
    AND s.app_id = p_app_id
    AND s.revoked_at IS NULL
    AND s.expires_at > now()
    AND o.status = 'active'
  FOR UPDATE OF o, s, u;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN active operator, app-bound session, and source actor are required' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION circles_admin.native_append_audit(
  p_actor_operator_id uuid,
  p_actor_name text,
  p_actor_role text,
  p_source_user_id integer,
  p_request_id uuid,
  p_request_digest text,
  p_action text,
  p_target_kind text,
  p_target_id text,
  p_note text,
  p_metadata jsonb
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, circles_admin, circles_app
AS $$
DECLARE
  -- ECMAScript String.prototype.trim whitespace and line terminators. Keep
  -- this inline because the sealed executor's callable/helper allowlist is
  -- intentionally closed.
  v_trim_chars constant text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  v_note text := btrim(p_note, v_trim_chars);
BEGIN
  IF p_note IS NULL OR p_request_digest !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'NATIVE_BAD_REQUEST request digest is invalid' USING ERRCODE = 'P0001';
  END IF;
  -- Source moderation decisions permit a blank, trimmed note. Every other
  -- native audit action retains the existing nonblank five-code-point rule.
  IF char_length(v_note) > 500
     OR (p_action <> 'moderation.resolve' AND char_length(v_note) < 5) THEN
    RAISE EXCEPTION 'NATIVE_BAD_REQUEST note length is invalid' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (
    SELECT 1 FROM circles_admin.audit
    WHERE actor_operator_id = p_actor_operator_id AND request_id = p_request_id
  ) THEN
    RAISE EXCEPTION 'NATIVE_CONFLICT request id has already been used' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO circles_admin.audit (
    id, actor_operator_id, actor_name, actor_role, request_id, action,
    target_kind, target_id, note, request_digest, request_metadata
  ) VALUES (
    p_request_id, p_actor_operator_id, p_actor_name, p_actor_role, p_request_id,
    p_action, p_target_kind, p_target_id, v_note, p_request_digest,
    jsonb_build_object(
      'sourceUserId', p_source_user_id,
      'noteCodePoints', char_length(v_note),
      'metadata', COALESCE(p_metadata, '{}'::jsonb)
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION circles_admin.native_profile_correct(
  p_operator_id uuid, p_open_id text, p_session_fingerprint text, p_app_id text, p_request_id uuid,
  p_request_digest text, p_note text, p_target_user_id integer,
  p_name text, p_handle text, p_bio text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, circles_admin, circles_app
AS $$
DECLARE
  v_actor record;
  v_target record;
  -- ECMAScript String.prototype.trim whitespace and line terminators. Do not
  -- introduce a callable helper: the executor's helper allowlist is sealed.
  v_trim_chars constant text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  v_name text := btrim(p_name, v_trim_chars);
  v_raw_handle text := btrim(p_handle, v_trim_chars);
  v_handle text := lower(regexp_replace(v_raw_handle, '^@+', ''));
  v_bio text := btrim(p_bio, v_trim_chars);
  v_name_utf16_length integer;
  v_bio_utf16_length integer;
BEGIN
  SELECT * INTO v_actor FROM circles_admin.native_require_actor(p_operator_id, p_open_id, p_session_fingerprint, p_app_id);
  IF v_actor.operator_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN profile correction requires owner or admin' USING ERRCODE = 'P0001';
  END IF;
  -- PostgreSQL text length is Unicode-code-point based. Sum one unit per
  -- code point plus one extra for each astral code point to match JavaScript
  -- String.length (UTF-16 code units) exactly for valid PostgreSQL UTF-8 text.
  SELECT COALESCE(sum(CASE WHEN ascii(substr(v_name, position, 1)) > 65535 THEN 2 ELSE 1 END), 0)::integer
    INTO v_name_utf16_length
    FROM generate_series(1, char_length(v_name)) AS code_point(position);
  SELECT COALESCE(sum(CASE WHEN ascii(substr(v_bio, position, 1)) > 65535 THEN 2 ELSE 1 END), 0)::integer
    INTO v_bio_utf16_length
    FROM generate_series(1, char_length(v_bio)) AS code_point(position);
  IF p_name IS NULL OR p_handle IS NULL OR p_bio IS NULL
     OR v_name_utf16_length < 1 OR v_name_utf16_length > 120
     -- The raw handle regex is ASCII-only, so PostgreSQL character length and
     -- UTF-16 code-unit length are identical after the source trim.
     OR char_length(v_raw_handle) < 2 OR char_length(v_raw_handle) > 48
     OR v_raw_handle !~ '^@?[a-zA-Z0-9_.-]+$'
     OR char_length(v_handle) < 1 OR char_length(v_handle) > 48
     OR v_handle !~ '^[a-z0-9_.-]+$' OR v_bio_utf16_length > 2000 THEN
    RAISE EXCEPTION 'NATIVE_BAD_REQUEST public profile fields are invalid' USING ERRCODE = 'P0001';
  END IF;
  SELECT u.id, u.role::text AS source_role,
         EXISTS (SELECT 1 FROM circles_admin.operators o WHERE o.open_id = u."openId" AND o.status = 'active') AS is_operator
  INTO v_target
  FROM circles_app.users u WHERE u.id = p_target_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NATIVE_NOT_FOUND profile target was not found' USING ERRCODE = 'P0001';
  END IF;
  IF v_target.id = v_actor.source_user_id OR v_target.source_role = 'admin' OR v_target.is_operator THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN self, platform-admin, and operator profiles are protected' USING ERRCODE = 'P0001';
  END IF;
  UPDATE circles_app.profiles
  SET name = v_name, handle = v_handle, bio = v_bio, "updatedAt" = now()
  WHERE "userId" = p_target_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NATIVE_NOT_FOUND profile target was not found' USING ERRCODE = 'P0001';
  END IF;
  PERFORM circles_admin.native_append_audit(
    p_operator_id, v_actor.operator_name, v_actor.operator_role, v_actor.source_user_id,
    p_request_id, p_request_digest, 'profile.correct', 'user', p_target_user_id::text, p_note,
    jsonb_build_object('targetUserId', p_target_user_id)
  );
END;
$$;

CREATE OR REPLACE FUNCTION circles_admin.native_circle_home(
  p_operator_id uuid, p_open_id text, p_session_fingerprint text, p_app_id text, p_request_id uuid,
  p_request_digest text, p_note text, p_circle_id integer, p_welcome_message text, p_rules jsonb
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, circles_admin, circles_app
AS $$
DECLARE
  v_actor record;
  v_rule_value jsonb;
  v_rule text;
  v_rule_key text;
  v_rules jsonb := '[]'::jsonb;
  v_seen text[] := ARRAY[]::text[];
  v_trim_chars constant text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  v_welcome text := btrim(p_welcome_message, v_trim_chars);
BEGIN
  SELECT * INTO v_actor FROM circles_admin.native_require_actor(p_operator_id, p_open_id, p_session_fingerprint, p_app_id);
  IF v_actor.operator_role = 'analyst' THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN analyst cannot manage circle home' USING ERRCODE = 'P0001';
  END IF;
  PERFORM 1 FROM circles_app.circles WHERE id = p_circle_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_NOT_FOUND circle was not found' USING ERRCODE = 'P0001'; END IF;
  PERFORM 1 FROM circles_app.memberships
  WHERE "circleId" = p_circle_id AND "userId" = v_actor.source_user_id AND role IN ('owner', 'moderator');
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN current circle owner or moderator is required' USING ERRCODE = 'P0001'; END IF;
  IF jsonb_typeof(p_rules) <> 'array' OR jsonb_array_length(p_rules) > 10 OR char_length(v_welcome) > 2000 THEN
    RAISE EXCEPTION 'NATIVE_BAD_REQUEST circle home content is invalid' USING ERRCODE = 'P0001';
  END IF;
  FOR v_rule_value IN SELECT value FROM jsonb_array_elements(p_rules)
  LOOP
    IF jsonb_typeof(v_rule_value) <> 'string' THEN
      RAISE EXCEPTION 'NATIVE_BAD_REQUEST circle rule must be text' USING ERRCODE = 'P0001';
    END IF;
    v_rule := btrim(v_rule_value #>> '{}', v_trim_chars);
    v_rule_key := translate(v_rule, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz');
    IF v_rule = '' OR char_length(v_rule) > 300 OR v_rule ~ E'[\r\n]' OR v_rule_key = ANY(v_seen) THEN
      RAISE EXCEPTION 'NATIVE_BAD_REQUEST circle rule is invalid' USING ERRCODE = 'P0001';
    END IF;
    v_seen := array_append(v_seen, v_rule_key);
    v_rules := v_rules || jsonb_build_array(v_rule);
  END LOOP;
  UPDATE circles_app.circles
  SET "welcomeMessage" = v_welcome, rules = v_rules, "updatedAt" = now()
  WHERE id = p_circle_id
    AND ("welcomeMessage" IS DISTINCT FROM v_welcome OR rules IS DISTINCT FROM v_rules);
  PERFORM circles_admin.native_append_audit(
    p_operator_id, v_actor.operator_name, v_actor.operator_role, v_actor.source_user_id,
    p_request_id, p_request_digest, 'circle.home', 'circle', p_circle_id::text, p_note,
    jsonb_build_object('circleId', p_circle_id, 'ruleCount', jsonb_array_length(v_rules))
  );
END;
$$;

CREATE OR REPLACE FUNCTION circles_admin.native_circle_pin(
  p_operator_id uuid, p_open_id text, p_session_fingerprint text, p_app_id text, p_request_id uuid,
  p_request_digest text, p_note text, p_circle_id integer, p_post_id integer
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, circles_admin, circles_app
AS $$
DECLARE
  v_actor record;
BEGIN
  SELECT * INTO v_actor FROM circles_admin.native_require_actor(p_operator_id, p_open_id, p_session_fingerprint, p_app_id);
  IF v_actor.operator_role = 'analyst' THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN analyst cannot pin content' USING ERRCODE = 'P0001'; END IF;
  PERFORM 1 FROM circles_app.circles WHERE id = p_circle_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_NOT_FOUND circle was not found' USING ERRCODE = 'P0001'; END IF;
  PERFORM 1 FROM circles_app.memberships
  WHERE "circleId" = p_circle_id AND "userId" = v_actor.source_user_id AND role IN ('owner', 'moderator');
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN current circle owner or moderator is required' USING ERRCODE = 'P0001'; END IF;
  IF p_post_id IS NOT NULL THEN
    PERFORM 1 FROM circles_app.posts WHERE id = p_post_id AND "circleId" = p_circle_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_NOT_FOUND post is unavailable for this circle' USING ERRCODE = 'P0001'; END IF;
  END IF;
  UPDATE circles_app.circles SET "pinnedPostId" = p_post_id, "updatedAt" = now()
  WHERE id = p_circle_id AND "pinnedPostId" IS DISTINCT FROM p_post_id;
  PERFORM circles_admin.native_append_audit(
    p_operator_id, v_actor.operator_name, v_actor.operator_role, v_actor.source_user_id,
    p_request_id, p_request_digest, 'circle.pin', 'circle', p_circle_id::text, p_note,
    jsonb_build_object('circleId', p_circle_id, 'pinnedPostId', p_post_id)
  );
END;
$$;

CREATE OR REPLACE FUNCTION circles_admin.native_membership_approve(
  p_operator_id uuid, p_open_id text, p_session_fingerprint text, p_app_id text, p_request_id uuid,
  p_request_digest text, p_note text, p_circle_id integer, p_target_user_id integer
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, circles_admin, circles_app
AS $$
DECLARE
  v_actor record;
  v_membership_id integer;
  v_target_role text;
  v_enabled boolean := true;
  v_muted boolean := false;
BEGIN
  SELECT * INTO v_actor FROM circles_admin.native_require_actor(p_operator_id, p_open_id, p_session_fingerprint, p_app_id);
  IF v_actor.operator_role = 'analyst' THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN analyst cannot approve membership' USING ERRCODE = 'P0001'; END IF;
  PERFORM 1 FROM circles_app.circles WHERE id = p_circle_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_NOT_FOUND circle was not found' USING ERRCODE = 'P0001'; END IF;
  PERFORM 1 FROM circles_app.memberships
  WHERE "circleId" = p_circle_id AND "userId" = v_actor.source_user_id AND role IN ('owner', 'moderator');
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN current circle owner or moderator is required' USING ERRCODE = 'P0001'; END IF;
  SELECT id, role::text INTO v_membership_id, v_target_role FROM circles_app.memberships
  WHERE "circleId" = p_circle_id AND "userId" = p_target_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_NOT_FOUND membership was not found' USING ERRCODE = 'P0001'; END IF;
  IF v_target_role <> 'pending' THEN RAISE EXCEPTION 'NATIVE_CONFLICT membership is not pending' USING ERRCODE = 'P0001'; END IF;
  UPDATE circles_app.memberships SET role = 'member', "updatedAt" = now() WHERE id = v_membership_id;
  -- Source-equivalent approval activity: lock recipient, honor both preferences,
  -- suppress self, and preserve the recipient/kind/source idempotency key.
  IF p_target_user_id <> v_actor.source_user_id THEN
    PERFORM 1 FROM circles_app.users WHERE id = p_target_user_id FOR UPDATE;
    SELECT "membershipApprovalsEnabled" INTO v_enabled FROM circles_app."activityPreferences"
    WHERE "recipientId" = p_target_user_id;
    v_enabled := COALESCE(v_enabled, true);
    SELECT muted INTO v_muted FROM circles_app."activityCirclePreferences"
    WHERE "recipientId" = p_target_user_id AND "circleId" = p_circle_id;
    v_muted := COALESCE(v_muted, false);
    IF v_enabled AND NOT v_muted THEN
      INSERT INTO circles_app."activityItems" (
        "recipientId", "actorId", kind, "sourceId", "circleId", "postId"
      ) VALUES (p_target_user_id, v_actor.source_user_id, 'membership_approved', v_membership_id, p_circle_id, NULL)
      ON CONFLICT ("recipientId", kind, "sourceId") DO NOTHING;
    END IF;
  END IF;
  PERFORM circles_admin.native_append_audit(
    p_operator_id, v_actor.operator_name, v_actor.operator_role, v_actor.source_user_id,
    p_request_id, p_request_digest, 'membership.approve', 'membership', p_target_user_id::text, p_note,
    jsonb_build_object('circleId', p_circle_id, 'targetUserId', p_target_user_id)
  );
END;
$$;

CREATE OR REPLACE FUNCTION circles_admin.native_membership_role(
  p_operator_id uuid, p_open_id text, p_session_fingerprint text, p_app_id text, p_request_id uuid,
  p_request_digest text, p_note text, p_circle_id integer, p_target_user_id integer, p_role text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, circles_admin, circles_app
AS $$
DECLARE
  v_actor record;
  v_target_role text;
BEGIN
  SELECT * INTO v_actor FROM circles_admin.native_require_actor(p_operator_id, p_open_id, p_session_fingerprint, p_app_id);
  IF v_actor.operator_role = 'analyst' THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN analyst cannot change membership role' USING ERRCODE = 'P0001'; END IF;
  IF p_role NOT IN ('member', 'moderator') THEN RAISE EXCEPTION 'NATIVE_BAD_REQUEST role is invalid' USING ERRCODE = 'P0001'; END IF;
  PERFORM 1 FROM circles_app.circles WHERE id = p_circle_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_NOT_FOUND circle was not found' USING ERRCODE = 'P0001'; END IF;
  PERFORM 1 FROM circles_app.memberships
  WHERE "circleId" = p_circle_id AND "userId" = v_actor.source_user_id AND role = 'owner';
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN current circle owner is required' USING ERRCODE = 'P0001'; END IF;
  IF p_target_user_id = v_actor.source_user_id THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN self role changes are not allowed' USING ERRCODE = 'P0001'; END IF;
  SELECT role::text INTO v_target_role FROM circles_app.memberships
  WHERE "circleId" = p_circle_id AND "userId" = p_target_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_NOT_FOUND membership was not found' USING ERRCODE = 'P0001'; END IF;
  IF v_target_role IN ('owner', 'pending') THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN owner and pending memberships cannot change role' USING ERRCODE = 'P0001'; END IF;
  UPDATE circles_app.memberships SET role = p_role::circles_app.membership_role, "updatedAt" = now()
  WHERE "circleId" = p_circle_id AND "userId" = p_target_user_id;
  PERFORM circles_admin.native_append_audit(
    p_operator_id, v_actor.operator_name, v_actor.operator_role, v_actor.source_user_id,
    p_request_id, p_request_digest, 'membership.role', 'membership', p_target_user_id::text, p_note,
    jsonb_build_object('circleId', p_circle_id, 'targetUserId', p_target_user_id, 'role', p_role)
  );
END;
$$;

CREATE OR REPLACE FUNCTION circles_admin.native_membership_remove(
  p_operator_id uuid, p_open_id text, p_session_fingerprint text, p_app_id text, p_request_id uuid,
  p_request_digest text, p_note text, p_circle_id integer, p_target_user_id integer
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, circles_admin, circles_app
AS $$
DECLARE
  v_actor record;
  v_actor_role text;
  v_target_role text;
BEGIN
  SELECT * INTO v_actor FROM circles_admin.native_require_actor(p_operator_id, p_open_id, p_session_fingerprint, p_app_id);
  IF v_actor.operator_role = 'analyst' THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN analyst cannot remove membership' USING ERRCODE = 'P0001'; END IF;
  PERFORM 1 FROM circles_app.circles WHERE id = p_circle_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_NOT_FOUND circle was not found' USING ERRCODE = 'P0001'; END IF;
  SELECT role::text INTO v_actor_role FROM circles_app.memberships
  WHERE "circleId" = p_circle_id AND "userId" = v_actor.source_user_id;
  IF v_actor_role IS NULL OR v_actor_role NOT IN ('owner', 'moderator') THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN current circle owner or moderator is required' USING ERRCODE = 'P0001'; END IF;
  IF p_target_user_id = v_actor.source_user_id THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN self removal is not allowed' USING ERRCODE = 'P0001'; END IF;
  SELECT role::text INTO v_target_role FROM circles_app.memberships
  WHERE "circleId" = p_circle_id AND "userId" = p_target_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_NOT_FOUND membership was not found' USING ERRCODE = 'P0001'; END IF;
  IF v_target_role = 'owner' OR (v_actor_role = 'moderator' AND v_target_role NOT IN ('member', 'pending')) THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN member removal is not authorized' USING ERRCODE = 'P0001';
  END IF;
  DELETE FROM circles_app.memberships WHERE "circleId" = p_circle_id AND "userId" = p_target_user_id;
  PERFORM circles_admin.native_append_audit(
    p_operator_id, v_actor.operator_name, v_actor.operator_role, v_actor.source_user_id,
    p_request_id, p_request_digest, 'membership.remove', 'membership', p_target_user_id::text, p_note,
    jsonb_build_object('circleId', p_circle_id, 'targetUserId', p_target_user_id)
  );
END;
$$;

CREATE OR REPLACE FUNCTION circles_admin.native_moderation_resolve(
  p_operator_id uuid, p_open_id text, p_session_fingerprint text, p_app_id text, p_request_id uuid,
  p_request_digest text, p_note text, p_circle_id integer, p_case_id integer, p_decision text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, circles_admin, circles_app
AS $$
DECLARE
  v_actor record;
  v_case record;
  v_existing record;
  v_status text;
  v_expected_status text;
  -- Source moderation uses String.prototype.trim and a 500-code-point cap.
  v_trim_chars constant text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  v_note text := btrim(p_note, v_trim_chars);
BEGIN
  SELECT * INTO v_actor FROM circles_admin.native_require_actor(p_operator_id, p_open_id, p_session_fingerprint, p_app_id);
  IF v_actor.operator_role = 'analyst' THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN analyst cannot resolve moderation' USING ERRCODE = 'P0001'; END IF;
  IF p_note IS NULL OR char_length(v_note) > 500 OR p_decision NOT IN ('keep', 'remove') THEN RAISE EXCEPTION 'NATIVE_BAD_REQUEST moderation decision or note is invalid' USING ERRCODE = 'P0001'; END IF;
  PERFORM 1 FROM circles_app.circles WHERE id = p_circle_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_NOT_FOUND circle was not found' USING ERRCODE = 'P0001'; END IF;
  PERFORM 1 FROM circles_app.memberships
  WHERE "circleId" = p_circle_id AND "userId" = v_actor.source_user_id AND role IN ('owner', 'moderator');
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN current circle owner or moderator is required' USING ERRCODE = 'P0001'; END IF;
  SELECT * INTO v_case FROM circles_app."moderationCases"
  WHERE id = p_case_id AND "circleId" = p_circle_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_NOT_FOUND moderation case was not found' USING ERRCODE = 'P0001'; END IF;
  -- Self-review is intentionally evaluated before a matching retry/action lookup.
  IF v_case."subjectUserId" = v_actor.source_user_id THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN self review is not allowed' USING ERRCODE = 'P0001';
  END IF;
  SELECT decision, note INTO v_existing FROM circles_app."moderationActions"
  WHERE "caseId" = p_case_id LIMIT 1;
  v_expected_status := CASE WHEN p_decision = 'keep' THEN 'kept' ELSE 'removed' END;
  IF FOUND OR v_case.status <> 'open' THEN
    IF NOT FOUND OR v_case.status <> v_expected_status OR v_existing.decision <> p_decision OR v_existing.note <> v_note THEN
      RAISE EXCEPTION 'NATIVE_CONFLICT moderation case already has a different final decision' USING ERRCODE = 'P0001';
    END IF;
  ELSE
    IF p_decision = 'remove' AND v_case."postId" IS NOT NULL THEN
      -- Bind deletion to both the locked circle and current post. Cascades and the
      -- same-circle pin FK occur inside this transaction just as the source path does.
      DELETE FROM circles_app.posts
      WHERE id = v_case."postId" AND "circleId" = p_circle_id;
    END IF;
    INSERT INTO circles_app."moderationActions" ("caseId", "reviewerId", decision, note)
    VALUES (p_case_id, v_actor.source_user_id, p_decision, v_note);
    UPDATE circles_app."moderationCases"
    SET status = v_expected_status, "resolvedAt" = now()
    WHERE id = p_case_id AND "circleId" = p_circle_id;
  END IF;
  PERFORM circles_admin.native_append_audit(
    p_operator_id, v_actor.operator_name, v_actor.operator_role, v_actor.source_user_id,
    p_request_id, p_request_digest, 'moderation.resolve', 'moderationCase', p_case_id::text, v_note,
    jsonb_build_object('circleId', p_circle_id, 'caseId', p_case_id, 'decision', p_decision)
  );
END;
$$;

CREATE OR REPLACE FUNCTION circles_admin.native_stream_force_end(
  p_operator_id uuid, p_open_id text, p_session_fingerprint text, p_app_id text, p_request_id uuid,
  p_request_digest text, p_note text, p_stream_id integer
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, circles_admin, circles_app
AS $$
DECLARE
  v_actor record;
  v_stream record;
  v_host_id integer;
BEGIN
  SELECT * INTO v_actor FROM circles_admin.native_require_actor(p_operator_id, p_open_id, p_session_fingerprint, p_app_id);
  IF v_actor.operator_role NOT IN ('owner', 'admin') OR v_actor.source_role <> 'admin' THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN force end requires owner/admin and source platform admin' USING ERRCODE = 'P0001';
  END IF;
  -- Match the mobile host-end/heartbeat lease -> stream lock order, including
  -- historical streams for which the per-host lease row is absent.
  SELECT "hostId" INTO v_host_id FROM circles_app.streams WHERE id = p_stream_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_NOT_FOUND stream was not found' USING ERRCODE = 'P0001'; END IF;
  INSERT INTO circles_app."activeHostLeases" ("hostId") VALUES (v_host_id)
  ON CONFLICT ("hostId") DO UPDATE SET "hostId" = EXCLUDED."hostId";
  PERFORM 1 FROM circles_app."activeHostLeases" WHERE "hostId" = v_host_id FOR UPDATE;
  SELECT * INTO v_stream FROM circles_app.streams WHERE id = p_stream_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_NOT_FOUND stream was not found' USING ERRCODE = 'P0001'; END IF;
  IF v_stream."hostId" IS DISTINCT FROM v_host_id THEN
    RAISE EXCEPTION 'NATIVE_CONFLICT stream host changed concurrently' USING ERRCODE = 'P0001';
  END IF;
  IF v_stream.status = 'live' THEN
    UPDATE circles_app.streams SET status = 'ended', "endedAt" = now()
    WHERE id = p_stream_id AND status = 'live';
  END IF;
  -- Do not SELECT signaling payloads; cleanup is safe and convergent even if
  -- a prior force-end already changed the stream lifecycle row.
  DELETE FROM circles_app."liveSignals" WHERE "streamId" = p_stream_id;
  UPDATE circles_app."activeHostLeases"
  SET "streamId" = NULL, "lastHeartbeatAt" = NULL
  WHERE "hostId" = v_stream."hostId" AND "streamId" = p_stream_id;
  PERFORM circles_admin.native_append_audit(
    p_operator_id, v_actor.operator_name, v_actor.operator_role, v_actor.source_user_id,
    p_request_id, p_request_digest, 'stream.forceEnd', 'stream', p_stream_id::text, p_note,
    jsonb_build_object('streamId', p_stream_id)
  );
END;
$$;

CREATE OR REPLACE FUNCTION circles_admin.native_circle_home_read(
  p_operator_id uuid, p_open_id text, p_fingerprint text, p_app_id text, p_circle_id integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,circles_admin,circles_app AS $$
DECLARE v_actor record; v_home jsonb;
BEGIN
  SELECT * INTO v_actor FROM circles_admin.native_require_actor(p_operator_id,p_open_id,p_fingerprint,p_app_id);
  IF v_actor.operator_role='analyst' THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN home content is restricted'; END IF;
  PERFORM 1 FROM circles_app.memberships WHERE "circleId"=p_circle_id
    AND "userId"=v_actor.source_user_id AND role IN ('owner','moderator');
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN exact circle authority required'; END IF;
  SELECT jsonb_build_object(
    'welcomeMessage', c."welcomeMessage",
    'rules', c.rules,
    -- The FK only proves a post exists. Suppress legacy/corrupt foreign-parent
    -- references exactly as the source Home reader does, without reading post
    -- content or broadening the scoped reader's projection.
    'pinnedPostId', CASE WHEN EXISTS (
      SELECT 1 FROM circles_app.posts p
      WHERE p.id = c."pinnedPostId" AND p."circleId" = c.id
    ) THEN c."pinnedPostId" ELSE NULL END
  ) INTO v_home FROM circles_app.circles c WHERE c.id=p_circle_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_NOT_FOUND circle unavailable'; END IF;
  RETURN v_home;
END;
$$;

CREATE OR REPLACE FUNCTION circles_admin.native_assert_replay(
  p_operator_id uuid,p_open_id text,p_fingerprint text,p_app_id text,p_action text,p_target_id integer,p_circle_id integer
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,circles_admin,circles_app AS $$
DECLARE v_actor record; v_role text; v_subject integer;
BEGIN
  SELECT * INTO v_actor FROM circles_admin.native_require_actor(p_operator_id,p_open_id,p_fingerprint,p_app_id);
  IF v_actor.operator_role='analyst' THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN current mutation role required'; END IF;
  IF p_action='profile.correct' THEN
    IF v_actor.operator_role NOT IN ('owner','admin') OR p_target_id=v_actor.source_user_id
      OR EXISTS (SELECT 1 FROM circles_app.users u WHERE u.id=p_target_id AND (u.role='admin'
        OR EXISTS (SELECT 1 FROM circles_admin.operators o WHERE o.open_id=u."openId" AND o.status='active')))
      THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN protected profile'; END IF;
    RETURN;
  ELSIF p_action='stream.forceEnd' THEN
    IF v_actor.operator_role NOT IN ('owner','admin') OR v_actor.source_role<>'admin'
      THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN current source platform authority required'; END IF;
    RETURN;
  ELSIF p_action NOT IN ('circle.home','circle.pin','membership.approve','membership.role','membership.remove','moderation.resolve') THEN
    RAISE EXCEPTION 'NATIVE_BAD_REQUEST unknown replay action';
  END IF;
  PERFORM 1 FROM circles_app.circles WHERE id=p_circle_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN authorized scope unavailable'; END IF;
  SELECT role::text INTO v_role FROM circles_app.memberships WHERE "circleId"=p_circle_id AND "userId"=v_actor.source_user_id;
  IF v_role IS NULL OR v_role NOT IN ('owner','moderator') OR (p_action='membership.role' AND v_role<>'owner')
    THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN current circle authority required'; END IF;
  IF p_action='moderation.resolve' THEN
    SELECT "subjectUserId" INTO v_subject FROM circles_app."moderationCases" WHERE id=p_target_id AND "circleId"=p_circle_id;
    IF NOT FOUND OR v_subject=v_actor.source_user_id THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN current case authority required'; END IF;
  ELSIF p_action IN ('membership.role','membership.remove') AND p_target_id=v_actor.source_user_id THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN self membership action';
  END IF;
END;
$$;


-- Seal successor entry points before removing every legacy unbound overload.
REVOKE ALL ON FUNCTION circles_admin.native_require_actor(uuid, text, text, text)
  FROM PUBLIC, circles_admin_runtime;
REVOKE ALL ON FUNCTION circles_admin.native_profile_correct(uuid, text, text, text, uuid, text, text, integer, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION circles_admin.native_circle_home(uuid, text, text, text, uuid, text, text, integer, text, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION circles_admin.native_circle_pin(uuid, text, text, text, uuid, text, text, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION circles_admin.native_membership_approve(uuid, text, text, text, uuid, text, text, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION circles_admin.native_membership_role(uuid, text, text, text, uuid, text, text, integer, integer, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION circles_admin.native_membership_remove(uuid, text, text, text, uuid, text, text, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION circles_admin.native_moderation_resolve(uuid, text, text, text, uuid, text, text, integer, integer, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION circles_admin.native_stream_force_end(uuid, text, text, text, uuid, text, text, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION circles_admin.native_circle_home_read(uuid, text, text, text, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION circles_admin.native_assert_replay(uuid, text, text, text, text, integer, integer) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION circles_admin.native_profile_correct(uuid, text, text, text, uuid, text, text, integer, text, text, text) TO circles_admin_runtime;
GRANT EXECUTE ON FUNCTION circles_admin.native_circle_home(uuid, text, text, text, uuid, text, text, integer, text, jsonb) TO circles_admin_runtime;
GRANT EXECUTE ON FUNCTION circles_admin.native_circle_pin(uuid, text, text, text, uuid, text, text, integer, integer) TO circles_admin_runtime;
GRANT EXECUTE ON FUNCTION circles_admin.native_membership_approve(uuid, text, text, text, uuid, text, text, integer, integer) TO circles_admin_runtime;
GRANT EXECUTE ON FUNCTION circles_admin.native_membership_role(uuid, text, text, text, uuid, text, text, integer, integer, text) TO circles_admin_runtime;
GRANT EXECUTE ON FUNCTION circles_admin.native_membership_remove(uuid, text, text, text, uuid, text, text, integer, integer) TO circles_admin_runtime;
GRANT EXECUTE ON FUNCTION circles_admin.native_moderation_resolve(uuid, text, text, text, uuid, text, text, integer, integer, text) TO circles_admin_runtime;
GRANT EXECUTE ON FUNCTION circles_admin.native_stream_force_end(uuid, text, text, text, uuid, text, text, integer) TO circles_admin_runtime;
GRANT EXECUTE ON FUNCTION circles_admin.native_circle_home_read(uuid, text, text, text, integer) TO circles_admin_runtime;
GRANT EXECUTE ON FUNCTION circles_admin.native_assert_replay(uuid, text, text, text, text, integer, integer) TO circles_admin_runtime;

-- An application that still uses any old signature fails closed. There is no
-- compatibility overload and no fallback path after the successor is applied.
REVOKE ALL ON FUNCTION circles_admin.native_profile_correct(uuid, text, text, uuid, text, text, integer, text, text, text) FROM PUBLIC, circles_admin_runtime;
REVOKE ALL ON FUNCTION circles_admin.native_circle_home(uuid, text, text, uuid, text, text, integer, text, jsonb) FROM PUBLIC, circles_admin_runtime;
REVOKE ALL ON FUNCTION circles_admin.native_circle_pin(uuid, text, text, uuid, text, text, integer, integer) FROM PUBLIC, circles_admin_runtime;
REVOKE ALL ON FUNCTION circles_admin.native_membership_approve(uuid, text, text, uuid, text, text, integer, integer) FROM PUBLIC, circles_admin_runtime;
REVOKE ALL ON FUNCTION circles_admin.native_membership_role(uuid, text, text, uuid, text, text, integer, integer, text) FROM PUBLIC, circles_admin_runtime;
REVOKE ALL ON FUNCTION circles_admin.native_membership_remove(uuid, text, text, uuid, text, text, integer, integer) FROM PUBLIC, circles_admin_runtime;
REVOKE ALL ON FUNCTION circles_admin.native_moderation_resolve(uuid, text, text, uuid, text, text, integer, integer, text) FROM PUBLIC, circles_admin_runtime;
REVOKE ALL ON FUNCTION circles_admin.native_stream_force_end(uuid, text, text, uuid, text, text, integer) FROM PUBLIC, circles_admin_runtime;
REVOKE ALL ON FUNCTION circles_admin.native_circle_home_read(uuid, text, text, integer) FROM PUBLIC, circles_admin_runtime;
REVOKE ALL ON FUNCTION circles_admin.native_assert_replay(uuid, text, text, text, integer, integer) FROM PUBLIC, circles_admin_runtime;
REVOKE ALL ON FUNCTION circles_admin.native_require_actor(uuid, text, text) FROM PUBLIC, circles_admin_runtime;

DROP FUNCTION circles_admin.native_profile_correct(uuid, text, text, uuid, text, text, integer, text, text, text);
DROP FUNCTION circles_admin.native_circle_home(uuid, text, text, uuid, text, text, integer, text, jsonb);
DROP FUNCTION circles_admin.native_circle_pin(uuid, text, text, uuid, text, text, integer, integer);
DROP FUNCTION circles_admin.native_membership_approve(uuid, text, text, uuid, text, text, integer, integer);
DROP FUNCTION circles_admin.native_membership_role(uuid, text, text, uuid, text, text, integer, integer, text);
DROP FUNCTION circles_admin.native_membership_remove(uuid, text, text, uuid, text, text, integer, integer);
DROP FUNCTION circles_admin.native_moderation_resolve(uuid, text, text, uuid, text, text, integer, integer, text);
DROP FUNCTION circles_admin.native_stream_force_end(uuid, text, text, uuid, text, text, integer);
DROP FUNCTION circles_admin.native_circle_home_read(uuid, text, text, integer);
DROP FUNCTION circles_admin.native_assert_replay(uuid, text, text, text, integer, integer);
DROP FUNCTION circles_admin.native_require_actor(uuid, text, text);

SELECT set_config('role', current_setting('circles_admin.native_app_binding_principal'), true);
DO $ownership_cleanup$
BEGIN
  IF current_setting('circles_admin.native_app_binding_had_create') = 'false' THEN
    REVOKE CREATE ON SCHEMA circles_admin FROM circles_admin_native_executor;
  END IF;
  IF current_setting('circles_admin.native_app_binding_had_set') = 'false' THEN
    IF current_setting('circles_admin.native_app_binding_had_member') = 'true' THEN
      EXECUTE format('REVOKE circles_admin_native_executor FROM %I GRANTED BY %I', current_user, current_user);
    ELSE
      EXECUTE format('REVOKE circles_admin_native_executor FROM %I', current_user);
    END IF;
  END IF;
END;
$ownership_cleanup$;

DO $postflight$
DECLARE
  v_executor oid;
  v_runtime oid;
  v_schema_owner oid;
  v_postgres oid;
  v_expected record;
  v_lock record;
  v_proc pg_catalog.pg_proc%ROWTYPE;
  v_acl record;
  v_count integer;
  v_relid oid;
  v_rls boolean;
  v_force_rls boolean;
BEGIN
  SELECT oid INTO v_postgres FROM pg_catalog.pg_roles WHERE rolname = 'postgres' LIMIT 1;
  SELECT oid INTO v_executor FROM pg_catalog.pg_roles WHERE rolname = 'circles_admin_native_executor' LIMIT 1;
  SELECT oid INTO v_runtime FROM pg_catalog.pg_roles WHERE rolname = 'circles_admin_runtime' LIMIT 1;
  SELECT nspowner INTO v_schema_owner FROM pg_catalog.pg_namespace WHERE nspname = 'circles_admin' LIMIT 1;
  IF current_user <> 'postgres'
     OR v_postgres IS NULL
     OR v_executor IS NULL
     OR v_runtime IS NULL
     OR v_schema_owner IS DISTINCT FROM v_postgres THEN
    RAISE EXCEPTION 'Native app-binding successor changed the saved owner or sealed roles';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles r
     WHERE r.oid = v_executor
       AND (r.rolcanlogin OR r.rolsuper OR r.rolcreaterole OR r.rolbypassrls OR r.rolinherit)
  ) OR pg_catalog.pg_has_role(v_runtime, v_executor, 'SET')
    OR pg_catalog.pg_has_role(v_runtime, v_executor, 'MEMBER') THEN
    RAISE EXCEPTION 'Native app-binding successor changed the sealed role boundary';
  END IF;
  IF EXISTS (
    SELECT 1
      FROM pg_catalog.pg_auth_members m
     WHERE m.roleid = v_executor
       AND (m.member <> v_schema_owner OR NOT m.admin_option OR m.inherit_option OR m.set_option)
  ) OR EXISTS (
    SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member = v_executor
  ) THEN
    RAISE EXCEPTION 'Native app-binding successor changed native executor membership';
  END IF;
  FOR v_expected IN
    SELECT * FROM (VALUES
      ('native_require_actor'::name, 'uuid, text, text, text'::text, false),
      ('native_append_audit'::name, 'uuid, text, text, integer, uuid, text, text, text, text, text, jsonb'::text, false),
      ('native_profile_correct'::name, 'uuid, text, text, text, uuid, text, text, integer, text, text, text'::text, true),
      ('native_circle_home'::name, 'uuid, text, text, text, uuid, text, text, integer, text, jsonb'::text, true),
      ('native_circle_pin'::name, 'uuid, text, text, text, uuid, text, text, integer, integer'::text, true),
      ('native_membership_approve'::name, 'uuid, text, text, text, uuid, text, text, integer, integer'::text, true),
      ('native_membership_role'::name, 'uuid, text, text, text, uuid, text, text, integer, integer, text'::text, true),
      ('native_membership_remove'::name, 'uuid, text, text, text, uuid, text, text, integer, integer'::text, true),
      ('native_moderation_resolve'::name, 'uuid, text, text, text, uuid, text, text, integer, integer, text'::text, true),
      ('native_stream_force_end'::name, 'uuid, text, text, text, uuid, text, text, integer'::text, true),
      ('native_circle_home_read'::name, 'uuid, text, text, text, integer'::text, true),
      ('native_assert_replay'::name, 'uuid, text, text, text, text, integer, integer'::text, true)
    ) AS expected(proname, argtypes, runtime_callable)
  LOOP
    SELECT count(*) INTO v_count
      FROM pg_catalog.pg_proc p
      JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'circles_admin'
       AND p.proname = v_expected.proname
       AND p.prokind = 'f';
    IF v_count <> 1 THEN
      RAISE EXCEPTION 'Successor native function % is missing or overloaded', v_expected.proname;
    END IF;
    SELECT p.* INTO v_proc
      FROM pg_catalog.pg_proc p
      JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'circles_admin'
       AND p.proname = v_expected.proname
       AND p.prokind = 'f'
       AND pg_catalog.oidvectortypes(p.proargtypes) = v_expected.argtypes
     LIMIT 1;
    IF NOT FOUND
       OR v_proc.proowner <> v_executor
       OR NOT v_proc.prosecdef
       OR NOT ('search_path=pg_catalog, circles_admin, circles_app' = ANY(COALESCE(v_proc.proconfig, ARRAY[]::text[])))
       OR pg_catalog.has_function_privilege('public', v_proc.oid, 'EXECUTE')
       OR (v_expected.runtime_callable
           AND NOT pg_catalog.has_function_privilege(v_runtime, v_proc.oid, 'EXECUTE'))
       OR (NOT v_expected.runtime_callable
           AND pg_catalog.has_function_privilege(v_runtime, v_proc.oid, 'EXECUTE')) THEN
      RAISE EXCEPTION 'Successor native function % violates the sealed owner/definer/path/ACL contract',
        v_expected.proname;
    END IF;
    FOR v_acl IN
      SELECT acl.*
        FROM pg_catalog.aclexplode(COALESCE(v_proc.proacl, pg_catalog.acldefault('f', v_proc.proowner))) acl
       WHERE acl.privilege_type = 'EXECUTE'
    LOOP
      IF v_acl.grantee = 0
         OR (v_acl.grantee <> v_proc.proowner
             AND (NOT v_expected.runtime_callable OR v_acl.grantee <> v_runtime)) THEN
        RAISE EXCEPTION 'Successor native function % has an unreviewed EXECUTE grantee',
          v_expected.proname;
      END IF;
    END LOOP;
  END LOOP;
  IF EXISTS (
    SELECT 1
      FROM pg_catalog.pg_proc p
      JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'circles_admin'
       AND p.prokind = 'f'
       AND (p.proname, pg_catalog.oidvectortypes(p.proargtypes)) IN (
         ('native_require_actor', 'uuid, text, text'),
         ('native_profile_correct', 'uuid, text, text, uuid, text, text, integer, text, text, text'),
         ('native_circle_home', 'uuid, text, text, uuid, text, text, integer, text, jsonb'),
         ('native_circle_pin', 'uuid, text, text, uuid, text, text, integer, integer'),
         ('native_membership_approve', 'uuid, text, text, uuid, text, text, integer, integer'),
         ('native_membership_role', 'uuid, text, text, uuid, text, text, integer, integer, text'),
         ('native_membership_remove', 'uuid, text, text, uuid, text, text, integer, integer'),
         ('native_moderation_resolve', 'uuid, text, text, uuid, text, text, integer, integer, text'),
         ('native_stream_force_end', 'uuid, text, text, uuid, text, text, integer'),
         ('native_circle_home_read', 'uuid, text, text, integer'),
         ('native_assert_replay', 'uuid, text, text, text, integer, integer')
       )
  ) THEN
    RAISE EXCEPTION 'Legacy unbound native overload remains callable in the successor catalog';
  END IF;
  IF EXISTS (
    SELECT 1
      FROM pg_catalog.pg_proc p
      JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
     WHERE p.proowner = v_executor
       AND (
         n.nspname <> 'circles_admin'
         OR (p.proname, pg_catalog.oidvectortypes(p.proargtypes)) NOT IN (
           ('native_require_actor', 'uuid, text, text, text'),
           ('native_append_audit', 'uuid, text, text, integer, uuid, text, text, text, text, text, jsonb'),
           ('native_profile_correct', 'uuid, text, text, text, uuid, text, text, integer, text, text, text'),
           ('native_circle_home', 'uuid, text, text, text, uuid, text, text, integer, text, jsonb'),
           ('native_circle_pin', 'uuid, text, text, text, uuid, text, text, integer, integer'),
           ('native_membership_approve', 'uuid, text, text, text, uuid, text, text, integer, integer'),
           ('native_membership_role', 'uuid, text, text, text, uuid, text, text, integer, integer, text'),
           ('native_membership_remove', 'uuid, text, text, text, uuid, text, text, integer, integer'),
           ('native_moderation_resolve', 'uuid, text, text, text, uuid, text, text, integer, integer, text'),
           ('native_stream_force_end', 'uuid, text, text, text, uuid, text, text, integer'),
           ('native_circle_home_read', 'uuid, text, text, text, integer'),
           ('native_assert_replay', 'uuid, text, text, text, text, integer, integer')
         )
       )
  ) THEN
    RAISE EXCEPTION 'Successor leaves an unexpected executor-owned callable helper';
  END IF;
  FOR v_lock IN
    SELECT *
    FROM (VALUES
      ('circles_app'::name, 'users'::name, 'circles_admin_native_users_lock_only'::name, false),
      ('circles_admin'::name, 'operators'::name, 'circles_admin_native_operators_lock'::name, true),
      ('circles_admin'::name, 'sessions'::name, 'circles_admin_native_sessions_lock'::name, true)
    ) AS lock_contract(schema_name, relation_name, policy_name, expected_force_rls)
  LOOP
    SELECT c.oid, c.relrowsecurity, c.relforcerowsecurity
      INTO v_relid, v_rls, v_force_rls
      FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = v_lock.schema_name
       AND c.relname = v_lock.relation_name
       AND c.relkind IN ('r', 'p')
     LIMIT 1;
    IF v_relid IS NULL OR NOT v_rls
       OR v_force_rls IS DISTINCT FROM v_lock.expected_force_rls THEN
      RAISE EXCEPTION 'Required native lock relation %.% has changed its preserved RLS setting',
        v_lock.schema_name, v_lock.relation_name;
    END IF;
    SELECT count(*) INTO v_count
      FROM pg_catalog.pg_policy p
     WHERE p.polrelid = v_relid
       AND p.polname = v_lock.policy_name
       AND NOT p.polpermissive
       AND p.polcmd = 'w'
       AND p.polroles = ARRAY[v_executor]::oid[]
       AND pg_catalog.pg_get_expr(p.polqual, p.polrelid) IN ('true', '(true)')
       AND pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid) IN ('false', '(false)');
    IF v_count <> 1 THEN
      RAISE EXCEPTION 'Required native lock policy %.% is absent or differs',
        v_lock.schema_name, v_lock.policy_name;
    END IF;
  END LOOP;
END;
$postflight$;
COMMIT;
