-- PREPARED ONLY. Requires parent/user approval; not an auto-run migration.
-- Successor to already installed 93b32b66 SQL, which is NOT rewritten or replayed.
-- Saved post-native metadata SHA256: 233ed31924b593e2e905b23239efc812eaa12f22b4d1d2fc2522b1bfb8882a01
-- Original Home body MD5: e4a32eb95f439921c483d47c48478987; original write actor MD5: e441e777ab003e0a74e76a47b8a983a2.
-- Only native_circle_home_read is replaced; one sealed internal read helper is added.
-- Needs an already privileged installer; saved postgres schema owner remains unchanged.
-- Parent/user must approve that execution principal; grants/roles are never elevated here.
BEGIN;
SET LOCAL lock_timeout='1s';
SET LOCAL statement_timeout='15s';
DO $home_preflight$
DECLARE v_actual jsonb; v_executor oid; v_runtime oid;
BEGIN
  IF current_setting('server_version_num')::integer NOT BETWEEN 170000 AND 179999
     OR (SELECT nspowner FROM pg_catalog.pg_namespace WHERE nspname='circles_admin') IS DISTINCT FROM 'postgres'::regrole::oid THEN
    RAISE EXCEPTION 'Home read successor requires PG17 and unchanged saved postgres schema ownership';
  END IF;
  SELECT oid INTO v_executor FROM pg_catalog.pg_roles WHERE rolname='circles_admin_native_executor';
  SELECT oid INTO v_runtime FROM pg_catalog.pg_roles WHERE rolname='circles_admin_runtime';
  IF v_executor IS NULL OR v_runtime IS NULL OR EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles WHERE oid=v_executor
      AND (rolcanlogin OR rolsuper OR rolcreaterole OR rolbypassrls OR rolinherit)
  ) OR pg_catalog.pg_has_role(v_runtime,v_executor,'SET') OR pg_catalog.pg_has_role(v_runtime,v_executor,'MEMBER') THEN
    RAISE EXCEPTION 'Home read successor requires unchanged sealed executor/runtime posture';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='circles_admin' AND p.proname='native_require_home_read_actor') THEN
    RAISE EXCEPTION 'Home read helper already exists or is overloaded';
  END IF;
  SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.proname COLLATE "C"),'[]'::jsonb) INTO v_actual FROM (SELECT p.proname, pg_catalog.oidvectortypes(p.proargtypes) AS argtypes,
      pg_catalog.md5(p.prosrc) AS body_md5, p.proconfig, p.prosecdef,
      r.rolname AS owner_name, p.provolatile,
      pg_catalog.pg_get_function_result(p.oid) AS result_type,
      p.proacl::text AS acl, l.lanname AS language
      FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
      JOIN pg_catalog.pg_roles r ON r.oid=p.proowner
      JOIN pg_catalog.pg_language l ON l.oid=p.prolang
      WHERE n.nspname='circles_admin' AND p.proname LIKE 'native\_%' ESCAPE '\'
      ORDER BY p.proname COLLATE "C", p.oid LIMIT 64) x;
  IF v_actual IS DISTINCT FROM $expected$[{"proname":"native_append_audit","argtypes":"uuid, text, text, integer, uuid, text, text, text, text, text, jsonb","body_md5":"136eee8e7c19972e9ed0bf6ed0f1f4f4","proconfig":["search_path=pg_catalog, circles_admin, circles_app"],"prosecdef":true,"owner_name":"circles_admin_native_executor","provolatile":"v","result_type":"void","acl":"{circles_admin_native_executor=X/circles_admin_native_executor}","language":"plpgsql"},{"proname":"native_assert_replay","argtypes":"uuid, text, text, text, text, integer, integer","body_md5":"9a2ef80095d9718428a101aaaef54da5","proconfig":["search_path=pg_catalog, circles_admin, circles_app"],"prosecdef":true,"owner_name":"circles_admin_native_executor","provolatile":"v","result_type":"void","acl":"{circles_admin_native_executor=X/circles_admin_native_executor,circles_admin_runtime=X/circles_admin_native_executor}","language":"plpgsql"},{"proname":"native_circle_home","argtypes":"uuid, text, text, text, uuid, text, text, integer, text, jsonb","body_md5":"c5464b40959418e97d576edff91c4460","proconfig":["search_path=pg_catalog, circles_admin, circles_app"],"prosecdef":true,"owner_name":"circles_admin_native_executor","provolatile":"v","result_type":"void","acl":"{circles_admin_native_executor=X/circles_admin_native_executor,circles_admin_runtime=X/circles_admin_native_executor}","language":"plpgsql"},{"proname":"native_circle_home_read","argtypes":"uuid, text, text, text, integer","body_md5":"e4a32eb95f439921c483d47c48478987","proconfig":["search_path=pg_catalog, circles_admin, circles_app"],"prosecdef":true,"owner_name":"circles_admin_native_executor","provolatile":"v","result_type":"jsonb","acl":"{circles_admin_native_executor=X/circles_admin_native_executor,circles_admin_runtime=X/circles_admin_native_executor}","language":"plpgsql"},{"proname":"native_circle_pin","argtypes":"uuid, text, text, text, uuid, text, text, integer, integer","body_md5":"b72deda599213e976c4fdd273d3b3111","proconfig":["search_path=pg_catalog, circles_admin, circles_app"],"prosecdef":true,"owner_name":"circles_admin_native_executor","provolatile":"v","result_type":"void","acl":"{circles_admin_native_executor=X/circles_admin_native_executor,circles_admin_runtime=X/circles_admin_native_executor}","language":"plpgsql"},{"proname":"native_membership_approve","argtypes":"uuid, text, text, text, uuid, text, text, integer, integer","body_md5":"e5ced53cc30be3d3a3d5c37f8e4459dd","proconfig":["search_path=pg_catalog, circles_admin, circles_app"],"prosecdef":true,"owner_name":"circles_admin_native_executor","provolatile":"v","result_type":"void","acl":"{circles_admin_native_executor=X/circles_admin_native_executor,circles_admin_runtime=X/circles_admin_native_executor}","language":"plpgsql"},{"proname":"native_membership_remove","argtypes":"uuid, text, text, text, uuid, text, text, integer, integer","body_md5":"ed38e910363c3c0fc47e6ebd10ff1349","proconfig":["search_path=pg_catalog, circles_admin, circles_app"],"prosecdef":true,"owner_name":"circles_admin_native_executor","provolatile":"v","result_type":"void","acl":"{circles_admin_native_executor=X/circles_admin_native_executor,circles_admin_runtime=X/circles_admin_native_executor}","language":"plpgsql"},{"proname":"native_membership_role","argtypes":"uuid, text, text, text, uuid, text, text, integer, integer, text","body_md5":"60be64f2c00c532828b00628a9cf8a45","proconfig":["search_path=pg_catalog, circles_admin, circles_app"],"prosecdef":true,"owner_name":"circles_admin_native_executor","provolatile":"v","result_type":"void","acl":"{circles_admin_native_executor=X/circles_admin_native_executor,circles_admin_runtime=X/circles_admin_native_executor}","language":"plpgsql"},{"proname":"native_moderation_resolve","argtypes":"uuid, text, text, text, uuid, text, text, integer, integer, text","body_md5":"20b6a0ae4404a5a8289385bd5d61d09a","proconfig":["search_path=pg_catalog, circles_admin, circles_app"],"prosecdef":true,"owner_name":"circles_admin_native_executor","provolatile":"v","result_type":"void","acl":"{circles_admin_native_executor=X/circles_admin_native_executor,circles_admin_runtime=X/circles_admin_native_executor}","language":"plpgsql"},{"proname":"native_profile_correct","argtypes":"uuid, text, text, text, uuid, text, text, integer, text, text, text","body_md5":"a22657e53fa257f6b23f3d68aaab657d","proconfig":["search_path=pg_catalog, circles_admin, circles_app"],"prosecdef":true,"owner_name":"circles_admin_native_executor","provolatile":"v","result_type":"void","acl":"{circles_admin_native_executor=X/circles_admin_native_executor,circles_admin_runtime=X/circles_admin_native_executor}","language":"plpgsql"},{"proname":"native_require_actor","argtypes":"uuid, text, text, text","body_md5":"e441e777ab003e0a74e76a47b8a983a2","proconfig":["search_path=pg_catalog, circles_admin, circles_app"],"prosecdef":true,"owner_name":"circles_admin_native_executor","provolatile":"v","result_type":"TABLE(source_user_id integer, operator_name text, operator_role text, source_role text)","acl":"{circles_admin_native_executor=X/circles_admin_native_executor}","language":"plpgsql"},{"proname":"native_stream_force_end","argtypes":"uuid, text, text, text, uuid, text, text, integer","body_md5":"ea1ab4d040d02c0d90d67728b528d095","proconfig":["search_path=pg_catalog, circles_admin, circles_app"],"prosecdef":true,"owner_name":"circles_admin_native_executor","provolatile":"v","result_type":"void","acl":"{circles_admin_native_executor=X/circles_admin_native_executor,circles_admin_runtime=X/circles_admin_native_executor}","language":"plpgsql"}]$expected$::jsonb THEN
    RAISE EXCEPTION 'Home read successor exact installed native fingerprint mismatch';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname=current_user AND rolsuper) THEN
    RAISE EXCEPTION 'Home read successor needs an already privileged installer; role grants will not be relaxed';
  END IF;
END;
$home_preflight$;
DO $home_authority_pin$
DECLARE v_actual jsonb;
BEGIN
  SELECT COALESCE(jsonb_agg(to_jsonb(x)),'[]'::jsonb) INTO v_actual FROM (SELECT p.proname, pg_catalog.oidvectortypes(p.proargtypes) AS argtypes,
      pg_catalog.md5(p.prosrc) AS body_md5, p.proconfig, p.prosecdef,
      r.rolname AS owner_name, p.provolatile,
      pg_catalog.pg_get_function_result(p.oid) AS result_type,
      p.proacl::text AS acl, l.lanname AS language
      FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
      JOIN pg_catalog.pg_roles r ON r.oid=p.proowner
      JOIN pg_catalog.pg_language l ON l.oid=p.prolang
      WHERE n.nspname='circles_admin' AND p.proname='scoped_read_allowed'
      ORDER BY p.proname COLLATE "C", p.oid LIMIT 64) x;
  IF v_actual IS DISTINCT FROM $expected$[{"proname":"scoped_read_allowed","argtypes":"uuid, text, text, text, text, integer, text","body_md5":"accfabedfacd65345720d06abfb6d7c4","proconfig":["search_path=pg_catalog, circles_admin, circles_app"],"prosecdef":true,"owner_name":"postgres","provolatile":"v","result_type":"boolean","acl":"{postgres=X/postgres,circles_admin_runtime=X/postgres}","language":"plpgsql"}]$expected$::jsonb THEN
    RAISE EXCEPTION 'Home read successor exact scoped/provider authority fingerprint mismatch';
  END IF;
END;
$home_authority_pin$;
DO $home_authority_pin$
DECLARE v_actual jsonb;
BEGIN
  SELECT COALESCE(jsonb_agg(to_jsonb(x)),'[]'::jsonb) INTO v_actual FROM (SELECT p.proname, pg_catalog.oidvectortypes(p.proargtypes) AS argtypes,
      pg_catalog.md5(p.prosrc) AS body_md5, p.proconfig, p.prosecdef,
      r.rolname AS owner_name, p.provolatile,
      pg_catalog.pg_get_function_result(p.oid) AS result_type,
      p.proacl::text AS acl, l.lanname AS language
      FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
      JOIN pg_catalog.pg_roles r ON r.oid=p.proowner
      JOIN pg_catalog.pg_language l ON l.oid=p.prolang
      WHERE n.nspname='circles_admin' AND p.proname='supabase_session_allowed'
      ORDER BY p.proname COLLATE "C", p.oid LIMIT 64) x;
  IF v_actual IS DISTINCT FROM $expected$[{"proname":"supabase_session_allowed","argtypes":"text","body_md5":"ffc24a53734fabce1331f2bd92d0d88d","proconfig":["search_path=pg_catalog, circles_admin, auth"],"prosecdef":true,"owner_name":"postgres","provolatile":"v","result_type":"boolean","acl":"{postgres=X/postgres,circles_admin_runtime=X/postgres,circles_admin_native_executor=X/postgres}","language":"sql"}]$expected$::jsonb THEN
    RAISE EXCEPTION 'Home read successor exact scoped/provider authority fingerprint mismatch';
  END IF;
END;
$home_authority_pin$;
CREATE TEMP TABLE home_read_preservation (snapshot jsonb NOT NULL) ON COMMIT DROP;
INSERT INTO home_read_preservation SELECT jsonb_build_object(
 'functions',(SELECT jsonb_agg(to_jsonb(x) ORDER BY x.oid) FROM (SELECT p.oid,p.proname,p.prosrc,p.proowner,p.proacl,p.proconfig,p.prosecdef,p.provolatile,p.prolang,p.prorettype,p.proargtypes FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('circles_admin','circles_app') AND p.proname NOT IN ('native_circle_home_read','native_require_home_read_actor') ORDER BY p.oid LIMIT 128) x),
 'relations',(SELECT jsonb_agg(to_jsonb(x) ORDER BY x.oid) FROM (SELECT c.oid,c.relowner,c.relacl,c.relrowsecurity,c.relforcerowsecurity FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('circles_admin','circles_app') ORDER BY c.oid LIMIT 256) x),
 'columns',(SELECT jsonb_agg(to_jsonb(x) ORDER BY x.attrelid,x.attnum) FROM (SELECT a.attrelid,a.attnum,a.attacl FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_class c ON c.oid=a.attrelid JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('circles_admin','circles_app') AND a.attnum>0 AND NOT a.attisdropped ORDER BY a.attrelid,a.attnum LIMIT 1024) x),
 'policies',(SELECT jsonb_agg(to_jsonb(x) ORDER BY x.oid) FROM (SELECT p.* FROM pg_catalog.pg_policy p JOIN pg_catalog.pg_class c ON c.oid=p.polrelid JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('circles_admin','circles_app') ORDER BY p.oid LIMIT 256) x),
 'triggers',(SELECT jsonb_agg(to_jsonb(x) ORDER BY x.oid) FROM (SELECT t.* FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_class c ON c.oid=t.tgrelid JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('circles_admin','circles_app') ORDER BY t.oid LIMIT 512) x),
 'edges',(SELECT jsonb_agg(to_jsonb(x) ORDER BY x.roleid,x.member,x.grantor) FROM (SELECT a.* FROM pg_catalog.pg_auth_members a ORDER BY a.roleid,a.member,a.grantor LIMIT 128) x),
 'roles',(SELECT jsonb_agg(to_jsonb(x) ORDER BY x.oid) FROM (SELECT r.oid,r.rolname,r.rolcanlogin,r.rolsuper,r.rolcreaterole,r.rolcreatedb,r.rolreplication,r.rolbypassrls,r.rolinherit FROM pg_catalog.pg_roles r ORDER BY r.oid LIMIT 128) x)
 );
DO $home_metadata_cap$
DECLARE v_snapshot jsonb; v_pair record;
BEGIN
  SELECT snapshot INTO v_snapshot FROM home_read_preservation LIMIT 1;
  FOR v_pair IN SELECT * FROM (VALUES ('functions',128),('relations',256),('columns',1024),('policies',256),('triggers',512),('edges',128),('roles',128)) limits(key,cap) LOOP
    IF jsonb_array_length(COALESCE(NULLIF(v_snapshot->v_pair.key,'null'::jsonb),'[]'::jsonb)) >= v_pair.cap THEN
      RAISE EXCEPTION 'Home read preservation metadata overflow: %',v_pair.key;
    END IF;
  END LOOP;
END;
$home_metadata_cap$;
CREATE OR REPLACE FUNCTION circles_admin.native_require_home_read_actor(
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
    AND o.role IN ('owner', 'admin', 'moderator', 'analyst')
    AND circles_admin.supabase_session_allowed(s.fingerprint::text)
  FOR SHARE OF o, s, u;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN active operator, app-bound session, and source actor are required' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEXT;
END;
$$;
ALTER FUNCTION circles_admin.native_require_home_read_actor(uuid,text,text,text) OWNER TO circles_admin_native_executor;
REVOKE ALL ON FUNCTION circles_admin.native_require_home_read_actor(uuid,text,text,text) FROM PUBLIC,anon,authenticated,service_role,circles_admin_runtime;
CREATE OR REPLACE FUNCTION circles_admin.native_circle_home_read(
  p_operator_id uuid, p_open_id text, p_fingerprint text, p_app_id text, p_circle_id integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,circles_admin,circles_app AS $$
DECLARE v_actor record; v_home jsonb;
BEGIN
  SELECT * INTO v_actor FROM circles_admin.native_require_home_read_actor(p_operator_id,p_open_id,p_fingerprint,p_app_id);
  IF v_actor.operator_role='analyst' THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN home content is restricted'; END IF;
  PERFORM 1 FROM circles_app.circles WHERE id=p_circle_id FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_NOT_FOUND circle unavailable'; END IF;
  PERFORM 1 FROM circles_app.memberships WHERE "circleId"=p_circle_id
    AND "userId"=v_actor.source_user_id AND role IN ('owner','moderator') FOR SHARE;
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
DO $home_postflight$
DECLARE v_before jsonb; v_after jsonb; v_actual jsonb;
BEGIN
  SELECT snapshot INTO v_before FROM home_read_preservation LIMIT 1;
  SELECT jsonb_build_object(
 'functions',(SELECT jsonb_agg(to_jsonb(x) ORDER BY x.oid) FROM (SELECT p.oid,p.proname,p.prosrc,p.proowner,p.proacl,p.proconfig,p.prosecdef,p.provolatile,p.prolang,p.prorettype,p.proargtypes FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('circles_admin','circles_app') AND p.proname NOT IN ('native_circle_home_read','native_require_home_read_actor') ORDER BY p.oid LIMIT 128) x),
 'relations',(SELECT jsonb_agg(to_jsonb(x) ORDER BY x.oid) FROM (SELECT c.oid,c.relowner,c.relacl,c.relrowsecurity,c.relforcerowsecurity FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('circles_admin','circles_app') ORDER BY c.oid LIMIT 256) x),
 'columns',(SELECT jsonb_agg(to_jsonb(x) ORDER BY x.attrelid,x.attnum) FROM (SELECT a.attrelid,a.attnum,a.attacl FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_class c ON c.oid=a.attrelid JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('circles_admin','circles_app') AND a.attnum>0 AND NOT a.attisdropped ORDER BY a.attrelid,a.attnum LIMIT 1024) x),
 'policies',(SELECT jsonb_agg(to_jsonb(x) ORDER BY x.oid) FROM (SELECT p.* FROM pg_catalog.pg_policy p JOIN pg_catalog.pg_class c ON c.oid=p.polrelid JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('circles_admin','circles_app') ORDER BY p.oid LIMIT 256) x),
 'triggers',(SELECT jsonb_agg(to_jsonb(x) ORDER BY x.oid) FROM (SELECT t.* FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_class c ON c.oid=t.tgrelid JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('circles_admin','circles_app') ORDER BY t.oid LIMIT 512) x),
 'edges',(SELECT jsonb_agg(to_jsonb(x) ORDER BY x.roleid,x.member,x.grantor) FROM (SELECT a.* FROM pg_catalog.pg_auth_members a ORDER BY a.roleid,a.member,a.grantor LIMIT 128) x),
 'roles',(SELECT jsonb_agg(to_jsonb(x) ORDER BY x.oid) FROM (SELECT r.oid,r.rolname,r.rolcanlogin,r.rolsuper,r.rolcreaterole,r.rolcreatedb,r.rolreplication,r.rolbypassrls,r.rolinherit FROM pg_catalog.pg_roles r ORDER BY r.oid LIMIT 128) x)
 ) INTO v_after;
  IF v_before IS DISTINCT FROM v_after THEN RAISE EXCEPTION 'Home read protected metadata changed'; END IF;
  SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.proname COLLATE "C"),'[]'::jsonb) INTO v_actual FROM (SELECT p.proname, pg_catalog.oidvectortypes(p.proargtypes) AS argtypes,
      pg_catalog.md5(p.prosrc) AS body_md5, p.proconfig, p.prosecdef,
      r.rolname AS owner_name, p.provolatile,
      pg_catalog.pg_get_function_result(p.oid) AS result_type,
      p.proacl::text AS acl, l.lanname AS language
      FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
      JOIN pg_catalog.pg_roles r ON r.oid=p.proowner
      JOIN pg_catalog.pg_language l ON l.oid=p.prolang
      WHERE n.nspname='circles_admin' AND p.proname LIKE 'native\_%' ESCAPE '\'
      ORDER BY p.proname COLLATE "C", p.oid LIMIT 64) x;
  IF v_actual IS DISTINCT FROM $expected$[{"proname":"native_append_audit","argtypes":"uuid, text, text, integer, uuid, text, text, text, text, text, jsonb","body_md5":"136eee8e7c19972e9ed0bf6ed0f1f4f4","proconfig":["search_path=pg_catalog, circles_admin, circles_app"],"prosecdef":true,"owner_name":"circles_admin_native_executor","provolatile":"v","result_type":"void","acl":"{circles_admin_native_executor=X/circles_admin_native_executor}","language":"plpgsql"},{"proname":"native_assert_replay","argtypes":"uuid, text, text, text, text, integer, integer","body_md5":"9a2ef80095d9718428a101aaaef54da5","proconfig":["search_path=pg_catalog, circles_admin, circles_app"],"prosecdef":true,"owner_name":"circles_admin_native_executor","provolatile":"v","result_type":"void","acl":"{circles_admin_native_executor=X/circles_admin_native_executor,circles_admin_runtime=X/circles_admin_native_executor}","language":"plpgsql"},{"proname":"native_circle_home","argtypes":"uuid, text, text, text, uuid, text, text, integer, text, jsonb","body_md5":"c5464b40959418e97d576edff91c4460","proconfig":["search_path=pg_catalog, circles_admin, circles_app"],"prosecdef":true,"owner_name":"circles_admin_native_executor","provolatile":"v","result_type":"void","acl":"{circles_admin_native_executor=X/circles_admin_native_executor,circles_admin_runtime=X/circles_admin_native_executor}","language":"plpgsql"},{"proname":"native_circle_home_read","argtypes":"uuid, text, text, text, integer","body_md5":"fe54d79fb483d75886d67e0bcc336915","proconfig":["search_path=pg_catalog, circles_admin, circles_app"],"prosecdef":true,"owner_name":"circles_admin_native_executor","provolatile":"v","result_type":"jsonb","acl":"{circles_admin_native_executor=X/circles_admin_native_executor,circles_admin_runtime=X/circles_admin_native_executor}","language":"plpgsql"},{"proname":"native_circle_pin","argtypes":"uuid, text, text, text, uuid, text, text, integer, integer","body_md5":"b72deda599213e976c4fdd273d3b3111","proconfig":["search_path=pg_catalog, circles_admin, circles_app"],"prosecdef":true,"owner_name":"circles_admin_native_executor","provolatile":"v","result_type":"void","acl":"{circles_admin_native_executor=X/circles_admin_native_executor,circles_admin_runtime=X/circles_admin_native_executor}","language":"plpgsql"},{"proname":"native_membership_approve","argtypes":"uuid, text, text, text, uuid, text, text, integer, integer","body_md5":"e5ced53cc30be3d3a3d5c37f8e4459dd","proconfig":["search_path=pg_catalog, circles_admin, circles_app"],"prosecdef":true,"owner_name":"circles_admin_native_executor","provolatile":"v","result_type":"void","acl":"{circles_admin_native_executor=X/circles_admin_native_executor,circles_admin_runtime=X/circles_admin_native_executor}","language":"plpgsql"},{"proname":"native_membership_remove","argtypes":"uuid, text, text, text, uuid, text, text, integer, integer","body_md5":"ed38e910363c3c0fc47e6ebd10ff1349","proconfig":["search_path=pg_catalog, circles_admin, circles_app"],"prosecdef":true,"owner_name":"circles_admin_native_executor","provolatile":"v","result_type":"void","acl":"{circles_admin_native_executor=X/circles_admin_native_executor,circles_admin_runtime=X/circles_admin_native_executor}","language":"plpgsql"},{"proname":"native_membership_role","argtypes":"uuid, text, text, text, uuid, text, text, integer, integer, text","body_md5":"60be64f2c00c532828b00628a9cf8a45","proconfig":["search_path=pg_catalog, circles_admin, circles_app"],"prosecdef":true,"owner_name":"circles_admin_native_executor","provolatile":"v","result_type":"void","acl":"{circles_admin_native_executor=X/circles_admin_native_executor,circles_admin_runtime=X/circles_admin_native_executor}","language":"plpgsql"},{"proname":"native_moderation_resolve","argtypes":"uuid, text, text, text, uuid, text, text, integer, integer, text","body_md5":"20b6a0ae4404a5a8289385bd5d61d09a","proconfig":["search_path=pg_catalog, circles_admin, circles_app"],"prosecdef":true,"owner_name":"circles_admin_native_executor","provolatile":"v","result_type":"void","acl":"{circles_admin_native_executor=X/circles_admin_native_executor,circles_admin_runtime=X/circles_admin_native_executor}","language":"plpgsql"},{"proname":"native_profile_correct","argtypes":"uuid, text, text, text, uuid, text, text, integer, text, text, text","body_md5":"a22657e53fa257f6b23f3d68aaab657d","proconfig":["search_path=pg_catalog, circles_admin, circles_app"],"prosecdef":true,"owner_name":"circles_admin_native_executor","provolatile":"v","result_type":"void","acl":"{circles_admin_native_executor=X/circles_admin_native_executor,circles_admin_runtime=X/circles_admin_native_executor}","language":"plpgsql"},{"proname":"native_require_actor","argtypes":"uuid, text, text, text","body_md5":"e441e777ab003e0a74e76a47b8a983a2","proconfig":["search_path=pg_catalog, circles_admin, circles_app"],"prosecdef":true,"owner_name":"circles_admin_native_executor","provolatile":"v","result_type":"TABLE(source_user_id integer, operator_name text, operator_role text, source_role text)","acl":"{circles_admin_native_executor=X/circles_admin_native_executor}","language":"plpgsql"},{"proname":"native_require_home_read_actor","argtypes":"uuid, text, text, text","body_md5":"1314b214462f2b3f7328125f9c3ff1b3","proconfig":["search_path=pg_catalog, circles_admin, circles_app"],"prosecdef":true,"owner_name":"circles_admin_native_executor","provolatile":"v","result_type":"TABLE(source_user_id integer, operator_name text, operator_role text, source_role text)","acl":"{circles_admin_native_executor=X/circles_admin_native_executor}","language":"plpgsql"},{"proname":"native_stream_force_end","argtypes":"uuid, text, text, text, uuid, text, text, integer","body_md5":"ea1ab4d040d02c0d90d67728b528d095","proconfig":["search_path=pg_catalog, circles_admin, circles_app"],"prosecdef":true,"owner_name":"circles_admin_native_executor","provolatile":"v","result_type":"void","acl":"{circles_admin_native_executor=X/circles_admin_native_executor,circles_admin_runtime=X/circles_admin_native_executor}","language":"plpgsql"}]$expected$::jsonb THEN
    RAISE EXCEPTION 'Home read successor exact postflight fingerprint mismatch';
  END IF;
END;
$home_postflight$;
COMMIT;
