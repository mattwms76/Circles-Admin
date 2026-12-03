-- PREPARED ONLY — rollback for 001_native_removal_hold.sql. Do not execute
-- without explicit postgres owner approval, a fresh backup and a PostgreSQL 17
-- rehearsal. No migration-runner registration.
--
-- Restores native moderation removal to hard deletion while keeping the sealed
-- native contract intact:
--   1. recreates circles_admin.native_moderation_resolve with the exact 004
--      definition (prepared-security-20261027/004, lines 553-611), created as
--      circles_admin_native_executor so its owner stays the executor;
--   2. drops native_post_restore and native_post_removal_hold (the admin server
--      then stops showing hold copy and treats removal as permanent again);
--   3. revokes the executor grants on contentTakedowns and moderationAppeals and
--      drops the two executor policies 001 added;
--   4. verifies all of it, and that the transient SET capability was returned,
--      before COMMIT.
-- If PR #67's post.restore is live, re-apply its native_post_restore afterwards
-- (as the executor, not postgres). Holds already written stay in
-- contentTakedowns and keep being honoured and purged by the mobile app.
--
-- Execution (after approval only):
--   SET circles.dbpolicy_approval = 'DBPOLICY_OWNER_APPROVED_V1';
--   \i integration/prepared-removal-hold-20261203/002_rollback_native_removal_hold.sql
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';
SET LOCAL search_path = pg_catalog;
SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('circles.dbpolicy.v1', 0));

DO $removal_hold_rollback_guard$
DECLARE
  v_server_version_num integer := pg_catalog.current_setting('server_version_num')::integer;
BEGIN
  IF session_user <> 'postgres' OR current_user <> 'postgres'
    OR pg_catalog.current_setting('circles.dbpolicy_approval', true) IS DISTINCT FROM 'DBPOLICY_OWNER_APPROVED_V1' THEN
    RAISE EXCEPTION 'Removal hold rollback requires explicit postgres owner approval';
  END IF;
  IF v_server_version_num < 170000 OR v_server_version_num >= 180000 THEN
    RAISE EXCEPTION 'PostgreSQL 17.x is required for this prepared artifact';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc
     WHERE oid = pg_catalog.to_regprocedure('circles_admin.native_moderation_resolve(uuid,text,text,text,uuid,text,text,integer,integer,text)')
       AND proowner = 'circles_admin_native_executor'::regrole
  ) THEN
    RAISE EXCEPTION 'native_moderation_resolve is not the executor-owned routine; inspect before rolling back';
  END IF;
END
$removal_hold_rollback_guard$;

DO $removal_hold_rollback_ownership_setup$
BEGIN
  PERFORM set_config('circles_admin.removal_hold_principal', current_user, true);
  PERFORM set_config('circles_admin.removal_hold_had_set', pg_has_role(current_user, 'circles_admin_native_executor', 'SET')::text, true);
  PERFORM set_config('circles_admin.removal_hold_had_member', pg_has_role(current_user, 'circles_admin_native_executor', 'MEMBER')::text, true);
  PERFORM set_config('circles_admin.removal_hold_had_create', has_schema_privilege('circles_admin_native_executor', 'circles_admin', 'CREATE')::text, true);
  IF NOT pg_has_role(current_user, 'circles_admin_native_executor', 'SET') THEN
    EXECUTE format('GRANT circles_admin_native_executor TO %I WITH SET TRUE, INHERIT FALSE', current_user);
  END IF;
  IF NOT has_schema_privilege('circles_admin_native_executor', 'circles_admin', 'CREATE') THEN
    GRANT CREATE ON SCHEMA circles_admin TO circles_admin_native_executor;
  END IF;
END
$removal_hold_rollback_ownership_setup$;
SELECT set_config('role', 'circles_admin_native_executor', true);

-- Exact 004 definition (hard deletion).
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


-- The executor owns these, so it drops them.
DROP FUNCTION IF EXISTS circles_admin.native_post_removal_hold(integer);
DROP FUNCTION IF EXISTS circles_admin.native_post_restore(uuid,text,text,text,uuid,text,text,integer);

-- Function ACLs are set by the owner (the executor) before switching back.
REVOKE ALL ON FUNCTION circles_admin.native_moderation_resolve(uuid,text,text,text,uuid,text,text,integer,integer,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION circles_admin.native_moderation_resolve(uuid,text,text,text,uuid,text,text,integer,integer,text) TO circles_admin_runtime;

SELECT set_config('role', current_setting('circles_admin.removal_hold_principal'), true);

-- A restore/hold routine left behind by another owner (PR #67 placeholder).
DROP FUNCTION IF EXISTS circles_admin.native_post_removal_hold(integer);
DROP FUNCTION IF EXISTS circles_admin.native_post_restore(uuid,text,text,text,uuid,text,text,integer);

DROP POLICY IF EXISTS circles_admin_native_exec_contenttakedowns ON circles_app."contentTakedowns";
DROP POLICY IF EXISTS circles_admin_native_exec_moderationappeals ON circles_app."moderationAppeals";
REVOKE ALL ON TABLE circles_app."contentTakedowns" FROM circles_admin_native_executor;
REVOKE ALL ON TABLE circles_app."moderationAppeals" FROM circles_admin_native_executor;

DO $removal_hold_rollback_ownership_cleanup$
BEGIN
  IF current_setting('circles_admin.removal_hold_had_create') = 'false' THEN
    REVOKE CREATE ON SCHEMA circles_admin FROM circles_admin_native_executor;
  END IF;
  IF current_setting('circles_admin.removal_hold_had_set') = 'false' THEN
    IF current_setting('circles_admin.removal_hold_had_member') = 'true' THEN
      EXECUTE format('REVOKE circles_admin_native_executor FROM %I GRANTED BY %I', current_user, current_user);
    ELSE
      EXECUTE format('REVOKE circles_admin_native_executor FROM %I', current_user);
    END IF;
  END IF;
END
$removal_hold_rollback_ownership_cleanup$;

DO $removal_hold_rollback_postcheck$
DECLARE
  v_executor oid := 'circles_admin_native_executor'::regrole;
  v_runtime oid := 'circles_admin_runtime'::regrole;
  v_resolve oid := 'circles_admin.native_moderation_resolve(uuid,text,text,text,uuid,text,text,integer,integer,text)'::regprocedure;
BEGIN
  IF (SELECT proowner FROM pg_catalog.pg_proc WHERE oid = v_resolve) <> v_executor
     OR pg_catalog.strpos(pg_catalog.pg_get_functiondef(v_resolve), 'DELETE FROM circles_app.posts') = 0
     OR pg_catalog.has_function_privilege('public', v_resolve, 'EXECUTE')
     OR NOT pg_catalog.has_function_privilege(v_runtime, v_resolve, 'EXECUTE')
     OR pg_catalog.to_regprocedure('circles_admin.native_post_removal_hold(integer)') IS NOT NULL
     OR pg_catalog.to_regprocedure('circles_admin.native_post_restore(uuid,text,text,text,uuid,text,text,integer)') IS NOT NULL
     OR pg_catalog.has_table_privilege(v_executor, 'circles_app."contentTakedowns"', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
     OR pg_catalog.has_table_privilege(v_executor, 'circles_app."moderationAppeals"', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
     OR EXISTS (SELECT 1 FROM pg_catalog.pg_policy
                 WHERE polname IN ('circles_admin_native_exec_contenttakedowns', 'circles_admin_native_exec_moderationappeals'))
     OR (current_setting('circles_admin.removal_hold_had_set') = 'false'
         AND pg_catalog.pg_has_role(current_user, v_executor, 'SET')) THEN
    RAISE EXCEPTION 'Removal hold rollback post-check failed';
  END IF;
END
$removal_hold_rollback_postcheck$;
COMMIT;
