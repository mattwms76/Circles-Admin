-- PREPARED ONLY: installation does not activate app enforcement or Admin writes.
-- v1 remains immutable. v2 is a READ COMMITTED statement admission snapshot,
-- NOT a settings-row lease: toggles do not cancel already admitted operations.
-- No source-row locks, provider writes, reportThreshold or raw-row projection.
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
GRANT USAGE ON SCHEMA circles_admin TO circles_admin_feature_reader;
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
REVOKE ALL ON FUNCTION circles_admin.read_mobile_feature_settings_v2()
  FROM PUBLIC, anon, authenticated, circles_admin_runtime, circles_admin_native_executor;
GRANT USAGE ON SCHEMA circles_admin TO circles_app_runtime;
GRANT EXECUTE ON FUNCTION circles_admin.read_mobile_feature_settings_v2() TO circles_app_runtime;
-- No table grants to the app, no settings DML or reader-role membership/SET.
COMMIT;
