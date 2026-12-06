-- PREPARED ONLY: G14 approved pause, not provider/native/deployment acceptance.
-- Requires exact source cohort plus 0062, immutable app-bound actor/audit and G09.
-- Parent HTTP admission must independently require fresh signed TOTP step-up.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
DO $preflight$
DECLARE r record; p pg_catalog.pg_proc%ROWTYPE; executor oid; runtime oid; g08_exact boolean := false;
BEGIN
  IF session_user<>'postgres' OR current_user<>'postgres'
    OR current_setting('circles.dbpolicy_approval',true) IS DISTINCT FROM 'DBPOLICY_OWNER_APPROVED_V1'
    OR current_setting('server_version_num')::integer NOT BETWEEN 170000 AND 179999 THEN
    RAISE EXCEPTION 'G14 requires explicit saved postgres owner approval and PostgreSQL 17.x';
  END IF;
  SELECT oid INTO executor FROM pg_catalog.pg_roles WHERE rolname='circles_admin_native_executor';
  SELECT oid INTO runtime FROM pg_catalog.pg_roles WHERE rolname='circles_admin_runtime';
  IF executor IS NULL OR runtime IS NULL OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE oid=executor
    AND (rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolbypassrls))
    OR pg_has_role(runtime,executor,'MEMBER') OR pg_has_role(runtime,executor,'SET')
    OR has_schema_privilege(executor,'circles_admin','CREATE') THEN
    RAISE EXCEPTION 'G14 sealed executor posture/membership/schema privilege drift';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_proc q JOIN pg_catalog.pg_namespace n ON n.oid=q.pronamespace
    WHERE n.nspname='circles_admin' AND q.proname='native_retained_metrics') THEN
    SELECT q.* INTO p FROM pg_catalog.pg_proc q JOIN pg_catalog.pg_namespace n ON n.oid=q.pronamespace
      WHERE n.nspname='circles_admin' AND q.proname='native_retained_metrics'
        AND pg_catalog.oidvectortypes(q.proargtypes)='uuid, text, text, text, timestamp with time zone, timestamp with time zone';
    IF NOT FOUND OR p.proowner<>executor OR NOT p.prosecdef OR p.prorettype<>'jsonb'::regtype
      OR p.provolatile<>'v' OR p.prokind<>'f' OR p.proisstrict OR p.proleakproof OR p.proparallel<>'u'
      OR p.pronargdefaults<>0 OR p.proargnames IS DISTINCT FROM ARRAY['p_operator_id','p_open_id','p_session_fingerprint','p_app_id','p_from','p_to']
      OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, circles_admin, circles_app']
      OR p.prolang<>(SELECT oid FROM pg_catalog.pg_language WHERE lanname='plpgsql')
      OR encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')<>'31164dee5f40749bc9ddcd42834b8cfd8c1ddce0c78b1ae20b8f80227f2784b0'
      OR (SELECT count(*) FROM pg_catalog.pg_proc q JOIN pg_catalog.pg_namespace n ON n.oid=q.pronamespace
        WHERE n.nspname='circles_admin' AND q.proname='native_retained_metrics')<>1
      OR (SELECT count(*) FROM pg_catalog.aclexplode(p.proacl))<>2
      OR EXISTS (SELECT 1 FROM pg_catalog.aclexplode(p.proacl) a
        WHERE a.grantee NOT IN (executor,runtime) OR a.grantor<>executor OR a.privilege_type<>'EXECUTE' OR a.is_grantable)
      OR NOT has_function_privilege(runtime,p.oid,'EXECUTE') OR has_function_privilege('public',p.oid,'EXECUTE') THEN
      RAISE EXCEPTION 'G14 exact G08 predecessor helper drift';
    END IF;
    g08_exact := true;
  END IF;
  -- G08 can leave exactly one inert self-granted postgres edge (no ADMIN,
  -- INHERIT or SET). Permit it only with the exact captured G08 helper above.
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members WHERE member=executor)
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members WHERE roleid=executor AND
      (member<>(SELECT oid FROM pg_catalog.pg_roles WHERE rolname='postgres') OR inherit_option OR set_option
        OR (NOT admin_option AND (NOT g08_exact OR grantor<>(SELECT oid FROM pg_catalog.pg_roles WHERE rolname='postgres')))))
    OR (SELECT count(*) FROM pg_catalog.pg_auth_members WHERE roleid=executor AND admin_option)<>1
    OR (SELECT count(*) FROM pg_catalog.pg_auth_members WHERE roleid=executor AND NOT admin_option)>1 THEN
    RAISE EXCEPTION 'G14 unreviewed sealed executor role edge';
  END IF;
  IF (SELECT nspowner FROM pg_catalog.pg_namespace WHERE nspname='circles_admin') IS DISTINCT FROM
    (SELECT oid FROM pg_catalog.pg_roles WHERE rolname='postgres') THEN
    RAISE EXCEPTION 'G14 schema ownership drift';
  END IF;
  FOR r IN SELECT * FROM (VALUES
    ('native_require_actor','uuid, text, text, text',false,'a1ec58212e469cd3d3823f87253f843554b8766e1ab59a02cc3c869fa4b658f1'),
    ('native_append_audit','uuid, text, text, integer, uuid, text, text, text, text, text, jsonb',false,'2a38e2283fbdd0a5b991cb8e624516fad81a3ae0111f97177a0156500c71d622'),
    ('native_user_suspend','uuid, text, text, text, uuid, text, text, integer',true,'8014e7ea685371ff0c4a997db949e26b7cfaefd1520e96699435252f181f5827')
  ) x(name,args,runtime_execute,body_sha256) LOOP
    SELECT q.* INTO p FROM pg_catalog.pg_proc q JOIN pg_catalog.pg_namespace n ON n.oid=q.pronamespace
      WHERE n.nspname='circles_admin' AND q.proname=r.name AND pg_catalog.oidvectortypes(q.proargtypes)=r.args;
    IF NOT FOUND OR p.proowner<>executor OR NOT p.prosecdef
      OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, circles_admin, circles_app']
      OR encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')<>r.body_sha256
      OR has_function_privilege('public',p.oid,'EXECUTE')
      OR has_function_privilege(runtime,p.oid,'EXECUTE') IS DISTINCT FROM r.runtime_execute
      OR EXISTS (SELECT 1 FROM pg_catalog.aclexplode(COALESCE(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
        WHERE a.grantee<>executor AND (NOT r.runtime_execute OR a.grantee<>runtime))
      OR (SELECT count(*) FROM pg_catalog.pg_proc q JOIN pg_catalog.pg_namespace n ON n.oid=q.pronamespace
        WHERE n.nspname='circles_admin' AND q.proname=r.name)<>1 THEN
      RAISE EXCEPTION 'G14 sealed actor/audit/G09 prerequisite drift: %',r.name;
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_policy WHERE polrelid='circles_admin.sessions'::regclass
    AND polname='circles_admin_sessions_provider_allowed' AND NOT polpermissive AND polcmd='r' AND executor=ANY(polroles)
    AND pg_get_expr(polqual,polrelid)='circles_admin.supabase_session_allowed((fingerprint)::text)')
    OR NOT has_function_privilege(executor,'circles_admin.supabase_session_allowed(text)','EXECUTE') THEN
    RAISE EXCEPTION 'G14 provider-bound session prerequisite drift';
  END IF;
  FOR r IN SELECT * FROM (VALUES ('circles'),('streams'),('activeHostLeases'),('liveSignals')) x(name) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='circles_app' AND c.relname=r.name AND c.relkind='r' AND c.relrowsecurity AND c.relforcerowsecurity) THEN
      RAISE EXCEPTION 'G14 requires exact source FORCE RLS dependency: %',r.name;
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
    WHERE a.attrelid='circles_app.circles'::regclass AND a.attname='paused' AND NOT a.attisdropped
      AND a.atttypid='boolean'::regtype AND a.attnotnull AND pg_get_expr(d.adbin,d.adrelid)='false') THEN
    RAISE EXCEPTION 'G14 requires complete owner-only approved paused field';
  END IF;
  IF has_column_privilege('circles_app_runtime','circles_app.circles','paused','UPDATE')
    OR has_column_privilege('circles_app_runtime','circles_app.circles','paused','INSERT') THEN
    RAISE EXCEPTION 'G14 requires complete owner-only approved paused field';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_proc q JOIN pg_catalog.pg_namespace n ON n.oid=q.pronamespace
    WHERE n.nspname='circles_admin' AND q.proname='native_circle_set_paused') THEN
    RAISE EXCEPTION 'G14 fresh additive installation required; overloads/reapplication refused';
  END IF;
END;
$preflight$;

-- Exact delta only: reuse existing executor circle/live policies and lifecycle grants.
GRANT SELECT (paused) ON circles_app.circles TO circles_admin_runtime;
GRANT UPDATE (paused) ON circles_app.circles TO circles_admin_native_executor;
GRANT SELECT (action,target_kind,target_id,request_digest,note,request_metadata)
  ON circles_admin.audit TO circles_admin_native_executor;
DO $ownership_setup$
BEGIN
  PERFORM set_config('circles_admin.g14_principal',current_user,true);
  PERFORM set_config('circles_admin.g14_had_set',pg_has_role(current_user,'circles_admin_native_executor','SET')::text,true);
  PERFORM set_config('circles_admin.g14_had_member',pg_has_role(current_user,'circles_admin_native_executor','MEMBER')::text,true);
  PERFORM set_config('circles_admin.g14_had_self_inert',(EXISTS (
    SELECT 1 FROM pg_catalog.pg_auth_members WHERE roleid='circles_admin_native_executor'::regrole
      AND member=current_user::regrole AND grantor=current_user::regrole
      AND NOT admin_option AND NOT inherit_option AND NOT set_option))::text,true);
  IF NOT pg_has_role(current_user,'circles_admin_native_executor','SET') THEN
    EXECUTE format('GRANT circles_admin_native_executor TO %I WITH SET TRUE, INHERIT FALSE',current_user);
  END IF;
  GRANT CREATE ON SCHEMA circles_admin TO circles_admin_native_executor;
END;
$ownership_setup$;
SELECT set_config('role','circles_admin_native_executor',true);
CREATE FUNCTION circles_admin.native_circle_set_paused(
  p_operator_id uuid,p_open_id text,p_session_fingerprint text,p_app_id text,
  p_request_id uuid,p_request_digest text,p_note text,p_circle_id integer,p_value boolean
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,circles_admin,circles_app AS $$
DECLARE
  actor record; prior record; host_id integer; ended_ids integer[] := '{}';
  trim_chars constant text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  note_text text := btrim(p_note,trim_chars);
BEGIN
  IF p_request_id IS NULL OR p_request_digest IS NULL OR p_request_digest !~ '^[a-f0-9]{64}$'
    OR p_note IS NULL OR char_length(note_text) NOT BETWEEN 5 AND 500
    OR p_circle_id IS NULL OR p_circle_id<1 OR p_value IS NULL THEN
    RAISE EXCEPTION 'NATIVE_BAD_REQUEST valid request, positive circle, boolean and 5-500 code-point note required';
  END IF;
  -- Same exact app/provider-bound predicates as native_require_actor, but u is
  -- NO KEY UPDATE. Its unchanged full FOR UPDATE would invert user->circle with
  -- a creator's circle->stream host FK KEY SHARE; circle-before-actor would also
  -- invert existing native actor->circle actions. Keep actor/session first while
  -- permitting host FK reads. This blocks role changes/deletion, not FK key share.
  SELECT u.id AS source_user_id,o.name AS operator_name,o.role AS operator_role,u.role::text AS source_role
    INTO actor FROM circles_admin.operators o JOIN circles_admin.sessions s ON s.operator_id=o.id
    JOIN circles_app.users u ON u."openId"=o.open_id
    WHERE o.id=p_operator_id AND o.open_id=p_open_id AND s.fingerprint=p_session_fingerprint
      AND p_app_id IS NOT NULL AND p_app_id<>'' AND s.app_id=p_app_id
      AND s.revoked_at IS NULL AND s.expires_at>now() AND o.status='active'
    FOR UPDATE OF o,s FOR NO KEY UPDATE OF u;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN active operator, app-bound session, and source actor are required';
  END IF;
  IF actor.operator_role NOT IN ('owner','admin') OR actor.source_role<>'admin' THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN current console owner/admin and source platform admin required';
  END IF;
  IF NOT circles_admin.supabase_session_allowed(p_session_fingerprint) THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN current provider-bound session required';
  END IF;
  -- Parent lock precedes ALL lease/stream/upload/content locks, as in the source.
  PERFORM 1 FROM circles_app.circles WHERE id=p_circle_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_NOT_FOUND circle was not found'; END IF;
  SELECT action,target_kind,target_id,request_digest,note,request_metadata INTO prior FROM circles_admin.audit
    WHERE actor_operator_id=p_operator_id AND request_id=p_request_id;
  IF FOUND THEN
    IF prior.action IS DISTINCT FROM 'circle.pause' OR prior.target_kind IS DISTINCT FROM 'circle'
      OR prior.target_id IS DISTINCT FROM p_circle_id::text OR prior.request_digest IS DISTINCT FROM p_request_digest
      OR prior.note IS DISTINCT FROM note_text
      OR prior.request_metadata->'metadata'->'paused' IS DISTINCT FROM to_jsonb(p_value) THEN
      RAISE EXCEPTION 'NATIVE_CONFLICT request payload collision';
    END IF;
    -- Acknowledgement only: an old pause/unpause receipt never overrides a later decision.
    RETURN;
  END IF;
  IF p_value THEN
    -- The parent is locked: no circle stream may be admitted or moved into this
    -- circle concurrently. Lock first-use/existing host leases in ascending host
    -- order, then streams in the established host/createdAt-desc/id-desc order.
    FOR host_id IN SELECT DISTINCT "hostId" FROM circles_app.streams
      WHERE "circleId"=p_circle_id AND status='live' AND "hostId" IS NOT NULL ORDER BY "hostId" LOOP
      INSERT INTO circles_app."activeHostLeases" ("hostId") VALUES (host_id)
        ON CONFLICT ("hostId") DO UPDATE SET "hostId"=EXCLUDED."hostId";
      PERFORM 1 FROM circles_app."activeHostLeases" WHERE "hostId"=host_id FOR UPDATE;
    END LOOP;
    -- Refuse corrupt foreign pointers instead of taking a foreign lease out of order.
    IF EXISTS (SELECT 1 FROM circles_app."activeHostLeases" lease JOIN circles_app.streams stream ON stream.id=lease."streamId"
      WHERE stream."circleId"=p_circle_id AND stream.status='live' AND lease."hostId" IS DISTINCT FROM stream."hostId") THEN
      RAISE EXCEPTION 'NATIVE_CONFLICT foreign host lease reference requires source repair';
    END IF;
    SELECT COALESCE(array_agg(id),'{}'::integer[]) INTO ended_ids FROM (
      SELECT id FROM circles_app.streams WHERE "circleId"=p_circle_id AND status='live'
        ORDER BY "hostId", "createdAt" DESC,id DESC FOR UPDATE
    ) locked_streams;
    UPDATE circles_app.streams SET status='ended',"endedAt"=now() WHERE id=ANY(ended_ids) AND status='live';
    DELETE FROM circles_app."liveSignals" WHERE "streamId"=ANY(ended_ids);
    UPDATE circles_app."activeHostLeases" SET "streamId"=NULL,"lastHeartbeatAt"=NULL WHERE "streamId"=ANY(ended_ids);
  END IF;
  IF NOT circles_admin.supabase_session_allowed(p_session_fingerprint) THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN current provider-bound session required';
  END IF;
  UPDATE circles_app.circles SET paused=p_value WHERE id=p_circle_id;
  PERFORM circles_admin.native_append_audit(p_operator_id,actor.operator_name,actor.operator_role,actor.source_user_id,
    p_request_id,p_request_digest,'circle.pause','circle',p_circle_id::text,note_text,
    jsonb_build_object('circleId',p_circle_id,'paused',p_value,'endedStreamIds',to_jsonb(ended_ids),
      'endedStreamCount',cardinality(ended_ids),'externalTermination','post-commit-eventual'));
END;
$$;
REVOKE ALL ON FUNCTION circles_admin.native_circle_set_paused(uuid,text,text,text,uuid,text,text,integer,boolean)
  FROM PUBLIC,anon,authenticated,service_role,circles_app_runtime,circles_admin_runtime;
GRANT EXECUTE ON FUNCTION circles_admin.native_circle_set_paused(uuid,text,text,text,uuid,text,text,integer,boolean)
  TO circles_admin_runtime;
SELECT set_config('role',current_setting('circles_admin.g14_principal'),true);
DO $ownership_cleanup$
BEGIN
  REVOKE CREATE ON SCHEMA circles_admin FROM circles_admin_native_executor;
  IF current_setting('circles_admin.g14_had_set')='false' THEN
    IF current_setting('circles_admin.g14_had_self_inert')='true' THEN
      EXECUTE format('GRANT circles_admin_native_executor TO %I WITH ADMIN FALSE, INHERIT FALSE, SET FALSE',current_user);
    ELSIF current_setting('circles_admin.g14_had_member')='true' THEN
      EXECUTE format('REVOKE circles_admin_native_executor FROM %I GRANTED BY %I',current_user,current_user);
    ELSE
      EXECUTE format('REVOKE circles_admin_native_executor FROM %I',current_user);
    END IF;
  END IF;
END;
$ownership_cleanup$;
DO $postflight$
DECLARE p pg_catalog.pg_proc%ROWTYPE; executor oid := 'circles_admin_native_executor'::regrole; runtime oid := 'circles_admin_runtime'::regrole;
BEGIN
  IF has_schema_privilege(executor,'circles_admin','CREATE') OR pg_has_role(runtime,executor,'MEMBER')
    OR pg_has_role(runtime,executor,'SET') OR pg_has_role(current_user,executor,'SET') THEN
    RAISE EXCEPTION 'G14 transient ownership cleanup failed';
  END IF;
  IF current_setting('circles_admin.g14_had_self_inert')='true' AND NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_auth_members WHERE roleid=executor
      AND member=current_user::regrole AND grantor=current_user::regrole
      AND NOT admin_option AND NOT inherit_option AND NOT set_option) THEN
    RAISE EXCEPTION 'G14 prior inert G08 self-edge was not restored';
  END IF;
  SELECT * INTO p FROM pg_catalog.pg_proc WHERE oid='circles_admin.native_circle_set_paused(uuid,text,text,text,uuid,text,text,integer,boolean)'::regprocedure;
  IF p.proowner<>executor OR NOT p.prosecdef OR p.prorettype<>'void'::regtype
    OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, circles_admin, circles_app']
    OR has_function_privilege('public',p.oid,'EXECUTE') OR NOT has_function_privilege(runtime,p.oid,'EXECUTE')
    OR EXISTS (SELECT 1 FROM pg_catalog.aclexplode(p.proacl) a WHERE a.grantee NOT IN (executor,runtime) OR a.is_grantable)
    OR has_column_privilege(runtime,'circles_app.circles','paused','UPDATE')
    OR has_column_privilege(runtime,'circles_app.circles','paused','INSERT') THEN
    RAISE EXCEPTION 'G14 function seal/field ACL failed';
  END IF;
END;
$postflight$;
COMMIT;
