-- PREPARED ONLY: G10 source-b22 standalone post takedown. No activation by name.
-- Requires exact reviewed source cohort, app-bound native actor/audit, G09,
-- independent signed exactly-TOTP freshness at HTTP admission, and parent
-- capability/schema/health/recovery integration. Never install draft0011.
-- This is not circle case resolution; no case/action/appeal metadata is written.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
DO $preflight$
DECLARE r record; p pg_catalog.pg_proc%ROWTYPE; executor oid; runtime oid;
BEGIN
  IF session_user<>'postgres' OR current_user<>'postgres'
    OR current_setting('circles.dbpolicy_approval',true) IS DISTINCT FROM 'DBPOLICY_OWNER_APPROVED_V1'
    OR current_setting('server_version_num')::integer NOT BETWEEN 170000 AND 179999 THEN
    RAISE EXCEPTION 'G10 requires explicit saved postgres owner approval and PostgreSQL 17.x';
  END IF;
  SELECT oid INTO executor FROM pg_catalog.pg_roles WHERE rolname='circles_admin_native_executor';
  SELECT oid INTO runtime FROM pg_catalog.pg_roles WHERE rolname='circles_admin_runtime';
  IF executor IS NULL OR runtime IS NULL OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE oid=executor
    AND (rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolbypassrls))
    OR pg_has_role(runtime,executor,'MEMBER') OR pg_has_role(runtime,executor,'SET')
    OR has_schema_privilege(executor,'circles_admin','CREATE') THEN
    RAISE EXCEPTION 'G10 sealed executor posture/membership/schema privilege drift';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members WHERE member=executor)
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members WHERE roleid=executor AND
      (member<>(SELECT oid FROM pg_catalog.pg_roles WHERE rolname='postgres') OR NOT admin_option OR inherit_option OR set_option)) THEN
    RAISE EXCEPTION 'G10 unreviewed sealed executor role edge';
  END IF;
  IF (SELECT nspowner FROM pg_catalog.pg_namespace WHERE nspname='circles_admin') IS DISTINCT FROM
    (SELECT oid FROM pg_catalog.pg_roles WHERE rolname='postgres') THEN
    RAISE EXCEPTION 'G10 schema ownership drift';
  END IF;
  FOR r IN SELECT * FROM (VALUES
    ('native_require_actor','uuid, text, text, text',false),
    ('native_append_audit','uuid, text, text, integer, uuid, text, text, text, text, text, jsonb',false),
    ('native_user_suspend','uuid, text, text, text, uuid, text, text, integer',true)
  ) x(name,args,runtime_execute) LOOP
    SELECT q.* INTO p FROM pg_catalog.pg_proc q JOIN pg_catalog.pg_namespace n ON n.oid=q.pronamespace
      WHERE n.nspname='circles_admin' AND q.proname=r.name AND pg_catalog.oidvectortypes(q.proargtypes)=r.args;
    IF NOT FOUND OR p.proowner<>executor OR NOT p.prosecdef
      OR NOT ('search_path=pg_catalog, circles_admin, circles_app'=ANY(COALESCE(p.proconfig,ARRAY[]::text[])))
      OR has_function_privilege('public',p.oid,'EXECUTE')
      OR has_function_privilege(runtime,p.oid,'EXECUTE') IS DISTINCT FROM r.runtime_execute
      OR EXISTS (SELECT 1 FROM pg_catalog.aclexplode(COALESCE(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
        WHERE a.grantee<>executor AND (NOT r.runtime_execute OR a.grantee<>runtime)) THEN
      RAISE EXCEPTION 'G10 sealed actor/audit/G09 prerequisite drift: %',r.name;
    END IF;
    IF (SELECT count(*) FROM pg_catalog.pg_proc q JOIN pg_catalog.pg_namespace n ON n.oid=q.pronamespace
      WHERE n.nspname='circles_admin' AND q.proname=r.name)<>1 THEN
      RAISE EXCEPTION 'G10 prerequisite overload drift: %',r.name;
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_policy WHERE polrelid='circles_admin.sessions'::regclass
    AND polname='circles_admin_sessions_provider_allowed' AND NOT polpermissive AND polcmd='r' AND executor=ANY(polroles)
    AND pg_get_expr(polqual,polrelid)='circles_admin.supabase_session_allowed((fingerprint)::text)')
    OR NOT has_function_privilege(executor,'circles_admin.supabase_session_allowed(text)','EXECUTE') THEN
    RAISE EXCEPTION 'G10 provider-bound session prerequisite drift';
  END IF;
  -- Reuse the immutable invoker guard for lock-only UPDATE privileges. Never
  -- grant metadata mutation just to obtain SELECT FOR UPDATE permission.
  SELECT q.* INTO p FROM pg_catalog.pg_proc q WHERE q.oid=to_regprocedure('circles_admin.reject_native_control_lock_mutation()');
  IF NOT FOUND OR p.proowner<>(SELECT oid FROM pg_catalog.pg_roles WHERE rolname='postgres') OR p.prosecdef
    OR p.prorettype<>'pg_catalog.trigger'::regtype OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog']
    OR strpos(p.prosrc,'current_user = ''circles_admin_native_executor''')=0 THEN
    RAISE EXCEPTION 'G10 lock-only guard prerequisite drift';
  END IF;
  FOR r IN SELECT * FROM (VALUES ('users'),('posts'),('moderationCases'),('moderationAppeals'),
    ('contentTakedowns'),('safetyReports'),('safetyAdminActions')) x(name) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='circles_app' AND c.relname=r.name AND c.relkind='r' AND c.relrowsecurity AND c.relforcerowsecurity) THEN
      RAISE EXCEPTION 'G10 requires exact source FORCE RLS dependency: %',r.name;
    END IF;
  END LOOP;
  IF (SELECT count(*) FROM pg_catalog.pg_attribute WHERE attrelid='circles_app."contentTakedowns"'::regclass
    AND NOT attisdropped AND ((attname='purgeAfter' AND atttypid='timestamptz'::regtype AND attnotnull)
      OR (attname='purgedAt' AND atttypid='timestamptz'::regtype AND NOT attnotnull)))<>2 THEN
    RAISE EXCEPTION 'G10 requires complete source hold columns';
  END IF;
  IF pg_get_serial_sequence('circles_app."contentTakedowns"','id') IS DISTINCT FROM 'circles_app."contentTakedowns_id_seq"' THEN
    RAISE EXCEPTION 'G10 source takedown identity sequence drift';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_proc q JOIN pg_catalog.pg_namespace n ON n.oid=q.pronamespace
    WHERE n.nspname='circles_admin' AND q.proname IN ('native_post_takedown','native_post_taken_down')) THEN
    RAISE EXCEPTION 'G10 fresh additive installation required; draft/overloads/reapplication refused';
  END IF;
END;
$preflight$;

-- Exact deltas. Historical hold001 may already supply SELECT/INSERT/DELETE
-- on takedowns and SELECT on appeals; it must precede this additive delta,
-- never be reapplied afterwards (its unchanged no-UPDATE postflight refuses).
GRANT SELECT ("targetType","targetId",source,"purgedAt"),
  INSERT ("targetType","targetId",reason,source,"takenDownBy"),
  UPDATE (reason,source,"takenDownBy") ON circles_app."contentTakedowns" TO circles_admin_native_executor;
GRANT USAGE ON SEQUENCE circles_app."contentTakedowns_id_seq" TO circles_admin_native_executor;
GRANT UPDATE ("updatedAt") ON circles_app.posts TO circles_admin_native_executor;
GRANT SELECT (id,"caseId"), UPDATE (id) ON circles_app."moderationAppeals" TO circles_admin_native_executor;
CREATE POLICY circles_admin_g10_takedowns_select ON circles_app."contentTakedowns"
  FOR SELECT TO circles_admin_native_executor USING (true);
CREATE POLICY circles_admin_g10_takedowns_insert ON circles_app."contentTakedowns"
  FOR INSERT TO circles_admin_native_executor WITH CHECK (true);
CREATE POLICY circles_admin_g10_takedowns_update ON circles_app."contentTakedowns"
  FOR UPDATE TO circles_admin_native_executor USING (true) WITH CHECK (true);
CREATE POLICY circles_admin_g10_posts_lock ON circles_app.posts
  AS RESTRICTIVE FOR UPDATE TO circles_admin_native_executor USING (true) WITH CHECK (false);
CREATE POLICY circles_admin_g10_appeals_select ON circles_app."moderationAppeals"
  FOR SELECT TO circles_admin_native_executor USING (true);
CREATE POLICY circles_admin_g10_appeals_lock_allow ON circles_app."moderationAppeals"
  FOR UPDATE TO circles_admin_native_executor USING (true) WITH CHECK (true);
CREATE POLICY circles_admin_g10_appeals_lock_only ON circles_app."moderationAppeals"
  AS RESTRICTIVE FOR UPDATE TO circles_admin_native_executor USING (true) WITH CHECK (false);
CREATE TRIGGER circles_admin_g10_posts_lock_only BEFORE UPDATE ON circles_app.posts
  FOR EACH ROW EXECUTE FUNCTION circles_admin.reject_native_control_lock_mutation();
CREATE TRIGGER circles_admin_g10_appeals_lock_only BEFORE UPDATE ON circles_app."moderationAppeals"
  FOR EACH ROW EXECUTE FUNCTION circles_admin.reject_native_control_lock_mutation();

DO $ownership_setup$
BEGIN
  PERFORM set_config('circles_admin.g10_principal',current_user,true);
  PERFORM set_config('circles_admin.g10_had_set',pg_has_role(current_user,'circles_admin_native_executor','SET')::text,true);
  PERFORM set_config('circles_admin.g10_had_member',pg_has_role(current_user,'circles_admin_native_executor','MEMBER')::text,true);
  IF NOT pg_has_role(current_user,'circles_admin_native_executor','SET') THEN
    EXECUTE format('GRANT circles_admin_native_executor TO %I WITH SET TRUE, INHERIT FALSE',current_user);
  END IF;
  GRANT CREATE ON SCHEMA circles_admin TO circles_admin_native_executor;
END;
$ownership_setup$;
SELECT set_config('role','circles_admin_native_executor',true);
CREATE FUNCTION circles_admin.native_post_takedown(
  p_operator_id uuid,p_open_id text,p_session_fingerprint text,p_app_id text,
  p_request_id uuid,p_request_digest text,p_note text,p_post_id integer
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,circles_admin,circles_app AS $$
DECLARE
  actor record; prior record; held record;
  trim_chars constant text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  note_text text := btrim(p_note,trim_chars);
BEGIN
  SELECT * INTO actor FROM circles_admin.native_require_actor(p_operator_id,p_open_id,p_session_fingerprint,p_app_id);
  IF actor.operator_role NOT IN ('owner','admin') OR actor.source_role<>'admin' THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN current console owner/admin and source platform admin required';
  END IF;
  IF p_request_id IS NULL OR p_request_digest IS NULL OR p_request_digest !~ '^[a-f0-9]{64}$'
    OR p_note IS NULL OR char_length(note_text) NOT BETWEEN 5 AND 500 OR p_post_id IS NULL OR p_post_id<1 THEN
    RAISE EXCEPTION 'NATIVE_BAD_REQUEST valid request, positive target and 5-500 code-point note required';
  END IF;
  IF NOT circles_admin.supabase_session_allowed(p_session_fingerprint) THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN current provider-bound session required';
  END IF;
  -- Fresh authority, then exact receipt acknowledgement, without re-running the
  -- mutation. An old successful receipt remains acknowledgement after later
  -- restore/removal/purge; it never re-removes or rewrites independent state.
  SELECT action,target_kind,target_id,request_digest,note INTO prior FROM circles_admin.audit
    WHERE actor_operator_id=p_operator_id AND request_id=p_request_id;
  IF FOUND THEN
    IF prior.action IS DISTINCT FROM 'post.takedown' OR prior.target_kind IS DISTINCT FROM 'post'
      OR prior.target_id IS DISTINCT FROM p_post_id::text OR prior.request_digest IS DISTINCT FROM p_request_digest
      OR prior.note IS DISTINCT FROM note_text THEN RAISE EXCEPTION 'NATIVE_CONFLICT request payload collision'; END IF;
    RETURN;
  END IF;
  -- Existing source lifecycle order: all matching cases, then their appeals,
  -- then the unique hold, then the post. No hold -> case lookup/lock path.
  PERFORM 1 FROM circles_app."moderationCases" WHERE "postId"=p_post_id OR "sourcePostId"=p_post_id ORDER BY id FOR UPDATE;
  PERFORM 1 FROM circles_app."moderationAppeals" a JOIN circles_app."moderationCases" c ON c.id=a."caseId"
    WHERE c."postId"=p_post_id OR c."sourcePostId"=p_post_id ORDER BY a.id FOR UPDATE OF a;
  -- INSERT arbitrates a missing hold BEFORE a post lock. A missing target is
  -- later refused and rolls this provisional row back. No blank-clock reset.
  INSERT INTO circles_app."contentTakedowns" ("targetType","targetId",reason,source,"takenDownBy")
    VALUES ('post',p_post_id,note_text,'admin',actor.source_user_id)
    ON CONFLICT ("targetType","targetId") DO NOTHING;
  SELECT source,"purgedAt" INTO held FROM circles_app."contentTakedowns"
    WHERE "targetType"='post' AND "targetId"=p_post_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_CONFLICT hold changed during removal'; END IF;
  IF held."purgedAt" IS NOT NULL THEN RAISE EXCEPTION 'NATIVE_CONFLICT permanently purged post cannot be taken down'; END IF;
  IF held.source='author_deleted' THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN author-deleted post cannot be taken down'; END IF;
  PERFORM 1 FROM circles_app.posts WHERE id=p_post_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_NOT_FOUND post was not found'; END IF;
  IF NOT circles_admin.supabase_session_allowed(p_session_fingerprint) THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN current provider-bound session required';
  END IF;
  -- Only takeover metadata changes: earliest createdAt/purgeAfter are immutable
  -- to this executor's UPDATE privileges. Circle appeal history stays intact.
  UPDATE circles_app."contentTakedowns" SET reason=note_text,source='admin',"takenDownBy"=actor.source_user_id
    WHERE "targetType"='post' AND "targetId"=p_post_id;
  UPDATE circles_app."safetyReports" SET status='actioned',"reviewedBy"=actor.source_user_id,
    "reviewedAt"=now(),"resolutionNote"=note_text,"updatedAt"=now()
    WHERE "targetType"='post' AND "targetId"=p_post_id AND status='open';
  INSERT INTO circles_app."safetyAdminActions" ("adminId",action,"targetType","targetId","reportId",note)
    VALUES (actor.source_user_id,'takedown','post',p_post_id,NULL,note_text);
  PERFORM circles_admin.native_append_audit(p_operator_id,actor.operator_name,actor.operator_role,actor.source_user_id,
    p_request_id,p_request_digest,'post.takedown','post',p_post_id::text,note_text,
    jsonb_build_object('postId',p_post_id,'removal','retained_hold','mediaAuthorization','reference-aware-unmodified'));
END;
$$;
-- Fixed directory boolean only; not actor authorization or a media embargo.
-- Parent must constrain invocation to its already-authorized post directory.
CREATE FUNCTION circles_admin.native_post_taken_down(p_post_id integer)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,circles_admin,circles_app AS $$
  SELECT EXISTS (SELECT 1 FROM circles_app."contentTakedowns" WHERE "targetType"='post' AND "targetId"=p_post_id)
$$;
REVOKE ALL ON FUNCTION circles_admin.native_post_takedown(uuid,text,text,text,uuid,text,text,integer),
  circles_admin.native_post_taken_down(integer) FROM PUBLIC,anon,authenticated,service_role,circles_app_runtime,circles_admin_runtime;
GRANT EXECUTE ON FUNCTION circles_admin.native_post_takedown(uuid,text,text,text,uuid,text,text,integer),
  circles_admin.native_post_taken_down(integer) TO circles_admin_runtime;
SELECT set_config('role',current_setting('circles_admin.g10_principal'),true);
DO $ownership_cleanup$
BEGIN
  REVOKE CREATE ON SCHEMA circles_admin FROM circles_admin_native_executor;
  IF current_setting('circles_admin.g10_had_set')='false' THEN
    IF current_setting('circles_admin.g10_had_member')='true' THEN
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
    RAISE EXCEPTION 'G10 transient ownership cleanup failed';
  END IF;
  FOR p IN SELECT q.* FROM pg_catalog.pg_proc q JOIN pg_catalog.pg_namespace n ON n.oid=q.pronamespace
    WHERE n.nspname='circles_admin' AND q.proname IN ('native_post_takedown','native_post_taken_down') LOOP
    IF p.proowner<>executor OR NOT p.prosecdef OR has_function_privilege('public',p.oid,'EXECUTE')
      OR NOT has_function_privilege(runtime,p.oid,'EXECUTE')
      OR NOT ('search_path=pg_catalog, circles_admin, circles_app'=ANY(p.proconfig))
      OR EXISTS (SELECT 1 FROM pg_catalog.aclexplode(p.proacl) a WHERE a.grantee NOT IN (executor,runtime)) THEN
      RAISE EXCEPTION 'G10 function seal failed: %',p.proname;
    END IF;
  END LOOP;
END;
$postflight$;
COMMIT;
