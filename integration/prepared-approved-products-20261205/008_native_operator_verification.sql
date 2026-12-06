-- PREPARED ONLY: G13 operator-approved public badge; NOT KYC/email/age/auth verification.
-- Requires reviewed approved-products source cohort (app0062), immutable Admin
-- installer, app-bound004, source-identity0012 and independent fresh HTTP step-up.
-- No migration registration, source roles/auth/age changes, or self-approval.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
DO $preflight$
DECLARE r record; p pg_catalog.pg_proc%ROWTYPE; executor oid; runtime oid;
BEGIN
  IF session_user <> 'postgres' OR current_user <> 'postgres'
    OR current_setting('circles.dbpolicy_approval',true) IS DISTINCT FROM 'DBPOLICY_OWNER_APPROVED_V1'
    OR current_setting('server_version_num')::integer NOT BETWEEN 170000 AND 179999 THEN
    RAISE EXCEPTION 'G13 requires explicitly approved saved postgres owner and PostgreSQL 17.x';
  END IF;
  SELECT oid INTO executor FROM pg_catalog.pg_roles WHERE rolname='circles_admin_native_executor';
  SELECT oid INTO runtime FROM pg_catalog.pg_roles WHERE rolname='circles_admin_runtime';
  IF executor IS NULL OR runtime IS NULL OR EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles WHERE oid=executor
    AND (rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolbypassrls OR rolreplication)
  ) OR pg_has_role(runtime,executor,'MEMBER') OR pg_has_role(runtime,executor,'SET')
    OR has_schema_privilege(executor,'circles_admin','CREATE') THEN
    RAISE EXCEPTION 'G13 sealed executor posture/membership/schema privilege drift';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members WHERE member=executor)
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members WHERE roleid=executor
      AND (member<>(SELECT oid FROM pg_catalog.pg_roles WHERE rolname='postgres')
        OR (NOT admin_option AND grantor<>(SELECT oid FROM pg_catalog.pg_roles WHERE rolname='postgres'))
        OR inherit_option OR set_option))
    OR (SELECT count(*) FROM pg_catalog.pg_auth_members WHERE roleid=executor AND admin_option)<>1
    OR (SELECT count(*) FROM pg_catalog.pg_auth_members WHERE roleid=executor AND NOT admin_option)>1 THEN
    RAISE EXCEPTION 'G13 unreviewed sealed executor role edge';
  END IF;
  -- Immutable G08 retains one inert postgres->executor edge alongside the
  -- original creator ADMIN edge. Accept it only with the exact reviewed G08
  -- routines (and the explicitly reviewed G11 restore successor), not by name.
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members WHERE roleid=executor AND NOT admin_option) THEN
    FOR r IN SELECT * FROM (VALUES
      ('native_moderation_resolve','uuid, text, text, text, uuid, text, text, integer, integer, text',
        -- Immutable app-binding004 no-hold body and optional oldhold001 body,
        -- both already pinned in parity-capability-contracts.generated.json.
        ARRAY['ad5232bfcebd1c818040a58cd5650e93dc1813ac46f4d6d11ab6639d6ccc7897','11c80ff061367cee80cc7a16f747932687a3bcf2b12362d15136161f45222d04']::text[]),
      ('native_post_restore','uuid, text, text, text, uuid, text, text, integer',
        ARRAY['491b9fbf2da8b632a72d274a260751b78fb96d40f311bac41e66c762d88dfdf5','7186913a9081971265e7b87420d7a4070b89c89c82426100e830fb22301fa566']::text[]),
      ('native_post_removal_hold','integer',
        ARRAY['03be3661528f3152bfecda2e240552980290f5c2d7c15ebfc5718e7a6507b90e']::text[])
    ) x(name,args,body_hashes) LOOP
      SELECT q.* INTO p FROM pg_catalog.pg_proc q JOIN pg_catalog.pg_namespace n ON n.oid=q.pronamespace
        WHERE n.nspname='circles_admin' AND q.proname=r.name
        AND pg_catalog.oidvectortypes(q.proargtypes)=r.args;
      IF NOT FOUND OR p.proowner<>executor OR NOT p.prosecdef
        OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, circles_admin, circles_app']::text[]
        OR NOT (pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p.prosrc,'UTF8')),'hex')=ANY(r.body_hashes))
        OR NOT has_function_privilege(runtime,p.oid,'EXECUTE')
        OR EXISTS (SELECT 1 FROM pg_catalog.aclexplode(COALESCE(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
          WHERE a.grantee NOT IN (executor,runtime) OR a.is_grantable)
        OR (SELECT count(*) FROM pg_catalog.pg_proc q JOIN pg_catalog.pg_namespace n ON n.oid=q.pronamespace
          WHERE n.nspname='circles_admin' AND q.proname=r.name)<>1 THEN
        RAISE EXCEPTION 'G13 inert creator edge requires exact reviewed G08/G11 function cohort: %',r.name;
      END IF;
    END LOOP;
  END IF;
  IF (SELECT nspowner FROM pg_catalog.pg_namespace WHERE nspname='circles_admin') IS DISTINCT FROM
     (SELECT oid FROM pg_catalog.pg_roles WHERE rolname='postgres') THEN
    RAISE EXCEPTION 'G13 schema ownership drift';
  END IF;
  FOR r IN SELECT * FROM (VALUES
    ('native_require_actor','uuid, text, text, text','a1ec58212e469cd3d3823f87253f843554b8766e1ab59a02cc3c869fa4b658f1'),
    ('native_append_audit','uuid, text, text, integer, uuid, text, text, text, text, text, jsonb','2a38e2283fbdd0a5b991cb8e624516fad81a3ae0111f97177a0156500c71d622')
  ) x(name,args,body_sha256) LOOP
    SELECT q.* INTO p FROM pg_catalog.pg_proc q JOIN pg_catalog.pg_namespace n ON n.oid=q.pronamespace
      WHERE n.nspname='circles_admin' AND q.proname=r.name
      AND pg_catalog.oidvectortypes(q.proargtypes)=r.args;
    IF NOT FOUND OR p.proowner<>executor OR NOT p.prosecdef
      OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, circles_admin, circles_app']::text[]
      OR pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p.prosrc,'UTF8')),'hex')<>r.body_sha256
      OR has_function_privilege('public',p.oid,'EXECUTE') OR has_function_privilege(runtime,p.oid,'EXECUTE')
      OR EXISTS (SELECT 1 FROM pg_catalog.aclexplode(COALESCE(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
        WHERE a.grantee<>executor OR a.is_grantable) THEN
      RAISE EXCEPTION 'G13 sealed actor/audit prerequisite drift: %',r.name;
    END IF;
    IF (SELECT count(*) FROM pg_catalog.pg_proc q JOIN pg_catalog.pg_namespace n ON n.oid=q.pronamespace
        WHERE n.nspname='circles_admin' AND q.proname=r.name)<>1 THEN
      RAISE EXCEPTION 'G13 prerequisite overload drift: %',r.name;
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_policy WHERE
    polrelid='circles_admin.sessions'::regclass AND polname='circles_admin_sessions_provider_allowed'
    AND NOT polpermissive AND polcmd='r' AND executor=ANY(polroles)
    AND pg_get_expr(polqual,polrelid)='circles_admin.supabase_session_allowed((fingerprint)::text)')
    OR NOT has_function_privilege(executor,'circles_admin.supabase_session_allowed(text)','EXECUTE') THEN
    RAISE EXCEPTION 'G13 provider-bound session prerequisite drift';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class WHERE oid='circles_app.users'::regclass
      AND relkind='r' AND relrowsecurity AND relforcerowsecurity
      AND relowner=(SELECT oid FROM pg_catalog.pg_roles WHERE rolname='postgres'))
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a
      JOIN pg_catalog.pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
      WHERE a.attrelid='circles_app.users'::regclass AND a.attname='operatorVerified'
      AND a.atttypid='boolean'::regtype AND a.attnotnull AND NOT a.attisdropped
      AND a.attidentity='' AND a.attgenerated=''
      AND pg_get_expr(d.adbin,d.adrelid)='false') THEN
    RAISE EXCEPTION 'G13 requires exact approved source badge boolean/default/FORCE RLS';
  END IF;
  IF has_column_privilege('circles_app_runtime','circles_app.users','operatorVerified','INSERT')
    OR has_column_privilege('circles_app_runtime','circles_app.users','operatorVerified','UPDATE')
    OR has_table_privilege(runtime,'circles_app.users','INSERT,UPDATE,DELETE,TRUNCATE')
    OR has_column_privilege(runtime,'circles_app.users','operatorVerified','UPDATE') THEN
    RAISE EXCEPTION 'G13 source badge runtime DML boundary drift';
  END IF;
  -- The immutable executor has UPDATE(updatedAt) only to allow SELECT FOR UPDATE.
  -- Replace that lock-only privilege with UPDATE(operatorVerified); row locking
  -- needs any UPDATE privilege, so unchanged native_require_actor still works.
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_policy WHERE
      polrelid='circles_app.users'::regclass AND polname='circles_admin_native_users_lock_only'
      AND NOT polpermissive AND polcmd='w' AND polroles=ARRAY[executor]::oid[]
      AND pg_get_expr(polqual,polrelid)='true' AND pg_get_expr(polwithcheck,polrelid)='false')
    OR NOT has_column_privilege(executor,'circles_app.users','updatedAt','UPDATE')
    OR has_table_privilege(executor,'circles_app.users','INSERT,UPDATE,DELETE,TRUNCATE')
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid='circles_app.users'::regclass
      AND a.attnum>0 AND NOT a.attisdropped AND a.attname<>'updatedAt'
      AND has_column_privilege(executor,a.attrelid,a.attnum,'UPDATE')) THEN
    RAISE EXCEPTION 'G13 exact existing users lock-only privilege/policy drift';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_proc q JOIN pg_catalog.pg_namespace n ON n.oid=q.pronamespace
      WHERE n.nspname='circles_admin' AND q.proname='native_user_set_verification') THEN
    RAISE EXCEPTION 'G13 fresh additive installation required; overload/reapplication refused';
  END IF;
END;
$preflight$;

REVOKE UPDATE ("updatedAt") ON circles_app.users FROM circles_admin_native_executor;
GRANT UPDATE ("operatorVerified") ON circles_app.users TO circles_admin_native_executor;
GRANT SELECT ("operatorVerified") ON circles_app.users TO circles_admin_runtime;
GRANT SELECT (action,target_kind,target_id,request_digest,note,request_metadata)
  ON circles_admin.audit TO circles_admin_native_executor;
-- This restrictive replacement admits only the column granted above; neither
-- the executor nor any old helper can update users roles/identity/timestamps.
DROP POLICY circles_admin_native_users_lock_only ON circles_app.users;
CREATE POLICY circles_admin_native_users_badge_only ON circles_app.users AS RESTRICTIVE
  FOR UPDATE TO circles_admin_native_executor USING (true) WITH CHECK (true);

DO $ownership_setup$
BEGIN
  PERFORM set_config('circles_admin.g13_principal',current_user,true);
  PERFORM set_config('circles_admin.g13_had_set',pg_has_role(current_user,'circles_admin_native_executor','SET')::text,true);
  PERFORM set_config('circles_admin.g13_had_member',pg_has_role(current_user,'circles_admin_native_executor','MEMBER')::text,true);
  PERFORM set_config('circles_admin.g13_had_inert_edge',EXISTS(
    SELECT 1 FROM pg_catalog.pg_auth_members WHERE roleid='circles_admin_native_executor'::regrole
      AND member=current_user::regrole AND grantor=current_user::regrole
      AND NOT admin_option AND NOT inherit_option AND NOT set_option)::text,true);
  IF NOT pg_has_role(current_user,'circles_admin_native_executor','SET') THEN
    EXECUTE format('GRANT circles_admin_native_executor TO %I WITH SET TRUE, INHERIT FALSE',current_user);
  END IF;
  GRANT CREATE ON SCHEMA circles_admin TO circles_admin_native_executor;
END;
$ownership_setup$;
SELECT set_config('role','circles_admin_native_executor',true);

CREATE FUNCTION circles_admin.native_user_set_verification(
  p_operator_id uuid,p_open_id text,p_session_fingerprint text,p_app_id text,
  p_request_id uuid,p_request_digest text,p_note text,p_user_id integer,p_value boolean
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,circles_admin,circles_app AS $$
DECLARE
  actor record; prior record; old_value boolean;
  trim_chars constant text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  note_text text := btrim(p_note,trim_chars);
BEGIN
  SELECT * INTO actor FROM circles_admin.native_require_actor(p_operator_id,p_open_id,p_session_fingerprint,p_app_id);
  IF actor.operator_role NOT IN ('owner','admin') OR actor.source_role<>'admin' THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN current console owner/admin and source platform admin required';
  END IF;
  IF p_request_id IS NULL OR p_request_digest IS NULL OR p_request_digest !~ '^[a-f0-9]{64}$'
    OR p_note IS NULL OR char_length(note_text) NOT BETWEEN 5 AND 500
    OR p_user_id IS NULL OR p_user_id<1 OR p_value IS NULL THEN
    RAISE EXCEPTION 'NATIVE_BAD_REQUEST valid request, positive target, desired boolean and 5-500 code-point note required';
  END IF;
  IF p_user_id=actor.source_user_id THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN self badge changes are prohibited';
  END IF;
  -- Same user-parent serialization as existing native authority. Non-key target
  -- lock permits unrelated FK KEY SHARE while preventing deletion/badge races.
  SELECT "operatorVerified" INTO old_value FROM circles_app.users WHERE id=p_user_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_NOT_FOUND account was not found'; END IF;
  IF NOT circles_admin.supabase_session_allowed(p_session_fingerprint) THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN current provider-bound session required';
  END IF;
  -- Never bypass fresh actor/target checks with a cached receipt. An old receipt
  -- acknowledges its original effect; it must not overwrite a later removal.
  SELECT action,target_kind,target_id,request_digest,note,request_metadata INTO prior
    FROM circles_admin.audit WHERE actor_operator_id=p_operator_id AND request_id=p_request_id;
  IF FOUND THEN
    IF prior.action IS DISTINCT FROM 'user.verification' OR prior.target_kind IS DISTINCT FROM 'user'
      OR prior.target_id IS DISTINCT FROM p_user_id::text OR prior.request_digest IS DISTINCT FROM p_request_digest
      OR prior.note IS DISTINCT FROM note_text
      OR prior.request_metadata #> '{metadata,value}' IS DISTINCT FROM to_jsonb(p_value) THEN
      RAISE EXCEPTION 'NATIVE_CONFLICT request payload collision';
    END IF;
    RETURN;
  END IF;
  UPDATE circles_app.users SET "operatorVerified"=p_value
    WHERE id=p_user_id AND "operatorVerified" IS DISTINCT FROM p_value;
  PERFORM circles_admin.native_append_audit(p_operator_id,actor.operator_name,actor.operator_role,actor.source_user_id,
    p_request_id,p_request_digest,'user.verification','user',p_user_id::text,note_text,
    jsonb_build_object('userId',p_user_id,'value',p_value,'previousValue',old_value,
      'changed',old_value IS DISTINCT FROM p_value,'meaning','operator-approved-not-identity-verification'));
END;
$$;
REVOKE ALL ON FUNCTION circles_admin.native_user_set_verification(uuid,text,text,text,uuid,text,text,integer,boolean)
  FROM PUBLIC,anon,authenticated,service_role,circles_app_runtime,circles_admin_runtime;
GRANT EXECUTE ON FUNCTION circles_admin.native_user_set_verification(uuid,text,text,text,uuid,text,text,integer,boolean)
  TO circles_admin_runtime;
SELECT set_config('role',current_setting('circles_admin.g13_principal'),true);
DO $ownership_cleanup$
BEGIN
  REVOKE CREATE ON SCHEMA circles_admin FROM circles_admin_native_executor;
  IF current_setting('circles_admin.g13_had_set')='false' THEN
    IF current_setting('circles_admin.g13_had_inert_edge')='true' THEN
      -- Restore the pre-existing G08 self-granted edge, not REVOKE/delete it.
      -- Original creator ADMIN edge has its own preserved grantor and remains.
      EXECUTE format('GRANT circles_admin_native_executor TO %I WITH ADMIN FALSE, INHERIT FALSE, SET FALSE',current_user);
    ELSIF current_setting('circles_admin.g13_had_member')='true' THEN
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
    RAISE EXCEPTION 'G13 transient ownership cleanup failed';
  END IF;
  SELECT q.* INTO p FROM pg_catalog.pg_proc q JOIN pg_catalog.pg_namespace n ON n.oid=q.pronamespace
    WHERE n.nspname='circles_admin' AND q.proname='native_user_set_verification';
  IF NOT FOUND OR p.proowner<>executor OR NOT p.prosecdef OR has_function_privilege('public',p.oid,'EXECUTE')
    OR NOT has_function_privilege(runtime,p.oid,'EXECUTE')
    OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, circles_admin, circles_app']::text[]
    OR EXISTS (SELECT 1 FROM pg_catalog.aclexplode(p.proacl) a WHERE a.grantee NOT IN (executor,runtime) OR a.is_grantable)
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid='circles_app.users'::regclass
      AND a.attnum>0 AND NOT a.attisdropped AND a.attname<>'operatorVerified'
      AND has_column_privilege(executor,a.attrelid,a.attnum,'UPDATE')) THEN
    RAISE EXCEPTION 'G13 function/column seal failed';
  END IF;
END;
$postflight$;
COMMIT;
