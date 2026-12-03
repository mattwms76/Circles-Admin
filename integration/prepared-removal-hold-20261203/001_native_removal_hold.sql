-- PREPARED ONLY — do not execute without explicit postgres owner approval, a
-- fresh backup, and a PostgreSQL 17 rehearsal. Never applied to a live database
-- by this repository; it intentionally has no migration-runner registration.
--
-- Removed-post 90-day hold (product rule, 3 Dec 2026; removal-hold spec).
--
-- Native moderation removal used to hard-delete the post
-- (DELETE FROM circles_app.posts in native_moderation_resolve). It now places a
-- hold instead, exactly as the mobile app's own circle-moderation removal does:
-- a circles_app."contentTakedowns" row (targetType 'post', reason and source
-- 'circle_moderation') that hides the post from everyone for 90 days. The
-- mobile purge job deletes the post, its dependent rows and media once
-- "purgeAfter" has passed with no pending appeal, and stamps "purgedAt" on the
-- takedown row, which stays as a tombstone. The moderation case and action
-- rows are untouched by the purge.
--
-- This artifact:
--   1. replaces circles_admin.native_moderation_resolve (application-bound
--      signature from prepared-security-20261027/004) so 'remove' inserts a
--      hold instead of deleting. An existing takedown keeps its original
--      "purgeAfter" (the clock starts at the first removal).
--   2. creates circles_admin.native_post_restore with the same signature and
--      naming as the post.restore operation in PR #67, adding the hold rule:
--      restore is refused once "purgedAt" is set (the content is gone) and
--      never lifts an author's own deletion.
--   3. adds circles_admin.native_post_removal_hold(integer), a read-only
--      SECURITY DEFINER lookup the admin posts directory uses to show the hold
--      (removedAt, purgeAfter, purgedAt, source, appealPending). The admin
--      server detects this routine and only then shows hold copy; until it is
--      installed the console keeps describing removal as permanent.
--
-- Ownership (sealed native contract, prepared-security-20261027/004):
--   All three routines are created by, and owned by, circles_admin_native_executor
--   — the NOLOGIN, non-superuser, RLS-bound role that owns every other native
--   routine. They are never owned by postgres: postgres bypasses RLS, and the
--   admin server's native readiness check (server/admin/parity-capabilities.ts)
--   refuses native writes when native_moderation_resolve is not executor-owned.
--   The creator takes the same transaction-local SET capability on the executor
--   that 004 uses and gives it back before COMMIT.
--   The executor gains only what the three routines need, each matched by an
--   executor-only permissive RLS policy (both tables FORCE RLS):
--     circles_app."contentTakedowns"  SELECT, INSERT, DELETE (no UPDATE/TRUNCATE)
--     circles_app."moderationAppeals" SELECT
--   The admin readiness check approves exactly these grants while the removal-hold
--   routines are installed, and treats them as drift otherwise.
--
-- Prerequisites (checked below; the transaction aborts if any is missing):
--   * mobile migrations 0039 (contentTakedowns), 0045 (source), 0035
--     (moderationAppeals) and 0060 ("purgeAfter"/"purgedAt" + purge job);
--   * admin prepared-security-20261027/004 (application-bound native routines,
--     executor-owned).
--   If PR #67's drizzle/migrations/0011 is applied after this file, re-apply
--   this file afterwards: 0011 defines native_post_restore without the purge
--   refusal (and with a postgres owner). This file drops a native_post_restore
--   or native_post_removal_hold that is not executor-owned and recreates it.
--
-- Execution (after approval only):
--   SET circles.dbpolicy_approval = 'DBPOLICY_OWNER_APPROVED_V1';
--   \i integration/prepared-removal-hold-20261203/001_native_removal_hold.sql
--
-- Rollback (restores hard deletion; only with owner approval): run
--   integration/prepared-removal-hold-20261203/002_rollback_native_removal_hold.sql
--   in the same way. It recreates the 004 native_moderation_resolve as the
--   executor (so the sealed owner is kept), drops the two hold routines, and
--   removes the executor grants and policies this file adds, then verifies all
--   of it before COMMIT. Do not hand-run the 004 definition as postgres: the
--   function would stay owned by postgres and the admin server would keep
--   native writes disabled. Holds already written stay in contentTakedowns and
--   keep being honoured and purged by the mobile app; rollback does not touch them.
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';
SET LOCAL search_path = pg_catalog;
SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('circles.dbpolicy.v1', 0));

DO $removal_hold_guard$
DECLARE
  v_server_version_num integer := pg_catalog.current_setting('server_version_num')::integer;
  v_executor oid;
  v_runtime oid;
BEGIN
  IF session_user <> 'postgres' OR current_user <> 'postgres'
    OR pg_catalog.current_setting('circles.dbpolicy_approval', true) IS DISTINCT FROM 'DBPOLICY_OWNER_APPROVED_V1' THEN
    RAISE EXCEPTION 'Removal hold requires explicit postgres owner approval';
  END IF;
  IF v_server_version_num < 170000 OR v_server_version_num >= 180000 THEN
    RAISE EXCEPTION 'PostgreSQL 17.x is required for this prepared artifact';
  END IF;
  IF pg_catalog.to_regclass('circles_app."contentTakedowns"') IS NULL THEN
    RAISE EXCEPTION 'mobile 0039_circles_platform_safety must be applied first';
  END IF;
  IF pg_catalog.to_regclass('circles_app."moderationAppeals"') IS NULL THEN
    RAISE EXCEPTION 'mobile 0035_moderation_appeals must be applied first';
  END IF;
  IF (SELECT count(*) FROM pg_catalog.pg_attribute
      WHERE attrelid = 'circles_app."contentTakedowns"'::regclass
        AND attname IN ('source', 'purgeAfter', 'purgedAt') AND NOT attisdropped) <> 3 THEN
    RAISE EXCEPTION 'mobile 0045 (source) and 0060 (purgeAfter, purgedAt) must be applied first';
  END IF;
  IF pg_catalog.to_regprocedure('circles_admin.native_require_actor(uuid,text,text,text)') IS NULL THEN
    RAISE EXCEPTION 'admin prepared-security 004 (application-bound routines) must be applied first';
  END IF;
  SELECT oid INTO v_executor FROM pg_catalog.pg_roles
   WHERE rolname = 'circles_admin_native_executor'
     AND NOT rolcanlogin AND NOT rolsuper AND NOT rolbypassrls AND NOT rolcreaterole;
  SELECT oid INTO v_runtime FROM pg_catalog.pg_roles WHERE rolname = 'circles_admin_runtime';
  IF v_executor IS NULL OR v_runtime IS NULL THEN
    RAISE EXCEPTION 'Native executor posture differs from the sealed baseline';
  END IF;
  IF pg_catalog.pg_has_role(v_runtime, v_executor, 'SET')
     OR pg_catalog.pg_has_role(v_runtime, v_executor, 'MEMBER') THEN
    RAISE EXCEPTION 'Admin runtime may not SET or inherit the native executor';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc
     WHERE oid = 'circles_admin.native_moderation_resolve(uuid,text,text,text,uuid,text,text,integer,integer,text)'::regprocedure
       AND proowner = v_executor AND prosecdef
  ) THEN
    RAISE EXCEPTION 'native_moderation_resolve must be the executor-owned 004 routine before the removal hold';
  END IF;
END
$removal_hold_guard$;

-- Executor table access for the hold routines (both tables FORCE RLS, so each
-- grant needs an executor-only policy, matching the circles_admin_native_exec_*
-- convention on posts, circles, memberships and moderation tables).
GRANT SELECT, INSERT, DELETE ON TABLE circles_app."contentTakedowns" TO circles_admin_native_executor;
GRANT SELECT ON TABLE circles_app."moderationAppeals" TO circles_admin_native_executor;
DROP POLICY IF EXISTS circles_admin_native_exec_contenttakedowns ON circles_app."contentTakedowns";
CREATE POLICY circles_admin_native_exec_contenttakedowns ON circles_app."contentTakedowns"
  AS PERMISSIVE FOR ALL TO circles_admin_native_executor USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS circles_admin_native_exec_moderationappeals ON circles_app."moderationAppeals";
CREATE POLICY circles_admin_native_exec_moderationappeals ON circles_app."moderationAppeals"
  AS PERMISSIVE FOR SELECT TO circles_admin_native_executor USING (true);

-- A restore or hold routine owned by anyone else (PR #67's 0011 placeholder
-- owner, or an earlier draft of this file) cannot be replaced by the executor.
DO $removal_hold_foreign_owner$
DECLARE
  v_proc regprocedure;
BEGIN
  FOREACH v_proc IN ARRAY ARRAY[
    pg_catalog.to_regprocedure('circles_admin.native_post_restore(uuid,text,text,text,uuid,text,text,integer)'),
    pg_catalog.to_regprocedure('circles_admin.native_post_removal_hold(integer)')
  ] LOOP
    IF v_proc IS NOT NULL AND (SELECT proowner FROM pg_catalog.pg_proc WHERE oid = v_proc)
         <> 'circles_admin_native_executor'::regrole THEN
      EXECUTE pg_catalog.format('DROP FUNCTION %s', v_proc);
    END IF;
  END LOOP;
END
$removal_hold_foreign_owner$;

-- Same transaction-local SET capability 004 uses; restored before COMMIT and
-- never given to the admin runtime.
DO $removal_hold_ownership_setup$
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
$removal_hold_ownership_setup$;
SELECT set_config('role', 'circles_admin_native_executor', true);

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
      -- Hold, do not delete. Bound to the locked circle and the current post.
      -- The post row, its comments/reactions and media stay as evidence; every
      -- app read path hides it while the takedown row exists. The mobile purge
      -- job deletes it after "purgeAfter" unless an appeal is pending.
      -- No row lock on the post: the executor has no UPDATE on posts (FOR UPDATE
      -- needs it) and the purge job only touches posts that already have a
      -- takedown row, which the INSERT below arbitrates on.
      PERFORM 1 FROM circles_app.posts
      WHERE id = v_case."postId" AND "circleId" = p_circle_id;
      IF FOUND THEN
        -- Same row the app's circle-moderation removal writes. ON CONFLICT DO
        -- NOTHING keeps an existing removal (and its original purgeAfter):
        -- an admin takedown or the author's own deletion is not overwritten.
        INSERT INTO circles_app."contentTakedowns"
          ("targetType", "targetId", reason, source, "takenDownBy", "createdAt", "purgeAfter")
        VALUES
          ('post', v_case."postId", 'circle_moderation', 'circle_moderation',
           v_actor.source_user_id, now(), now() + interval '90 days')
        ON CONFLICT ("targetType", "targetId") DO NOTHING;
      END IF;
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
    jsonb_build_object('circleId', p_circle_id, 'caseId', p_case_id, 'decision', p_decision,
      'removal', CASE WHEN p_decision = 'remove' THEN 'hold_90_days' ELSE NULL END)
  );
END;
$$;
-- Same name, signature and authority as PR #67's post.restore, plus the hold rule.
CREATE OR REPLACE FUNCTION circles_admin.native_post_restore(
  p_operator_id uuid, p_open_id text, p_session_fingerprint text, p_app_id text,
  p_request_id uuid, p_request_digest text, p_note text, p_post_id integer
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, circles_admin, circles_app
AS $$
DECLARE
  v_actor record;
  v_takedown record;
  v_lifted_source text;
  v_trim_chars constant text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  v_note text := btrim(p_note, v_trim_chars);
BEGIN
  SELECT * INTO v_actor FROM circles_admin.native_require_actor(p_operator_id, p_open_id, p_session_fingerprint, p_app_id);
  IF v_actor.operator_role NOT IN ('owner', 'admin') OR v_actor.source_role <> 'admin' THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN restore requires owner/admin and source platform admin' USING ERRCODE = 'P0001';
  END IF;
  IF char_length(v_note) < 5 OR char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'NATIVE_BAD_REQUEST restore note must be 5 to 500 characters' USING ERRCODE = 'P0001';
  END IF;
  -- The DELETE takes the hold's row lock (the executor has no UPDATE, so no
  -- SELECT ... FOR UPDATE). The purge job locks this row before deleting the
  -- post and stamps purgedAt under it, so a restore either wins before the
  -- purge or re-checks the committed row, sees purgedAt and deletes nothing.
  DELETE FROM circles_app."contentTakedowns"
  WHERE "targetType" = 'post' AND "targetId" = p_post_id
    AND source <> 'author_deleted' AND "purgedAt" IS NULL
  RETURNING source INTO v_lifted_source;
  IF NOT FOUND THEN
    SELECT source, "purgedAt" INTO v_takedown FROM circles_app."contentTakedowns"
    WHERE "targetType" = 'post' AND "targetId" = p_post_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_NOT_FOUND post is not removed' USING ERRCODE = 'P0001'; END IF;
    IF v_takedown."purgedAt" IS NOT NULL THEN
      RAISE EXCEPTION 'NATIVE_CONFLICT This content was permanently deleted after its 90-day hold and cannot be restored' USING ERRCODE = 'P0001';
    END IF;
    RAISE EXCEPTION 'NATIVE_FORBIDDEN a post its author deleted cannot be restored' USING ERRCODE = 'P0001';
  END IF;
  -- Held but the post row is gone: nothing to bring back. Raising undoes the DELETE.
  PERFORM 1 FROM circles_app.posts WHERE id = p_post_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NATIVE_CONFLICT This content was permanently deleted after its 90-day hold and cannot be restored' USING ERRCODE = 'P0001';
  END IF;

  PERFORM circles_admin.native_append_audit(
    p_operator_id, v_actor.operator_name, v_actor.operator_role, v_actor.source_user_id,
    p_request_id, p_request_digest, 'post.restore', 'post', p_post_id::text, v_note,
    jsonb_build_object('postId', p_post_id, 'liftedSource', v_lifted_source)
  );
END;
$$;

-- Read-only hold state for the posts directory. NULL when the post is not removed.
CREATE OR REPLACE FUNCTION circles_admin.native_post_removal_hold(p_post_id integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, circles_admin, circles_app AS $$
  SELECT jsonb_build_object(
    'source', t.source,
    'removedAt', t."createdAt",
    'purgeAfter', t."purgeAfter",
    'purgedAt', t."purgedAt",
    'appealPending', EXISTS (
      SELECT 1 FROM circles_app."moderationAppeals" a
      JOIN circles_app."moderationCases" c ON c.id = a."caseId"
      WHERE a.status = 'pending'
        AND (c."postId" = p_post_id OR c."sourcePostId" = p_post_id)
    )
  )
  FROM circles_app."contentTakedowns" t
  WHERE t."targetType" = 'post' AND t."targetId" = p_post_id;
$$;

-- Function ACLs are set by the owner (the executor) before switching back.
REVOKE ALL ON FUNCTION circles_admin.native_moderation_resolve(uuid,text,text,text,uuid,text,text,integer,integer,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION circles_admin.native_moderation_resolve(uuid,text,text,text,uuid,text,text,integer,integer,text) TO circles_admin_runtime;
REVOKE ALL ON FUNCTION circles_admin.native_post_restore(uuid,text,text,text,uuid,text,text,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION circles_admin.native_post_restore(uuid,text,text,text,uuid,text,text,integer) TO circles_admin_runtime;
REVOKE ALL ON FUNCTION circles_admin.native_post_removal_hold(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION circles_admin.native_post_removal_hold(integer) TO circles_admin_runtime;

-- Back to the approving principal, then return the transient creator capability.
SELECT set_config('role', current_setting('circles_admin.removal_hold_principal'), true);

DO $removal_hold_ownership_cleanup$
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
$removal_hold_ownership_cleanup$;

DO $removal_hold_postcheck$
DECLARE
  v_executor oid := 'circles_admin_native_executor'::regrole;
  v_runtime oid := 'circles_admin_runtime'::regrole;
  v_proc record;
BEGIN
  FOR v_proc IN
    SELECT p.oid, p.proname, p.proowner, p.prosecdef, p.proconfig, p.proacl
      FROM pg_catalog.pg_proc p
     WHERE p.oid IN (
       pg_catalog.to_regprocedure('circles_admin.native_moderation_resolve(uuid,text,text,text,uuid,text,text,integer,integer,text)'),
       pg_catalog.to_regprocedure('circles_admin.native_post_restore(uuid,text,text,text,uuid,text,text,integer)'),
       pg_catalog.to_regprocedure('circles_admin.native_post_removal_hold(integer)'))
  LOOP
    IF v_proc.proowner <> v_executor OR NOT v_proc.prosecdef
       OR NOT ('search_path=pg_catalog, circles_admin, circles_app' = ANY(COALESCE(v_proc.proconfig, ARRAY[]::text[])))
       OR pg_catalog.has_function_privilege('public', v_proc.oid, 'EXECUTE')
       OR NOT pg_catalog.has_function_privilege(v_runtime, v_proc.oid, 'EXECUTE')
       OR EXISTS (
         SELECT 1 FROM pg_catalog.aclexplode(COALESCE(v_proc.proacl, pg_catalog.acldefault('f', v_proc.proowner))) acl
          WHERE acl.privilege_type = 'EXECUTE' AND acl.grantee NOT IN (v_executor, v_runtime)) THEN
      RAISE EXCEPTION 'Removal hold post-check failed: % differs from the sealed executor contract', v_proc.proname;
    END IF;
  END LOOP;
  IF pg_catalog.to_regprocedure('circles_admin.native_post_removal_hold(integer)') IS NULL
    OR pg_catalog.to_regprocedure('circles_admin.native_post_restore(uuid,text,text,text,uuid,text,text,integer)') IS NULL
    OR pg_catalog.strpos(pg_catalog.pg_get_functiondef(
      'circles_admin.native_moderation_resolve(uuid,text,text,text,uuid,text,text,integer,integer,text)'::regprocedure), 'DELETE FROM circles_app.posts') > 0 THEN
    RAISE EXCEPTION 'Removal hold post-check failed';
  END IF;
  IF pg_catalog.has_table_privilege(v_executor, 'circles_app."contentTakedowns"', 'UPDATE')
     OR pg_catalog.has_table_privilege(v_executor, 'circles_app."contentTakedowns"', 'TRUNCATE')
     OR pg_catalog.has_any_column_privilege(v_executor, 'circles_app."contentTakedowns"', 'UPDATE')
     OR pg_catalog.has_table_privilege(v_executor, 'circles_app."moderationAppeals"', 'INSERT, UPDATE, DELETE, TRUNCATE')
     OR pg_catalog.has_any_column_privilege(v_executor, 'circles_app."moderationAppeals"', 'INSERT, UPDATE')
     OR pg_catalog.pg_has_role(v_runtime, v_executor, 'SET')
     OR pg_catalog.pg_has_role(v_runtime, v_executor, 'MEMBER') THEN
    RAISE EXCEPTION 'Removal hold post-check failed: executor or runtime privileges are wider than reviewed';
  END IF;
  IF current_setting('circles_admin.removal_hold_had_set') = 'false'
     AND pg_catalog.pg_has_role(current_user, v_executor, 'SET') THEN
    RAISE EXCEPTION 'Removal hold post-check failed: transient executor SET capability was not returned';
  END IF;
END
$removal_hold_postcheck$;
COMMIT;
