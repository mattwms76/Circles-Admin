-- PREPARED, not applied. Owner-gated co-host removal for the admin console.
-- Requires circles_app."liveCoHosts" from Circles migration 0078.
-- native_stream_remove_cohost revokes one seat and audits stream.removeCohost.
-- native_stream_release_cohosts closes every open seat after stream.forceEnd.
-- Do not apply this from CI. Set circles.dbpolicy_approval first, as with other
-- prepared admin routines, and apply it as the postgres owner.
-- The routines are owned by circles_admin_native_executor. That role has no
-- bypassrls, so this file also grants the columns and the row policy it needs.
-- LiveKit disconnect is not done in SQL. After the admin transaction commits,
-- the console deletes the room on force-end, or removes that participant,
-- when LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET are set. Otherwise
-- the Circles host reconcile removes a co-host whose seat is no longer active.

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
SET LOCAL search_path = pg_catalog;

DO $preflight$
BEGIN
  IF session_user <> 'postgres' OR current_user <> 'postgres'
    OR pg_catalog.current_setting('circles.dbpolicy_approval', true) IS DISTINCT FROM 'DBPOLICY_OWNER_APPROVED_V1'
    OR pg_catalog.current_setting('server_version_num')::integer NOT BETWEEN 170000 AND 179999 THEN
    RAISE EXCEPTION 'Live co-host admin routines require explicit postgres owner approval and PostgreSQL 17.x';
  END IF;
  IF pg_catalog.to_regclass('circles_app."liveCoHosts"') IS NULL
    OR NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'circles_admin_native_executor'
    )
    OR NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'circles_admin_runtime'
    ) THEN
    RAISE EXCEPTION 'migration 0078 and the admin native roles are required first';
  END IF;
END
$preflight$;

GRANT SELECT ON TABLE circles_app."liveCoHosts" TO circles_admin_native_executor;
GRANT UPDATE (status, "leftAt")
  ON TABLE circles_app."liveCoHosts" TO circles_admin_native_executor;
GRANT SELECT ("hostId", "streamId", "lastHeartbeatAt")
  ON TABLE circles_app."activeHostLeases" TO circles_admin_native_executor;
GRANT UPDATE ("streamId", "lastHeartbeatAt")
  ON TABLE circles_app."activeHostLeases" TO circles_admin_native_executor;
DROP POLICY IF EXISTS circles_admin_native_exec_livecohosts ON circles_app."liveCoHosts";
CREATE POLICY circles_admin_native_exec_livecohosts ON circles_app."liveCoHosts"
  AS PERMISSIVE FOR ALL TO circles_admin_native_executor
  USING (true) WITH CHECK (true);

CREATE OR REPLACE FUNCTION circles_admin.native_stream_release_cohosts(p_stream_id integer)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, circles_admin, circles_app
AS $$
BEGIN
  IF pg_catalog.to_regclass('circles_app."liveCoHosts"') IS NULL THEN
    RETURN;
  END IF;
  UPDATE circles_app."activeHostLeases" lease
  SET "streamId" = NULL, "lastHeartbeatAt" = NULL
  WHERE lease."streamId" = p_stream_id
    AND lease."hostId" IN (
      SELECT c."userId" FROM circles_app."liveCoHosts" c
      WHERE c."streamId" = p_stream_id AND c.status IN ('invited', 'active')
    );
  UPDATE circles_app."liveCoHosts"
  SET status = 'left', "leftAt" = pg_catalog.now()
  WHERE "streamId" = p_stream_id AND status IN ('invited', 'active');
END;
$$;

CREATE OR REPLACE FUNCTION circles_admin.native_stream_remove_cohost(
  p_operator_id uuid,
  p_open_id text,
  p_session_fingerprint text,
  p_app_id text,
  p_request_id uuid,
  p_request_digest text,
  p_note text,
  p_stream_id integer,
  p_user_id integer
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, circles_admin, circles_app
AS $$
DECLARE
  actor record;
  prior record;
  note_text text := btrim(p_note);
BEGIN
  SELECT * INTO actor FROM circles_admin.native_require_actor(
    p_operator_id, p_open_id, p_session_fingerprint, p_app_id
  );
  IF actor.operator_role NOT IN ('owner', 'admin') OR actor.source_role <> 'admin' THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN co-host removal requires owner/admin and source platform admin'
      USING ERRCODE = 'P0001';
  END IF;
  IF p_request_id IS NULL OR p_request_digest !~ '^[a-f0-9]{64}$'
    OR char_length(note_text) < 5 OR p_stream_id < 1 OR p_user_id < 1 THEN
    RAISE EXCEPTION 'NATIVE_BAD_REQUEST valid request, stream and co-host are required'
      USING ERRCODE = 'P0001';
  END IF;
  IF pg_catalog.to_regclass('circles_app."liveCoHosts"') IS NULL THEN
    RAISE EXCEPTION 'NATIVE_UNAVAILABLE live co-hosts are not installed' USING ERRCODE = 'P0001';
  END IF;
  PERFORM 1 FROM circles_app.streams WHERE id = p_stream_id AND status = 'live';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NATIVE_NOT_FOUND live stream was not found' USING ERRCODE = 'P0001';
  END IF;
  SELECT action, target_kind, target_id, request_digest, note INTO prior
  FROM circles_admin.audit
  WHERE actor_operator_id = p_operator_id AND request_id = p_request_id;
  IF FOUND THEN
    IF prior.action IS DISTINCT FROM 'stream.removeCohost'
      OR prior.target_kind IS DISTINCT FROM 'stream'
      OR prior.target_id IS DISTINCT FROM p_stream_id::text
      OR prior.request_digest IS DISTINCT FROM p_request_digest
      OR prior.note IS DISTINCT FROM note_text THEN
      RAISE EXCEPTION 'NATIVE_CONFLICT request payload collision' USING ERRCODE = 'P0001';
    END IF;
    RETURN;
  END IF;
  UPDATE circles_app."liveCoHosts"
  SET status = 'removed', "leftAt" = pg_catalog.now()
  WHERE "streamId" = p_stream_id AND "userId" = p_user_id
    AND status IN ('invited', 'active');
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NATIVE_NOT_FOUND co-host seat was not found' USING ERRCODE = 'P0001';
  END IF;
  UPDATE circles_app."activeHostLeases"
  SET "streamId" = NULL, "lastHeartbeatAt" = NULL
  WHERE "hostId" = p_user_id AND "streamId" = p_stream_id;
  PERFORM circles_admin.native_append_audit(
    p_operator_id, actor.operator_name, actor.operator_role, actor.source_user_id,
    p_request_id, p_request_digest, 'stream.removeCohost', 'stream', p_stream_id::text, note_text,
    jsonb_build_object('streamId', p_stream_id, 'userId', p_user_id)
  );
END;
$$;

ALTER FUNCTION circles_admin.native_stream_release_cohosts(integer)
  OWNER TO circles_admin_native_executor;
ALTER FUNCTION circles_admin.native_stream_remove_cohost(uuid, text, text, text, uuid, text, text, integer, integer)
  OWNER TO circles_admin_native_executor;
REVOKE ALL ON FUNCTION circles_admin.native_stream_release_cohosts(integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION circles_admin.native_stream_remove_cohost(uuid, text, text, text, uuid, text, text, integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION circles_admin.native_stream_release_cohosts(integer) TO circles_admin_runtime;
GRANT EXECUTE ON FUNCTION circles_admin.native_stream_remove_cohost(uuid, text, text, text, uuid, text, text, integer, integer) TO circles_admin_runtime;

COMMIT;
