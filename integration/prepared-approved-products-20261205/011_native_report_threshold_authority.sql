-- PREPARED ONLY: G07 fresh locked console/source authority. Separate from G06
-- admission receipts, app-only threshold reader007, and badge/pause writes.
-- HTTP must independently verify fresh same-operator TOTP (or its existing
-- bounded same-session settings window). This helper changes no setting/source.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
DO $preflight$
DECLARE p record; executor oid := 'circles_admin_native_executor'::regrole; runtime oid := 'circles_admin_runtime'::regrole;
BEGIN
 IF current_user<>'postgres' OR current_setting('server_version_num')::integer NOT BETWEEN 170000 AND 179999 THEN
  RAISE EXCEPTION 'Threshold authority requires saved postgres owner and PostgreSQL17';
 END IF;
 IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE oid=executor AND
   (rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolbypassrls OR rolreplication))
  OR pg_has_role(runtime,executor,'MEMBER') OR pg_has_role(runtime,executor,'SET')
  OR has_schema_privilege(executor,'circles_admin','CREATE') OR has_schema_privilege(executor,'circles_app','CREATE') THEN
  RAISE EXCEPTION 'Threshold authority sealed executor posture drift';
 END IF;
 SELECT q.* INTO p FROM pg_catalog.pg_proc q JOIN pg_catalog.pg_namespace n ON n.oid=q.pronamespace
  WHERE n.nspname='circles_admin' AND q.proname='native_require_actor' AND pg_catalog.oidvectortypes(q.proargtypes)='uuid, text, text, text';
 IF NOT FOUND OR p.proowner<>executor OR NOT p.prosecdef
  OR pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p.prosrc,'UTF8')),'hex')<>'a1ec58212e469cd3d3823f87253f843554b8766e1ab59a02cc3c869fa4b658f1'
  OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, circles_admin, circles_app']::text[]
  OR EXISTS(SELECT 1 FROM pg_catalog.aclexplode(COALESCE(p.proacl,pg_catalog.acldefault('f',p.proowner))) a WHERE a.grantee<>executor)
  OR (SELECT count(*) FROM pg_catalog.pg_proc q JOIN pg_catalog.pg_namespace n ON n.oid=q.pronamespace WHERE n.nspname='circles_admin' AND q.proname='native_require_actor')<>1
  OR NOT has_function_privilege(executor,'circles_admin.supabase_session_allowed(text)','EXECUTE') THEN
  RAISE EXCEPTION 'Threshold authority immutable actor/provider prerequisite drift';
 END IF;
 IF EXISTS(SELECT 1 FROM pg_catalog.pg_proc q JOIN pg_catalog.pg_namespace n ON n.oid=q.pronamespace
  WHERE n.nspname='circles_admin' AND q.proname='native_assert_report_threshold_authority') THEN
  RAISE EXCEPTION 'Threshold authority fresh additive install required; reapplication/overloads refused';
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
CREATE FUNCTION circles_admin.native_assert_report_threshold_authority(
 p_operator_id uuid,p_open_id text,p_session_fingerprint text,p_app_id text
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,circles_admin,circles_app AS $$
DECLARE actor record;
BEGIN
 SELECT * INTO actor FROM circles_admin.native_require_actor(p_operator_id,p_open_id,p_session_fingerprint,p_app_id);
 IF actor.operator_role NOT IN ('owner','admin') OR actor.source_role<>'admin'
  OR NOT circles_admin.supabase_session_allowed(p_session_fingerprint) THEN
  RAISE EXCEPTION 'NATIVE_FORBIDDEN current console/source platform authority and provider session required';
 END IF;
END;
$$;
REVOKE ALL ON FUNCTION circles_admin.native_assert_report_threshold_authority(uuid,text,text,text)
 FROM PUBLIC,anon,authenticated,service_role,circles_app_runtime,circles_admin_runtime;
GRANT EXECUTE ON FUNCTION circles_admin.native_assert_report_threshold_authority(uuid,text,text,text) TO circles_admin_runtime;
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
  WHERE n.nspname='circles_admin' AND q.proname='native_assert_report_threshold_authority';
 IF p.proowner<>executor OR NOT p.prosecdef OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, circles_admin, circles_app']::text[]
  OR has_function_privilege('public',p.oid,'EXECUTE') OR NOT has_function_privilege(runtime,p.oid,'EXECUTE')
  OR EXISTS(SELECT 1 FROM pg_catalog.aclexplode(p.proacl) a WHERE a.grantee NOT IN (executor,runtime) OR a.grantor<>executor OR a.is_grantable)
  OR has_schema_privilege(executor,'circles_admin','CREATE') OR pg_has_role(runtime,executor,'SET') THEN
  RAISE EXCEPTION 'Threshold authority exact function seal failed';
 END IF;
END;
$postflight$;
COMMIT;
