-- PREPARED ONLY: G09 source-b22 account safety. Never register/activate by name alone.
-- Requires exact reviewed source cohort, immutable security installer, app-binding 004,
-- source identity 0012, independent fresh signed TOTP at HTTP admission and parent
-- capability/schema/health/recovery integration. Does not replace draft 0011 or replay.
-- All source writes are inside sealed functions, never Admin-runtime direct DML.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
DO $preflight$
DECLARE r record; p pg_catalog.pg_proc%ROWTYPE; executor oid; runtime oid;
BEGIN
  IF current_user <> 'postgres' OR current_setting('server_version_num')::integer NOT BETWEEN 170000 AND 179999 THEN
    RAISE EXCEPTION 'G09 requires saved postgres owner and PostgreSQL 17.x';
  END IF;
  SELECT oid INTO executor FROM pg_catalog.pg_roles WHERE rolname='circles_admin_native_executor';
  SELECT oid INTO runtime FROM pg_catalog.pg_roles WHERE rolname='circles_admin_runtime';
  IF executor IS NULL OR runtime IS NULL OR EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles WHERE oid=executor
    AND (rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolbypassrls)
  ) OR pg_has_role(runtime,executor,'MEMBER') OR pg_has_role(runtime,executor,'SET')
    OR has_schema_privilege(executor,'circles_admin','CREATE') THEN
    RAISE EXCEPTION 'G09 sealed executor posture/membership/schema privilege drift';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members WHERE member=executor)
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members WHERE roleid=executor
      AND (member<>(SELECT oid FROM pg_catalog.pg_roles WHERE rolname='postgres')
        OR NOT admin_option OR inherit_option OR set_option)) THEN
    RAISE EXCEPTION 'G09 unreviewed sealed executor role edge';
  END IF;
  IF (SELECT nspowner FROM pg_catalog.pg_namespace WHERE nspname='circles_admin') IS DISTINCT FROM
     (SELECT oid FROM pg_catalog.pg_roles WHERE rolname='postgres') THEN
    RAISE EXCEPTION 'G09 schema ownership drift';
  END IF;
  FOR r IN SELECT * FROM (VALUES
    ('native_require_actor','uuid, text, text, text'),
    ('native_append_audit','uuid, text, text, integer, uuid, text, text, text, text, text, jsonb')
  ) x(name,args) LOOP
    SELECT q.* INTO p FROM pg_catalog.pg_proc q JOIN pg_catalog.pg_namespace n ON n.oid=q.pronamespace
      WHERE n.nspname='circles_admin' AND q.proname=r.name
      AND pg_catalog.oidvectortypes(q.proargtypes)=r.args;
    IF NOT FOUND OR p.proowner<>executor OR NOT p.prosecdef
      OR NOT ('search_path=pg_catalog, circles_admin, circles_app'=ANY(COALESCE(p.proconfig,ARRAY[]::text[])))
      OR has_function_privilege('public',p.oid,'EXECUTE')
      OR has_function_privilege(runtime,p.oid,'EXECUTE')
      OR EXISTS (SELECT 1 FROM pg_catalog.aclexplode(COALESCE(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
        WHERE a.grantee<>executor) THEN
      RAISE EXCEPTION 'G09 sealed actor/audit prerequisite drift: %',r.name;
    END IF;
    IF (SELECT count(*) FROM pg_catalog.pg_proc q JOIN pg_catalog.pg_namespace n ON n.oid=q.pronamespace
        WHERE n.nspname='circles_admin' AND q.proname=r.name)<>1 THEN
      RAISE EXCEPTION 'G09 prerequisite overload drift: %',r.name;
    END IF;
  END LOOP;
  -- The existing postgres-owned fixed provider predicate participates in session SELECT
  -- RLS, including when native_require_actor locks o/s/u. No raw provider reads added.
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_policy WHERE
    polrelid='circles_admin.sessions'::regclass AND polname='circles_admin_sessions_provider_allowed'
    AND NOT polpermissive AND polcmd='r' AND executor=ANY(polroles)
    AND pg_get_expr(polqual,polrelid)='circles_admin.supabase_session_allowed((fingerprint)::text)')
    OR NOT has_function_privilege(executor,'circles_admin.supabase_session_allowed(text)','EXECUTE') THEN
    RAISE EXCEPTION 'G09 provider-bound session prerequisite drift';
  END IF;
  FOR r IN SELECT * FROM (VALUES ('users'),('accountSuspensions'),('safetyReports'),
    ('safetyAdminActions'),('streams'),('activeHostLeases'),('liveSignals')) x(name) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class q JOIN pg_catalog.pg_namespace n ON n.oid=q.relnamespace
       WHERE n.nspname='circles_app' AND q.relname=r.name AND q.relkind='r' AND q.relrowsecurity AND q.relforcerowsecurity) THEN
      RAISE EXCEPTION 'G09 requires exact source FORCE RLS dependency: %',r.name;
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_proc q JOIN pg_catalog.pg_namespace n ON n.oid=q.pronamespace
      WHERE n.nspname='circles_admin' AND q.proname IN ('native_user_suspend','native_user_unsuspend','native_user_suspended')) THEN
    RAISE EXCEPTION 'G09 fresh additive installation required; draft/overloads/reapplication refused';
  END IF;
  IF pg_get_serial_sequence('circles_app."safetyAdminActions"','id') IS DISTINCT FROM 'circles_app."safetyAdminActions_id_seq"' THEN
    RAISE EXCEPTION 'G09 source safety audit identity sequence drift';
  END IF;
END;
$preflight$;

-- Delta only; existing users lock-only guard, live grants/policies and immutable
-- audit protections remain. Column grants do not grant target payload reads.
GRANT SELECT ("userId"), INSERT ("userId",reason,"suspendedBy"), DELETE
  ON circles_app."accountSuspensions" TO circles_admin_native_executor;
GRANT SELECT ("targetType","targetId",status),
  UPDATE (status,"reviewedBy","reviewedAt","resolutionNote","updatedAt")
  ON circles_app."safetyReports" TO circles_admin_native_executor;
GRANT INSERT ("adminId",action,"targetType","targetId","reportId",note)
  ON circles_app."safetyAdminActions" TO circles_admin_native_executor;
GRANT USAGE ON SEQUENCE circles_app."safetyAdminActions_id_seq" TO circles_admin_native_executor;
GRANT SELECT (action,target_kind,target_id,request_digest,note)
  ON circles_admin.audit TO circles_admin_native_executor;
CREATE POLICY circles_admin_g09_suspensions_select ON circles_app."accountSuspensions"
  FOR SELECT TO circles_admin_native_executor USING (true);
CREATE POLICY circles_admin_g09_suspensions_insert ON circles_app."accountSuspensions"
  FOR INSERT TO circles_admin_native_executor WITH CHECK (true);
CREATE POLICY circles_admin_g09_suspensions_delete ON circles_app."accountSuspensions"
  FOR DELETE TO circles_admin_native_executor USING (true);
CREATE POLICY circles_admin_g09_reports_select ON circles_app."safetyReports"
  FOR SELECT TO circles_admin_native_executor USING (true);
CREATE POLICY circles_admin_g09_reports_update ON circles_app."safetyReports"
  FOR UPDATE TO circles_admin_native_executor USING (true) WITH CHECK (true);
CREATE POLICY circles_admin_g09_safety_audit_append ON circles_app."safetyAdminActions"
  FOR INSERT TO circles_admin_native_executor WITH CHECK (true);

-- Save/restore only transient installer SET membership. The baseline postgres
-- ADMIN membership is not broadened permanently; runtime never receives it.
DO $ownership_setup$
BEGIN
  PERFORM set_config('circles_admin.g09_principal',current_user,true);
  PERFORM set_config('circles_admin.g09_had_set',pg_has_role(current_user,'circles_admin_native_executor','SET')::text,true);
  PERFORM set_config('circles_admin.g09_had_member',pg_has_role(current_user,'circles_admin_native_executor','MEMBER')::text,true);
  IF NOT pg_has_role(current_user,'circles_admin_native_executor','SET') THEN
    EXECUTE format('GRANT circles_admin_native_executor TO %I WITH SET TRUE, INHERIT FALSE',current_user);
  END IF;
  GRANT CREATE ON SCHEMA circles_admin TO circles_admin_native_executor;
END;
$ownership_setup$;
SELECT set_config('role','circles_admin_native_executor',true);

CREATE FUNCTION circles_admin.native_user_suspend(
  p_operator_id uuid,p_open_id text,p_session_fingerprint text,p_app_id text,
  p_request_id uuid,p_request_digest text,p_note text,p_user_id integer
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,circles_admin,circles_app AS $$
DECLARE
  actor record; target_role text; prior record; ended_ids integer[];
  trim_chars constant text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  note_text text := btrim(p_note,trim_chars);
BEGIN
  SELECT * INTO actor FROM circles_admin.native_require_actor(p_operator_id,p_open_id,p_session_fingerprint,p_app_id);
  IF actor.operator_role NOT IN ('owner','admin') OR actor.source_role<>'admin' THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN current console owner/admin and source platform admin required';
  END IF;
  IF p_request_id IS NULL OR p_request_digest IS NULL OR p_request_digest !~ '^[a-f0-9]{64}$'
    OR p_note IS NULL OR char_length(note_text) NOT BETWEEN 5 AND 500 OR p_user_id IS NULL OR p_user_id<1 THEN
    RAISE EXCEPTION 'NATIVE_BAD_REQUEST valid request, positive target and 5-500 code-point note required';
  END IF;
  IF p_user_id=actor.source_user_id THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN self suspension is prohibited'; END IF;
  -- Non-key lock blocks role promotion/deletion but permits in-flight stream FK
  -- KEY SHARE; full FOR UPDATE here would invert user -> lease against a creator.
  SELECT role::text INTO target_role FROM circles_app.users WHERE id=p_user_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_NOT_FOUND account was not found'; END IF;
  IF target_role='admin' THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN source admin target is protected; demote first'; END IF;
  IF NOT circles_admin.supabase_session_allowed(p_session_fingerprint) THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN current provider-bound session required';
  END IF;
  -- Authority/target checks precede receipt lookup. Matching receipt acknowledges
  -- its original effect; it must not re-suspend after a later reinstatement.
  SELECT action,target_kind,target_id,request_digest,note INTO prior FROM circles_admin.audit
    WHERE actor_operator_id=p_operator_id AND request_id=p_request_id;
  IF FOUND THEN
    IF prior.action IS DISTINCT FROM 'user.suspend' OR prior.target_kind IS DISTINCT FROM 'user'
      OR prior.target_id IS DISTINCT FROM p_user_id::text OR prior.request_digest IS DISTINCT FROM p_request_digest
      OR prior.note IS DISTINCT FROM note_text THEN RAISE EXCEPTION 'NATIVE_CONFLICT request payload collision'; END IF;
    RETURN;
  END IF;
  -- Create the first-use serialization row as well as locking existing rows.
  -- No stream lock is taken before the host lease. Re-read live set AFTER it.
  INSERT INTO circles_app."activeHostLeases" ("hostId") VALUES (p_user_id)
    ON CONFLICT ("hostId") DO UPDATE SET "hostId"=EXCLUDED."hostId";
  PERFORM 1 FROM circles_app."activeHostLeases" WHERE "hostId"=p_user_id ORDER BY "hostId" FOR UPDATE;
  -- Normal source writers bind a lease to its own host. Refuse corrupt foreign
  -- references rather than locking/writing another host after this target lease.
  IF EXISTS (SELECT 1 FROM circles_app."activeHostLeases" lease JOIN circles_app.streams stream
    ON stream.id=lease."streamId" WHERE stream."hostId"=p_user_id AND stream.status='live'
    AND lease."hostId"<>p_user_id) THEN
    RAISE EXCEPTION 'NATIVE_CONFLICT foreign host lease reference requires source repair';
  END IF;
  SELECT COALESCE(array_agg(id),'{}'::integer[]) INTO ended_ids FROM (
    SELECT id FROM circles_app.streams WHERE "hostId"=p_user_id AND status='live'
      ORDER BY "createdAt" DESC,id DESC FOR UPDATE
  ) locked_streams;
  INSERT INTO circles_app."accountSuspensions" ("userId",reason,"suspendedBy")
    VALUES (p_user_id,note_text,actor.source_user_id) ON CONFLICT ("userId") DO NOTHING;
  UPDATE circles_app.streams SET status='ended',"endedAt"=now() WHERE id=ANY(ended_ids) AND status='live';
  DELETE FROM circles_app."liveSignals" WHERE "streamId"=ANY(ended_ids);
  UPDATE circles_app."activeHostLeases" SET "streamId"=NULL,"lastHeartbeatAt"=NULL
    WHERE "hostId"=p_user_id AND "streamId"=ANY(ended_ids);
  UPDATE circles_app."safetyReports" SET status='actioned',"reviewedBy"=actor.source_user_id,
    "reviewedAt"=now(),"resolutionNote"=note_text,"updatedAt"=now()
    WHERE "targetType"='user' AND "targetId"=p_user_id AND status='open';
  INSERT INTO circles_app."safetyAdminActions" ("adminId",action,"targetType","targetId","reportId",note)
    VALUES (actor.source_user_id,'suspend','user',p_user_id,NULL,note_text);
  PERFORM circles_admin.native_append_audit(p_operator_id,actor.operator_name,actor.operator_role,actor.source_user_id,
    p_request_id,p_request_digest,'user.suspend','user',p_user_id::text,note_text,
    jsonb_build_object('userId',p_user_id,'endedStreamCount',cardinality(ended_ids),'externalTermination','post-commit-eventual'));
END;
$$;

CREATE FUNCTION circles_admin.native_user_unsuspend(
  p_operator_id uuid,p_open_id text,p_session_fingerprint text,p_app_id text,
  p_request_id uuid,p_request_digest text,p_note text,p_user_id integer
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,circles_admin,circles_app AS $$
DECLARE
  actor record; prior record;
  trim_chars constant text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  note_text text := btrim(p_note,trim_chars);
BEGIN
  SELECT * INTO actor FROM circles_admin.native_require_actor(p_operator_id,p_open_id,p_session_fingerprint,p_app_id);
  IF actor.operator_role NOT IN ('owner','admin') OR actor.source_role<>'admin' THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN current console owner/admin and source platform admin required';
  END IF;
  IF p_request_id IS NULL OR p_request_digest IS NULL OR p_request_digest !~ '^[a-f0-9]{64}$'
    OR p_note IS NULL OR char_length(note_text) NOT BETWEEN 5 AND 500 OR p_user_id IS NULL OR p_user_id<1 THEN
    RAISE EXCEPTION 'NATIVE_BAD_REQUEST valid request, positive target and 5-500 code-point note required';
  END IF;
  PERFORM 1 FROM circles_app.users WHERE id=p_user_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_NOT_FOUND account was not found'; END IF;
  IF NOT circles_admin.supabase_session_allowed(p_session_fingerprint) THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN current provider-bound session required';
  END IF;
  -- Reinstatement intentionally permits source-admin/self targets, matching the
  -- consumer contract; protected-admin/self denial applies to suspension only.
  SELECT action,target_kind,target_id,request_digest,note INTO prior FROM circles_admin.audit
    WHERE actor_operator_id=p_operator_id AND request_id=p_request_id;
  IF FOUND THEN
    IF prior.action IS DISTINCT FROM 'user.unsuspend' OR prior.target_kind IS DISTINCT FROM 'user'
      OR prior.target_id IS DISTINCT FROM p_user_id::text OR prior.request_digest IS DISTINCT FROM p_request_digest
      OR prior.note IS DISTINCT FROM note_text THEN RAISE EXCEPTION 'NATIVE_CONFLICT request payload collision'; END IF;
    RETURN;
  END IF;
  DELETE FROM circles_app."accountSuspensions" WHERE "userId"=p_user_id;
  INSERT INTO circles_app."safetyAdminActions" ("adminId",action,"targetType","targetId","reportId",note)
    VALUES (actor.source_user_id,'unsuspend','user',p_user_id,NULL,note_text);
  PERFORM circles_admin.native_append_audit(p_operator_id,actor.operator_name,actor.operator_role,actor.source_user_id,
    p_request_id,p_request_digest,'user.unsuspend','user',p_user_id::text,note_text,jsonb_build_object('userId',p_user_id));
END;
$$;

-- Optional directory predicate: fixed boolean only, not authorization, no reason,
-- actor, timestamps or suspension rows. Parent must keep authorized directory scope.
CREATE FUNCTION circles_admin.native_user_suspended(p_user_id integer)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,circles_admin,circles_app AS $$
  SELECT EXISTS (SELECT 1 FROM circles_app."accountSuspensions" WHERE "userId"=p_user_id)
$$;
REVOKE ALL ON FUNCTION circles_admin.native_user_suspend(uuid,text,text,text,uuid,text,text,integer),
  circles_admin.native_user_unsuspend(uuid,text,text,text,uuid,text,text,integer),circles_admin.native_user_suspended(integer)
  FROM PUBLIC,anon,authenticated,service_role,circles_app_runtime,circles_admin_runtime;
GRANT EXECUTE ON FUNCTION circles_admin.native_user_suspend(uuid,text,text,text,uuid,text,text,integer),
  circles_admin.native_user_unsuspend(uuid,text,text,text,uuid,text,text,integer),circles_admin.native_user_suspended(integer)
  TO circles_admin_runtime;
SELECT set_config('role',current_setting('circles_admin.g09_principal'),true);
DO $ownership_cleanup$
BEGIN
  REVOKE CREATE ON SCHEMA circles_admin FROM circles_admin_native_executor;
  IF current_setting('circles_admin.g09_had_set')='false' THEN
    IF current_setting('circles_admin.g09_had_member')='true' THEN
      EXECUTE format('REVOKE circles_admin_native_executor FROM %I GRANTED BY %I',current_user,current_user);
    ELSE
      EXECUTE format('REVOKE circles_admin_native_executor FROM %I',current_user);
    END IF;
  END IF;
END;
$ownership_cleanup$;
DO $postflight$
DECLARE p record; executor oid := 'circles_admin_native_executor'::regrole; runtime oid := 'circles_admin_runtime'::regrole;
BEGIN
  IF has_schema_privilege(executor,'circles_admin','CREATE') OR pg_has_role(runtime,executor,'MEMBER')
    OR pg_has_role(runtime,executor,'SET') OR pg_has_role(current_user,executor,'SET') THEN
    RAISE EXCEPTION 'G09 transient ownership cleanup failed';
  END IF;
  FOR p IN SELECT q.* FROM pg_catalog.pg_proc q JOIN pg_catalog.pg_namespace n ON n.oid=q.pronamespace
    WHERE n.nspname='circles_admin' AND q.proname IN ('native_user_suspend','native_user_unsuspend','native_user_suspended') LOOP
    IF p.proowner<>executor OR NOT p.prosecdef OR has_function_privilege('public',p.oid,'EXECUTE')
      OR NOT has_function_privilege(runtime,p.oid,'EXECUTE')
      OR NOT ('search_path=pg_catalog, circles_admin, circles_app'=ANY(p.proconfig))
      OR EXISTS (SELECT 1 FROM pg_catalog.aclexplode(p.proacl) a WHERE a.grantee NOT IN (executor,runtime)) THEN
      RAISE EXCEPTION 'G09 function seal failed: %',p.proname;
    END IF;
  END LOOP;
END;
$postflight$;
COMMIT;
