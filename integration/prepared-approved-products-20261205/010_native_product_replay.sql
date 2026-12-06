-- PREPARED ONLY. Authority-only acknowledgement for approved G13/G14 receipts.
-- The caller MUST first match all seven audit fields, then present fresh same-
-- operator TOTP at HTTP admission. This helper never reapplies any state change.
-- Requires current FORCE49 source + app0062, immutable binder/security, G09/G10/
-- G11/G08 and approved008/009. No live installation or provider proof implied.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL statement_timeout='30s';
SET LOCAL lock_timeout='5s';
DO $preflight$
DECLARE executor oid := 'circles_admin_native_executor'::regrole;
 runtime oid := 'circles_admin_runtime'::regrole; principal oid := 'postgres'::regrole;
 p record; target record;
BEGIN
 IF current_user<>'postgres' OR current_setting('server_version_num')::integer NOT BETWEEN 170000 AND 179999 THEN
  RAISE EXCEPTION 'Product replay requires saved postgres owner and PostgreSQL17';
 END IF;
 IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE oid=executor AND
   (rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolbypassrls OR rolreplication))
  OR pg_has_role(runtime,executor,'MEMBER') OR pg_has_role(runtime,executor,'SET')
  OR has_schema_privilege(executor,'circles_admin','CREATE') OR has_schema_privilege(executor,'circles_app','CREATE')
  OR (SELECT nspowner FROM pg_catalog.pg_namespace WHERE nspname='circles_admin') IS DISTINCT FROM principal
  OR EXISTS(SELECT 1 FROM pg_catalog.pg_auth_members WHERE member=executor)
  OR EXISTS(SELECT 1 FROM pg_catalog.pg_auth_members WHERE roleid=executor AND
    (member<>principal OR (NOT admin_option AND grantor<>principal) OR inherit_option OR set_option))
  OR (SELECT count(*) FROM pg_catalog.pg_auth_members WHERE roleid=executor AND admin_option)<>1
  OR (SELECT count(*) FROM pg_catalog.pg_auth_members WHERE roleid=executor AND NOT admin_option)>1 THEN
  RAISE EXCEPTION 'Product replay sealed executor posture or creator-edge drift';
 END IF;
 SELECT q.* INTO p FROM pg_catalog.pg_proc q JOIN pg_catalog.pg_namespace n ON n.oid=q.pronamespace
  WHERE n.nspname='circles_admin' AND q.proname='native_require_actor'
  AND pg_catalog.oidvectortypes(q.proargtypes)='uuid, text, text, text';
 IF NOT FOUND OR p.proowner<>executor OR NOT p.prosecdef
  OR pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p.prosrc,'UTF8')),'hex')<>'a1ec58212e469cd3d3823f87253f843554b8766e1ab59a02cc3c869fa4b658f1'
  OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, circles_admin, circles_app']::text[]
  OR EXISTS(SELECT 1 FROM pg_catalog.aclexplode(COALESCE(p.proacl,pg_catalog.acldefault('f',p.proowner))) a WHERE a.grantee<>executor)
  OR (SELECT count(*) FROM pg_catalog.pg_proc q JOIN pg_catalog.pg_namespace n ON n.oid=q.pronamespace WHERE n.nspname='circles_admin' AND q.proname='native_require_actor')<>1 THEN
  RAISE EXCEPTION 'Product replay immutable actor prerequisite drift';
 END IF;
 FOR target IN SELECT * FROM (VALUES ('users','operatorVerified'),('circles','paused')) x(rel,col) LOOP
  IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
   JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid
   JOIN pg_catalog.pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum
   WHERE n.nspname='circles_app' AND c.relname=target.rel AND c.relkind='r' AND c.relowner=n.nspowner
    AND c.relrowsecurity AND c.relforcerowsecurity AND a.attname=target.col AND NOT a.attisdropped
    AND a.attnotnull AND a.atttypid='boolean'::regtype AND pg_get_expr(d.adbin,d.adrelid)='false') THEN
   RAISE EXCEPTION 'Product replay exact two-field source prerequisite drift';
  END IF;
 END LOOP;
 IF NOT has_function_privilege(executor,'circles_admin.supabase_session_allowed(text)','EXECUTE')
  OR to_regprocedure('circles_admin.native_user_set_verification(uuid,text,text,text,uuid,text,text,integer,boolean)') IS NULL
  OR to_regprocedure('circles_admin.native_circle_set_paused(uuid,text,text,text,uuid,text,text,integer,boolean)') IS NULL THEN
  RAISE EXCEPTION 'Product replay approved native prerequisites missing';
 END IF;
 IF EXISTS(SELECT 1 FROM pg_catalog.pg_proc q JOIN pg_catalog.pg_namespace n ON n.oid=q.pronamespace
  WHERE n.nspname='circles_admin' AND q.proname='native_assert_product_replay') THEN
  RAISE EXCEPTION 'Product replay fresh additive install required; reapplication and overloads refused';
 END IF;
END;
$preflight$;
DO $ownership_setup$
BEGIN
 PERFORM set_config('circles_admin.product_principal',current_user,true);
 PERFORM set_config('circles_admin.product_had_set',pg_has_role(current_user,'circles_admin_native_executor','SET')::text,true);
 PERFORM set_config('circles_admin.product_had_member',pg_has_role(current_user,'circles_admin_native_executor','MEMBER')::text,true);
 PERFORM set_config('circles_admin.product_had_inert',EXISTS(SELECT 1 FROM pg_catalog.pg_auth_members
  WHERE roleid='circles_admin_native_executor'::regrole AND member=current_user::regrole AND grantor=current_user::regrole
   AND NOT admin_option AND NOT inherit_option AND NOT set_option)::text,true);
 IF NOT pg_has_role(current_user,'circles_admin_native_executor','SET') THEN
  EXECUTE format('GRANT circles_admin_native_executor TO %I WITH SET TRUE, INHERIT FALSE',current_user);
 END IF;
 GRANT CREATE ON SCHEMA circles_admin TO circles_admin_native_executor;
END;
$ownership_setup$;
SELECT set_config('role','circles_admin_native_executor',true);
CREATE FUNCTION circles_admin.native_assert_product_replay(
 p_operator_id uuid,p_open_id text,p_session_fingerprint text,p_app_id text,
 p_action text,p_target_id integer,p_circle_id integer
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,circles_admin,circles_app AS $$
DECLARE actor record;
BEGIN
 SELECT * INTO actor FROM circles_admin.native_require_actor(p_operator_id,p_open_id,p_session_fingerprint,p_app_id);
 IF actor.operator_role NOT IN ('owner','admin') OR actor.source_role<>'admin'
  OR NOT circles_admin.supabase_session_allowed(p_session_fingerprint) THEN
  RAISE EXCEPTION 'NATIVE_FORBIDDEN current console/source platform authority and provider session required';
 END IF;
 IF p_target_id IS NULL OR p_target_id<1 THEN
  RAISE EXCEPTION 'NATIVE_BAD_REQUEST positive product replay target required';
 END IF;
 IF p_action='user.verification' THEN
  IF p_circle_id IS NOT NULL THEN RAISE EXCEPTION 'NATIVE_BAD_REQUEST standalone badge target required'; END IF;
  IF p_target_id=actor.source_user_id THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN self badge mutation prohibited'; END IF;
 ELSIF p_action='circle.pause' THEN
  IF p_circle_id IS DISTINCT FROM p_target_id THEN RAISE EXCEPTION 'NATIVE_BAD_REQUEST exact circle replay scope required'; END IF;
 ELSE
  RAISE EXCEPTION 'NATIVE_BAD_REQUEST unknown product replay action';
 END IF;
 -- Past effects are acknowledged even if later state changed or the target was
 -- deleted. No target mutation, stream termination, resurrection or audit append.
END;
$$;
REVOKE ALL ON FUNCTION circles_admin.native_assert_product_replay(uuid,text,text,text,text,integer,integer)
 FROM PUBLIC,anon,authenticated,service_role,circles_app_runtime,circles_admin_runtime;
GRANT EXECUTE ON FUNCTION circles_admin.native_assert_product_replay(uuid,text,text,text,text,integer,integer) TO circles_admin_runtime;
SELECT set_config('role',current_setting('circles_admin.product_principal'),true);
DO $ownership_cleanup$
BEGIN
 REVOKE CREATE ON SCHEMA circles_admin FROM circles_admin_native_executor;
 IF current_setting('circles_admin.product_had_set')='false' THEN
  IF current_setting('circles_admin.product_had_inert')='true' THEN
   EXECUTE format('GRANT circles_admin_native_executor TO %I WITH ADMIN FALSE, INHERIT FALSE, SET FALSE',current_user);
  ELSIF current_setting('circles_admin.product_had_member')='true' THEN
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
 SELECT q.* INTO p FROM pg_catalog.pg_proc q JOIN pg_catalog.pg_namespace n ON n.oid=q.pronamespace
  WHERE n.nspname='circles_admin' AND q.proname='native_assert_product_replay';
 IF p.proowner<>executor OR NOT p.prosecdef OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, circles_admin, circles_app']::text[]
  OR has_function_privilege('public',p.oid,'EXECUTE') OR NOT has_function_privilege(runtime,p.oid,'EXECUTE')
  OR EXISTS(SELECT 1 FROM pg_catalog.aclexplode(p.proacl) a WHERE a.grantee NOT IN (executor,runtime) OR a.grantor<>executor OR a.is_grantable)
  OR has_schema_privilege(executor,'circles_admin','CREATE') OR pg_has_role(runtime,executor,'SET') THEN
  RAISE EXCEPTION 'Product replay exact function seal failed';
 END IF;
END;
$postflight$;
COMMIT;
