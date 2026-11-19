-- Teen/Adult age-space guards INSIDE the native_* functions (successor to
-- integration/prepared-security-20261027/004_native_application_binding.sql).
--
-- WHY: the admin server already refuses cross-space and unknown-space actions
-- before calling these functions, but anything that calls them directly (a bug
-- in the server, a future second caller, a hand-run psql session as the runtime
-- role) skipped that rule. This migration re-creates each runtime-callable
-- native action so the SAME rule is enforced by the database, in the same
-- transaction as the effect, before any write.
--
-- HASH-LOCK: integration/circles-admin-security-install.sql (SHA-256
-- db5ba7c69e8b4e403359c8721c2aa7791e0b79c21245d82d2fae37855c5a44e5) and the
-- reviewed 004 successor are NOT edited. This is a NEW migration that runs
-- after 004 (and after 0007, which proves the "ageSpace" columns exist).
-- Each function below is 004's body verbatim plus clearly marked
-- `age_space_guard` blocks; nothing else in a body differs.
--
-- SEALED-CATALOG SAFE: no new function, no new grant, no new role posture. The
-- executor already has table-level SELECT on profiles, circles, posts,
-- streams and moderationCases, so it can read "ageSpace" and "subjectUserId".
-- CREATE OR REPLACE keeps each function's owner, SECURITY DEFINER, search_path
-- and EXECUTE ACL; the postflight proves that and that each body carries a guard.
--
-- RULES (identical to server/admin/age-space-sql.ts):
--   * a circle must have 'teen' or 'adult';
--   * a target person, pinned-post author, case-source-post author, case
--     subject (and stream host) must have 'teen' or 'adult' AND the same space
--     as the circle; NULL, empty, under-16 or unknown labels never match;
--   * a target that does not exist still reports its own NATIVE_NOT_FOUND.
-- Refusals raise NATIVE_FORBIDDEN (HTTP 403 "not authorized" in the server).
--
-- Behaviour left as-is on purpose: membership.remove of a member who is already
-- in the wrong space is refused here too, matching the server (awaiting the
-- owner's decision). 0009 (RESTRICT) is unrelated and untouched.
--
-- NOT APPLIED to any real database. Rehearsed only on a disposable local
-- PostgreSQL 17 (scripts/rehearse-admin.sh, scripts/rehearse-age-space.ts and
-- tests/integration/age-space-database.test.ts). Do not run against a live
-- database without explicit owner approval, a catalog review and PostgreSQL 17.
BEGIN;
DO $pg17_version_preflight$
BEGIN
  IF pg_catalog.current_setting('server_version_num')::integer < 170000
     OR pg_catalog.current_setting('server_version_num')::integer >= 180000 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'PostgreSQL 17.x is required for this migration';
  END IF;
END;
$pg17_version_preflight$;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
SET LOCAL search_path = pg_catalog;

DO $age_guard_preflight$
DECLARE
  v_executor oid;
  v_runtime oid;
  v_expected record;
  v_proc pg_catalog.pg_proc%ROWTYPE;
BEGIN
  SELECT oid INTO v_executor FROM pg_catalog.pg_roles WHERE rolname = 'circles_admin_native_executor';
  SELECT oid INTO v_runtime FROM pg_catalog.pg_roles WHERE rolname = 'circles_admin_runtime';
  IF current_user <> 'postgres' OR v_executor IS NULL OR v_runtime IS NULL THEN
    RAISE EXCEPTION 'Age-space guards require the saved postgres owner and the sealed roles';
  END IF;
  IF (SELECT count(*) FROM pg_catalog.pg_attribute a
        JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'circles_app' AND c.relname IN ('profiles', 'circles')
         AND a.attname = 'ageSpace' AND NOT a.attisdropped) <> 2 THEN
    RAISE EXCEPTION 'circles_app.profiles and circles_app.circles must both have an "ageSpace" column';
  END IF;
  IF NOT pg_catalog.has_column_privilege(v_executor, 'circles_app.profiles', 'ageSpace', 'SELECT')
     OR NOT pg_catalog.has_column_privilege(v_executor, 'circles_app.circles', 'ageSpace', 'SELECT')
     OR NOT pg_catalog.has_column_privilege(v_executor, 'circles_app."moderationCases"', 'subjectUserId', 'SELECT') THEN
    RAISE EXCEPTION 'The sealed executor cannot read the columns the age-space guards need';
  END IF;
  FOR v_expected IN
    SELECT * FROM (VALUES
      ('native_profile_correct'::name, 'uuid, text, text, text, uuid, text, text, integer, text, text, text'::text),
      ('native_circle_home'::name, 'uuid, text, text, text, uuid, text, text, integer, text, jsonb'::text),
      ('native_circle_pin'::name, 'uuid, text, text, text, uuid, text, text, integer, integer'::text),
      ('native_membership_approve'::name, 'uuid, text, text, text, uuid, text, text, integer, integer'::text),
      ('native_membership_role'::name, 'uuid, text, text, text, uuid, text, text, integer, integer, text'::text),
      ('native_membership_remove'::name, 'uuid, text, text, text, uuid, text, text, integer, integer'::text),
      ('native_moderation_resolve'::name, 'uuid, text, text, text, uuid, text, text, integer, integer, text'::text),
      ('native_stream_force_end'::name, 'uuid, text, text, text, uuid, text, text, integer'::text),
      ('native_circle_home_read'::name, 'uuid, text, text, text, integer'::text)
    ) AS expected(proname, argtypes)
  LOOP
    SELECT p.* INTO v_proc
      FROM pg_catalog.pg_proc p
      JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'circles_admin' AND p.proname = v_expected.proname AND p.prokind = 'f'
       AND pg_catalog.oidvectortypes(p.proargtypes) = v_expected.argtypes;
    IF NOT FOUND OR v_proc.proowner <> v_executor OR NOT v_proc.prosecdef
       OR pg_catalog.has_function_privilege('public', v_proc.oid, 'EXECUTE')
       OR NOT pg_catalog.has_function_privilege(v_runtime, v_proc.oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'Native function % is not the sealed app-bound successor signature', v_expected.proname;
    END IF;
  END LOOP;
END;
$age_guard_preflight$;

DO $ownership_setup$
BEGIN
  PERFORM set_config('circles_admin.native_age_guard_principal', current_user, true);
  PERFORM set_config('circles_admin.native_age_guard_had_set', pg_has_role(current_user, 'circles_admin_native_executor', 'SET')::text, true);
  PERFORM set_config('circles_admin.native_age_guard_had_member', pg_has_role(current_user, 'circles_admin_native_executor', 'MEMBER')::text, true);
  PERFORM set_config('circles_admin.native_age_guard_had_create', has_schema_privilege('circles_admin_native_executor', 'circles_admin', 'CREATE')::text, true);
  IF NOT pg_has_role(current_user, 'circles_admin_native_executor', 'SET') THEN
    EXECUTE format('GRANT circles_admin_native_executor TO %I WITH SET TRUE, INHERIT FALSE', current_user);
  END IF;
  IF NOT has_schema_privilege('circles_admin_native_executor', 'circles_admin', 'CREATE') THEN
    GRANT CREATE ON SCHEMA circles_admin TO circles_admin_native_executor;
  END IF;
END;
$ownership_setup$;
SELECT set_config('role', 'circles_admin_native_executor', true);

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
  -- age_space_guard: only a person with an established Teen/Adult space may be corrected.
  IF EXISTS (
    SELECT 1 FROM circles_app.profiles tp
    WHERE tp."userId" = p_target_user_id AND (tp."ageSpace" IS NULL OR tp."ageSpace" NOT IN ('teen','adult'))
  ) THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN age space is not established' USING ERRCODE = 'P0001';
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
  -- age_space_guard: a circle with no established Teen/Adult space is closed.
  IF NOT EXISTS (SELECT 1 FROM circles_app.circles c WHERE c.id = p_circle_id AND c."ageSpace" IN ('teen','adult')) THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN age space is not established' USING ERRCODE = 'P0001';
  END IF;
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
  -- age_space_guard: a circle with no established Teen/Adult space is closed.
  IF NOT EXISTS (SELECT 1 FROM circles_app.circles c WHERE c.id = p_circle_id AND c."ageSpace" IN ('teen','adult')) THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN age space is not established' USING ERRCODE = 'P0001';
  END IF;
  PERFORM 1 FROM circles_app.memberships
  WHERE "circleId" = p_circle_id AND "userId" = v_actor.source_user_id AND role IN ('owner', 'moderator');
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN current circle owner or moderator is required' USING ERRCODE = 'P0001'; END IF;
  IF p_post_id IS NOT NULL THEN
    PERFORM 1 FROM circles_app.posts WHERE id = p_post_id AND "circleId" = p_circle_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_NOT_FOUND post is unavailable for this circle' USING ERRCODE = 'P0001'; END IF;
    -- age_space_guard: the pinned post's author must share the circle's space.
    IF NOT EXISTS (
      SELECT 1 FROM circles_app.posts pp
      JOIN circles_app.profiles pa ON pa."userId" = pp."authorId"
      JOIN circles_app.circles pc ON pc.id = p_circle_id
      WHERE pp.id = p_post_id AND pa."ageSpace" IN ('teen','adult') AND pa."ageSpace" = pc."ageSpace"
    ) THEN
      RAISE EXCEPTION 'NATIVE_FORBIDDEN post is outside the circle age space' USING ERRCODE = 'P0001';
    END IF;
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
  -- age_space_guard: a circle with no established Teen/Adult space is closed.
  IF NOT EXISTS (SELECT 1 FROM circles_app.circles c WHERE c.id = p_circle_id AND c."ageSpace" IN ('teen','adult')) THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN age space is not established' USING ERRCODE = 'P0001';
  END IF;
  -- age_space_guard: the target person must have the circle's established space.
  IF NOT EXISTS (
    SELECT 1 FROM circles_app.profiles tp JOIN circles_app.circles tc ON tc.id = p_circle_id
    WHERE tp."userId" = p_target_user_id AND tp."ageSpace" IN ('teen','adult') AND tp."ageSpace" = tc."ageSpace"
  ) THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN target is outside the circle age space' USING ERRCODE = 'P0001';
  END IF;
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
  -- age_space_guard: a circle with no established Teen/Adult space is closed.
  IF NOT EXISTS (SELECT 1 FROM circles_app.circles c WHERE c.id = p_circle_id AND c."ageSpace" IN ('teen','adult')) THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN age space is not established' USING ERRCODE = 'P0001';
  END IF;
  -- age_space_guard: the target person must have the circle's established space.
  IF NOT EXISTS (
    SELECT 1 FROM circles_app.profiles tp JOIN circles_app.circles tc ON tc.id = p_circle_id
    WHERE tp."userId" = p_target_user_id AND tp."ageSpace" IN ('teen','adult') AND tp."ageSpace" = tc."ageSpace"
  ) THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN target is outside the circle age space' USING ERRCODE = 'P0001';
  END IF;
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
  -- age_space_guard: a circle with no established Teen/Adult space is closed.
  IF NOT EXISTS (SELECT 1 FROM circles_app.circles c WHERE c.id = p_circle_id AND c."ageSpace" IN ('teen','adult')) THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN age space is not established' USING ERRCODE = 'P0001';
  END IF;
  -- age_space_guard: the target person must have the circle's established space.
  IF NOT EXISTS (
    SELECT 1 FROM circles_app.profiles tp JOIN circles_app.circles tc ON tc.id = p_circle_id
    WHERE tp."userId" = p_target_user_id AND tp."ageSpace" IN ('teen','adult') AND tp."ageSpace" = tc."ageSpace"
  ) THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN target is outside the circle age space' USING ERRCODE = 'P0001';
  END IF;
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
  -- age_space_guard: a circle with no established Teen/Adult space is closed.
  IF NOT EXISTS (SELECT 1 FROM circles_app.circles c WHERE c.id = p_circle_id AND c."ageSpace" IN ('teen','adult')) THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN age space is not established' USING ERRCODE = 'P0001';
  END IF;
  PERFORM 1 FROM circles_app.memberships
  WHERE "circleId" = p_circle_id AND "userId" = v_actor.source_user_id AND role IN ('owner', 'moderator');
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN current circle owner or moderator is required' USING ERRCODE = 'P0001'; END IF;
  SELECT * INTO v_case FROM circles_app."moderationCases"
  WHERE id = p_case_id AND "circleId" = p_circle_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_NOT_FOUND moderation case was not found' USING ERRCODE = 'P0001'; END IF;
  -- age_space_guard: the source post's author AND the case subject (both readable
  -- by this sealed function, unlike the admin runtime role) must share the circle's space.
  IF v_case."postId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM circles_app.posts cp
    JOIN circles_app.profiles ca ON ca."userId" = cp."authorId"
    JOIN circles_app.circles cc ON cc.id = p_circle_id
    WHERE cp.id = v_case."postId" AND ca."ageSpace" IN ('teen','adult') AND ca."ageSpace" = cc."ageSpace"
  ) THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN post is outside the circle age space' USING ERRCODE = 'P0001';
  END IF;
  IF v_case."subjectUserId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM circles_app.profiles sp
    JOIN circles_app.circles sc ON sc.id = p_circle_id
    WHERE sp."userId" = v_case."subjectUserId" AND sp."ageSpace" IN ('teen','adult') AND sp."ageSpace" = sc."ageSpace"
  ) THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN subject is outside the circle age space' USING ERRCODE = 'P0001';
  END IF;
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
  -- age_space_guard: a stream lives in its host's space, and in its circle's space
  -- only when the host has that same space. Anything else is closed.
  IF NOT EXISTS (
    SELECT 1 FROM circles_app.streams gs
    LEFT JOIN circles_app.circles gc ON gc.id = gs."circleId"
    LEFT JOIN circles_app.profiles gh ON gh."userId" = gs."hostId"
    WHERE gs.id = p_stream_id
      AND (CASE WHEN gs."circleId" IS NULL THEN gh."ageSpace"
                WHEN gh."ageSpace" IN ('teen','adult') AND gh."ageSpace" = gc."ageSpace" THEN gc."ageSpace" END) IN ('teen','adult')
  ) THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN age space is not established' USING ERRCODE = 'P0001';
  END IF;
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
  -- age_space_guard: a circle with no established Teen/Adult space is closed.
  IF NOT EXISTS (SELECT 1 FROM circles_app.circles c WHERE c.id = p_circle_id AND c."ageSpace" IN ('teen','adult')) THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN age space is not established' USING ERRCODE = 'P0001';
  END IF;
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

SELECT set_config('role', current_setting('circles_admin.native_age_guard_principal'), true);
DO $ownership_cleanup$
BEGIN
  IF current_setting('circles_admin.native_age_guard_had_create') = 'false' THEN
    REVOKE CREATE ON SCHEMA circles_admin FROM circles_admin_native_executor;
  END IF;
  IF current_setting('circles_admin.native_age_guard_had_set') = 'false' THEN
    IF current_setting('circles_admin.native_age_guard_had_member') = 'true' THEN
      EXECUTE format('REVOKE circles_admin_native_executor FROM %I GRANTED BY %I', current_user, current_user);
    ELSE
      EXECUTE format('REVOKE circles_admin_native_executor FROM %I', current_user);
    END IF;
  END IF;
END;
$ownership_cleanup$;

DO $age_guard_postflight$
DECLARE
  v_expected record;
  v_proc pg_catalog.pg_proc%ROWTYPE;
  v_executor oid;
  v_runtime oid;
BEGIN
  SELECT oid INTO v_executor FROM pg_catalog.pg_roles WHERE rolname = 'circles_admin_native_executor';
  SELECT oid INTO v_runtime FROM pg_catalog.pg_roles WHERE rolname = 'circles_admin_runtime';
  FOR v_expected IN
    SELECT * FROM (VALUES
      ('native_profile_correct'::name, 'uuid, text, text, text, uuid, text, text, integer, text, text, text'::text),
      ('native_circle_home'::name, 'uuid, text, text, text, uuid, text, text, integer, text, jsonb'::text),
      ('native_circle_pin'::name, 'uuid, text, text, text, uuid, text, text, integer, integer'::text),
      ('native_membership_approve'::name, 'uuid, text, text, text, uuid, text, text, integer, integer'::text),
      ('native_membership_role'::name, 'uuid, text, text, text, uuid, text, text, integer, integer, text'::text),
      ('native_membership_remove'::name, 'uuid, text, text, text, uuid, text, text, integer, integer'::text),
      ('native_moderation_resolve'::name, 'uuid, text, text, text, uuid, text, text, integer, integer, text'::text),
      ('native_stream_force_end'::name, 'uuid, text, text, text, uuid, text, text, integer'::text),
      ('native_circle_home_read'::name, 'uuid, text, text, text, integer'::text)
    ) AS expected(proname, argtypes)
  LOOP
    SELECT p.* INTO v_proc
      FROM pg_catalog.pg_proc p
      JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'circles_admin' AND p.proname = v_expected.proname AND p.prokind = 'f'
       AND pg_catalog.oidvectortypes(p.proargtypes) = v_expected.argtypes;
    IF NOT FOUND OR v_proc.proowner <> v_executor OR NOT v_proc.prosecdef
       OR NOT ('search_path=pg_catalog, circles_admin, circles_app' = ANY(COALESCE(v_proc.proconfig, ARRAY[]::text[])))
       OR pg_catalog.has_function_privilege('public', v_proc.oid, 'EXECUTE')
       OR NOT pg_catalog.has_function_privilege(v_runtime, v_proc.oid, 'EXECUTE')
       OR position('age_space_guard' IN v_proc.prosrc) = 0 THEN
      RAISE EXCEPTION 'Native function % lost its sealed contract or its age-space guard', v_expected.proname;
    END IF;
  END LOOP;
  IF (SELECT count(*) FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
       WHERE p.proowner = v_executor) <> 12 THEN
    RAISE EXCEPTION 'Executor-owned function set changed; this migration must not add or drop functions';
  END IF;
END;
$age_guard_postflight$;
COMMIT;
