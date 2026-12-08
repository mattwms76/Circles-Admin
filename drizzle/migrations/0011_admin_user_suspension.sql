-- Author: Grok
-- DRAFT. NOT APPROVED FOR INSTALLATION.
-- Platform account suspension and unsuspension as native source operations.
-- These routines must be owned by the sealed circles_admin_native_executor role,
-- like every other native routine, and the installer's approved executor helper
-- list must be updated first. Until that bundle is approved this file must not
-- be applied. The owner below is a placeholder for review and will change.
-- Apply only to an approved isolated or production migration workflow after the
-- app-bound native installer (004). This file is not live SQL.
--
-- Mirrors the app's safety.adminSuspend / adminUnsuspend side effects exactly:
-- a suspension row, the member's live streams ended with their signals and host
-- leases cleared, and their open reports closed as actioned. Platform admin only,
-- matching the app's adminProcedure: console owner or admin AND source admin.
-- Never suspends yourself, and never suspends an admin account (demote first).
BEGIN;

-- Read-only suspension state for the directory. Installer-owned so the runtime
-- role never needs SELECT on the app's suspension table.
CREATE OR REPLACE FUNCTION circles_admin.native_user_suspended(p_user_id integer)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, circles_app AS $$
  SELECT EXISTS (
    SELECT 1 FROM circles_app."accountSuspensions" WHERE "userId" = p_user_id
  );
$$;
ALTER FUNCTION circles_admin.native_user_suspended(integer) OWNER TO postgres;
REVOKE ALL ON FUNCTION circles_admin.native_user_suspended(integer)
  FROM PUBLIC, anon, authenticated, service_role, circles_admin_native_executor;
GRANT EXECUTE ON FUNCTION circles_admin.native_user_suspended(integer)
  TO circles_admin_runtime;

CREATE OR REPLACE FUNCTION circles_admin.native_user_suspend(
  p_operator_id uuid, p_open_id text, p_session_fingerprint text, p_app_id text,
  p_request_id uuid, p_request_digest text, p_note text, p_user_id integer
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, circles_admin, circles_app
AS $$
DECLARE
  v_actor record;
  v_target_role text;
  v_trim_chars constant text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  v_note text := btrim(p_note, v_trim_chars);
BEGIN
  SELECT * INTO v_actor FROM circles_admin.native_require_actor(p_operator_id, p_open_id, p_session_fingerprint, p_app_id);
  IF v_actor.operator_role NOT IN ('owner', 'admin') OR v_actor.source_role <> 'admin' THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN suspension requires owner/admin and source platform admin' USING ERRCODE = 'P0001';
  END IF;
  IF char_length(v_note) < 5 OR char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'NATIVE_BAD_REQUEST suspension note must be 5 to 500 characters' USING ERRCODE = 'P0001';
  END IF;
  IF p_user_id = v_actor.source_user_id THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN you cannot suspend your own account' USING ERRCODE = 'P0001';
  END IF;
  -- Lock the target account so a concurrent role change cannot slip an admin
  -- through this check.
  SELECT role::text INTO v_target_role FROM circles_app.users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_NOT_FOUND account was not found' USING ERRCODE = 'P0001'; END IF;
  IF v_target_role = 'admin' THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN admin accounts must be demoted by an operator before suspension' USING ERRCODE = 'P0001';
  END IF;

  -- Same lock order as the host heartbeat and stream force-end: lease, then streams.
  PERFORM 1 FROM circles_app."activeHostLeases" WHERE "hostId" = p_user_id FOR UPDATE;
  PERFORM 1 FROM circles_app.streams WHERE "hostId" = p_user_id AND status = 'live' FOR UPDATE;

  INSERT INTO circles_app."accountSuspensions" ("userId", reason, "suspendedBy")
  VALUES (p_user_id, v_note, v_actor.source_user_id)
  ON CONFLICT ("userId") DO NOTHING;

  -- Ending streams: signals and host leases first, while the live set is still visible.
  DELETE FROM circles_app."liveSignals"
  WHERE "streamId" IN (SELECT id FROM circles_app.streams WHERE "hostId" = p_user_id AND status = 'live');
  UPDATE circles_app."activeHostLeases"
  SET "streamId" = NULL, "lastHeartbeatAt" = NULL
  WHERE "streamId" IN (SELECT id FROM circles_app.streams WHERE "hostId" = p_user_id AND status = 'live');
  UPDATE circles_app.streams
  SET status = 'ended', "endedAt" = now()
  WHERE "hostId" = p_user_id AND status = 'live';

  UPDATE circles_app."safetyReports"
  SET status = 'actioned', "reviewedBy" = v_actor.source_user_id, "reviewedAt" = now(),
      "resolutionNote" = v_note, "updatedAt" = now()
  WHERE "targetType" = 'user' AND "targetId" = p_user_id AND status = 'open';

  PERFORM circles_admin.native_append_audit(
    p_operator_id, v_actor.operator_name, v_actor.operator_role, v_actor.source_user_id,
    p_request_id, p_request_digest, 'user.suspend', 'user', p_user_id::text, v_note,
    jsonb_build_object('userId', p_user_id)
  );
END;
$$;
ALTER FUNCTION circles_admin.native_user_suspend(uuid,text,text,text,uuid,text,text,integer) OWNER TO postgres;
REVOKE ALL ON FUNCTION circles_admin.native_user_suspend(uuid,text,text,text,uuid,text,text,integer)
  FROM PUBLIC, anon, authenticated, service_role, circles_admin_native_executor;
GRANT EXECUTE ON FUNCTION circles_admin.native_user_suspend(uuid,text,text,text,uuid,text,text,integer)
  TO circles_admin_runtime;

CREATE OR REPLACE FUNCTION circles_admin.native_user_unsuspend(
  p_operator_id uuid, p_open_id text, p_session_fingerprint text, p_app_id text,
  p_request_id uuid, p_request_digest text, p_note text, p_user_id integer
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, circles_admin, circles_app
AS $$
DECLARE
  v_actor record;
  v_trim_chars constant text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  v_note text := btrim(p_note, v_trim_chars);
BEGIN
  SELECT * INTO v_actor FROM circles_admin.native_require_actor(p_operator_id, p_open_id, p_session_fingerprint, p_app_id);
  IF v_actor.operator_role NOT IN ('owner', 'admin') OR v_actor.source_role <> 'admin' THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN unsuspension requires owner/admin and source platform admin' USING ERRCODE = 'P0001';
  END IF;
  IF char_length(v_note) < 5 OR char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'NATIVE_BAD_REQUEST unsuspension note must be 5 to 500 characters' USING ERRCODE = 'P0001';
  END IF;
  PERFORM 1 FROM circles_app.users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_NOT_FOUND account was not found' USING ERRCODE = 'P0001'; END IF;

  DELETE FROM circles_app."accountSuspensions" WHERE "userId" = p_user_id;

  PERFORM circles_admin.native_append_audit(
    p_operator_id, v_actor.operator_name, v_actor.operator_role, v_actor.source_user_id,
    p_request_id, p_request_digest, 'user.unsuspend', 'user', p_user_id::text, v_note,
    jsonb_build_object('userId', p_user_id)
  );
END;
$$;
ALTER FUNCTION circles_admin.native_user_unsuspend(uuid,text,text,text,uuid,text,text,integer) OWNER TO postgres;
REVOKE ALL ON FUNCTION circles_admin.native_user_unsuspend(uuid,text,text,text,uuid,text,text,integer)
  FROM PUBLIC, anon, authenticated, service_role, circles_admin_native_executor;
GRANT EXECUTE ON FUNCTION circles_admin.native_user_unsuspend(uuid,text,text,text,uuid,text,text,integer)
  TO circles_admin_runtime;


-- Read-only post takedown state for the posts directory.
CREATE OR REPLACE FUNCTION circles_admin.native_post_taken_down(p_post_id integer)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, circles_app AS $$
  SELECT EXISTS (
    SELECT 1 FROM circles_app."contentTakedowns"
    WHERE "targetType" = 'post' AND "targetId" = p_post_id
  );
$$;
ALTER FUNCTION circles_admin.native_post_taken_down(integer) OWNER TO postgres;
REVOKE ALL ON FUNCTION circles_admin.native_post_taken_down(integer)
  FROM PUBLIC, anon, authenticated, service_role, circles_admin_native_executor;
GRANT EXECUTE ON FUNCTION circles_admin.native_post_taken_down(integer)
  TO circles_admin_runtime;

CREATE OR REPLACE FUNCTION circles_admin.native_post_takedown(
  p_operator_id uuid, p_open_id text, p_session_fingerprint text, p_app_id text,
  p_request_id uuid, p_request_digest text, p_note text, p_post_id integer
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, circles_admin, circles_app
AS $$
DECLARE
  v_actor record;
  v_trim_chars constant text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  v_note text := btrim(p_note, v_trim_chars);
BEGIN
  SELECT * INTO v_actor FROM circles_admin.native_require_actor(p_operator_id, p_open_id, p_session_fingerprint, p_app_id);
  IF v_actor.operator_role NOT IN ('owner', 'admin') OR v_actor.source_role <> 'admin' THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN takedown requires owner/admin and source platform admin' USING ERRCODE = 'P0001';
  END IF;
  IF char_length(v_note) < 5 OR char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'NATIVE_BAD_REQUEST takedown note must be 5 to 500 characters' USING ERRCODE = 'P0001';
  END IF;
  PERFORM 1 FROM circles_app.posts WHERE id = p_post_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_NOT_FOUND post was not found' USING ERRCODE = 'P0001'; END IF;

  INSERT INTO circles_app."contentTakedowns" ("targetType", "targetId", reason, source, "takenDownBy")
  VALUES ('post', p_post_id, v_note, 'admin', v_actor.source_user_id)
  ON CONFLICT ("targetType", "targetId") DO UPDATE
    SET reason = EXCLUDED.reason, source = 'admin', "takenDownBy" = EXCLUDED."takenDownBy"
    WHERE circles_app."contentTakedowns".source <> 'author_deleted';

  UPDATE circles_app."safetyReports"
  SET status = 'actioned', "reviewedBy" = v_actor.source_user_id, "reviewedAt" = now(),
      "resolutionNote" = v_note, "updatedAt" = now()
  WHERE "targetType" = 'post' AND "targetId" = p_post_id AND status = 'open';

  PERFORM circles_admin.native_append_audit(
    p_operator_id, v_actor.operator_name, v_actor.operator_role, v_actor.source_user_id,
    p_request_id, p_request_digest, 'post.takedown', 'post', p_post_id::text, v_note,
    jsonb_build_object('postId', p_post_id)
  );
END;
$$;
ALTER FUNCTION circles_admin.native_post_takedown(uuid,text,text,text,uuid,text,text,integer) OWNER TO postgres;
REVOKE ALL ON FUNCTION circles_admin.native_post_takedown(uuid,text,text,text,uuid,text,text,integer)
  FROM PUBLIC, anon, authenticated, service_role, circles_admin_native_executor;
GRANT EXECUTE ON FUNCTION circles_admin.native_post_takedown(uuid,text,text,text,uuid,text,text,integer)
  TO circles_admin_runtime;

CREATE OR REPLACE FUNCTION circles_admin.native_post_restore(
  p_operator_id uuid, p_open_id text, p_session_fingerprint text, p_app_id text,
  p_request_id uuid, p_request_digest text, p_note text, p_post_id integer
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, circles_admin, circles_app
AS $$
DECLARE
  v_actor record;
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
  PERFORM 1 FROM circles_app.posts WHERE id = p_post_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_NOT_FOUND post was not found' USING ERRCODE = 'P0001'; END IF;

  DELETE FROM circles_app."contentTakedowns"
  WHERE "targetType" = 'post' AND "targetId" = p_post_id AND source <> 'author_deleted';

  PERFORM circles_admin.native_append_audit(
    p_operator_id, v_actor.operator_name, v_actor.operator_role, v_actor.source_user_id,
    p_request_id, p_request_digest, 'post.restore', 'post', p_post_id::text, v_note,
    jsonb_build_object('postId', p_post_id)
  );
END;
$$;
ALTER FUNCTION circles_admin.native_post_restore(uuid,text,text,text,uuid,text,text,integer) OWNER TO postgres;
REVOKE ALL ON FUNCTION circles_admin.native_post_restore(uuid,text,text,text,uuid,text,text,integer)
  FROM PUBLIC, anon, authenticated, service_role, circles_admin_native_executor;
GRANT EXECUTE ON FUNCTION circles_admin.native_post_restore(uuid,text,text,text,uuid,text,text,integer)
  TO circles_admin_runtime;

COMMIT;
