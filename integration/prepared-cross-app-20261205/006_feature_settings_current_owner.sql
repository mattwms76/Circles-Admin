-- PREPARED ONLY: corrected current-owner installer for the exact G06 v2 reader.
-- The original 001 prepared artifact/evidence is preserved unchanged. Its role
-- transfer failed under actual postgres NOSUPERUSER on PostgreSQL17 because
-- role creation does not grant SET. This successor grants only transaction-local
-- SET/CREATE authority, then removes it. PostgreSQL's inert creator ADMIN edge
-- remains with INHERIT/SET false; reader body/admission/function ACL unchanged.
BEGIN;
DO $preflight$
BEGIN
  IF current_user <> 'postgres' THEN
    RAISE EXCEPTION 'Use the approved postgres schema owner';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM circles_admin.settings WHERE singleton = true) THEN
    RAISE EXCEPTION 'The seeded singleton settings row must exist';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'circles_admin_feature_reader') THEN
    RAISE EXCEPTION 'Feature reader role already exists; review installation state';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'circles_admin' AND p.proname = 'read_mobile_feature_settings_v2'
  ) THEN
    RAISE EXCEPTION 'Feature reader function already exists; review installation state';
  END IF;
END;
$preflight$;
CREATE ROLE circles_admin_feature_reader NOLOGIN NOSUPERUSER NOCREATEDB
  NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
GRANT circles_admin_feature_reader TO postgres WITH INHERIT FALSE, SET TRUE;
GRANT USAGE, CREATE ON SCHEMA circles_admin TO circles_admin_feature_reader;
GRANT SELECT (singleton, value) ON circles_admin.settings TO circles_admin_feature_reader;
CREATE POLICY circles_admin_feature_reader_select ON circles_admin.settings
  FOR SELECT TO circles_admin_feature_reader USING (singleton = true);
CREATE FUNCTION circles_admin.read_mobile_feature_settings_v2()
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, circles_admin
AS $reader$
DECLARE
  v_settings jsonb;
  v_key text;
  v_limit integer;
BEGIN
  IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN
    RAISE EXCEPTION 'FEATURE_SETTINGS_UNAVAILABLE';
  END IF;
  -- No FOR SHARE: callers already hold identity/live/story/source locks in
  -- several paths. Non-locking admission avoids an inverse settings lock edge.
  SELECT value INTO v_settings FROM circles_admin.settings
  WHERE singleton = true LIMIT 1;
  IF NOT FOUND OR jsonb_typeof(v_settings) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'FEATURE_SETTINGS_UNAVAILABLE';
  END IF;
  FOREACH v_key IN ARRAY ARRAY['registrationsOpen','circleCreationEnabled','liveStreamingEnabled','maintenanceMode']
  LOOP
    IF jsonb_typeof(v_settings -> v_key) IS DISTINCT FROM 'boolean' THEN
      RAISE EXCEPTION 'FEATURE_SETTINGS_UNAVAILABLE';
    END IF;
  END LOOP;
  IF jsonb_typeof(v_settings -> 'maxUploadMb') IS DISTINCT FROM 'number'
     OR (v_settings ->> 'maxUploadMb') !~ '^[0-9]{1,2}$' THEN
    RAISE EXCEPTION 'FEATURE_SETTINGS_UNAVAILABLE';
  END IF;
  v_limit := (v_settings ->> 'maxUploadMb')::integer;
  IF v_limit < 1 OR v_limit > 20 THEN
    RAISE EXCEPTION 'FEATURE_SETTINGS_UNAVAILABLE';
  END IF;
  RETURN jsonb_build_object(
    'registrationsOpen', v_settings -> 'registrationsOpen',
    'circleCreationEnabled', v_settings -> 'circleCreationEnabled',
    'liveStreamingEnabled', v_settings -> 'liveStreamingEnabled',
    'maintenanceMode', v_settings -> 'maintenanceMode',
    'maxUploadMb', v_limit
  );
END;
$reader$;
ALTER FUNCTION circles_admin.read_mobile_feature_settings_v2() OWNER TO circles_admin_feature_reader;
SET LOCAL ROLE circles_admin_feature_reader;
REVOKE ALL ON FUNCTION circles_admin.read_mobile_feature_settings_v2()
  FROM PUBLIC, anon, authenticated, circles_admin_runtime, circles_admin_native_executor;
GRANT EXECUTE ON FUNCTION circles_admin.read_mobile_feature_settings_v2() TO circles_app_runtime;
RESET ROLE;
GRANT USAGE ON SCHEMA circles_admin TO circles_app_runtime;
REVOKE CREATE ON SCHEMA circles_admin FROM circles_admin_feature_reader;
REVOKE circles_admin_feature_reader FROM postgres;
DO $postflight$
BEGIN
  IF pg_catalog.pg_has_role('postgres','circles_admin_feature_reader','SET')
     OR pg_catalog.has_schema_privilege('circles_admin_feature_reader','circles_admin','CREATE') THEN
    RAISE EXCEPTION 'Transient feature reader installer authority was not removed';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_auth_members m
    JOIN pg_catalog.pg_roles role ON role.oid=m.roleid
    JOIN pg_catalog.pg_roles member ON member.oid=m.member
    WHERE role.rolname='circles_admin_feature_reader'
      AND (member.rolname<>'postgres' OR NOT m.admin_option OR m.inherit_option OR m.set_option)
  ) OR EXISTS (
    SELECT 1 FROM pg_catalog.pg_auth_members m
    JOIN pg_catalog.pg_roles member ON member.oid=m.member
    WHERE member.rolname='circles_admin_feature_reader'
  ) THEN
    RAISE EXCEPTION 'Unexpected feature reader membership edge';
  END IF;
END;
$postflight$;
COMMIT;
