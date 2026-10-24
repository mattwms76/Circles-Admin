-- PREPARATION ONLY. Separate approval is required for this reader/grant AND
-- an opted-in app deployment; auth/RLS installation does not enable enforcement.
-- No browser/client role, personal field, raw table grant, or reportThreshold.
BEGIN;
DO $preflight$
BEGIN
  IF current_user <> 'postgres' THEN
    RAISE EXCEPTION 'Use the approved postgres schema owner';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM circles_admin.settings WHERE singleton = true) THEN
    RAISE EXCEPTION 'The seeded singleton settings row must exist';
  END IF;
END;
$preflight$;

CREATE OR REPLACE FUNCTION circles_admin.read_mobile_feature_settings()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, circles_admin
AS $reader$
DECLARE
  v_settings jsonb;
  v_key text;
  v_limit integer;
BEGIN
  -- App callers acquire this BEFORE any source-row locks in their transaction.
  -- Shared locks keep setting toggles serialized with guarded source mutations.
  SELECT value INTO v_settings FROM circles_admin.settings
  WHERE singleton = true FOR SHARE;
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
REVOKE ALL ON FUNCTION circles_admin.read_mobile_feature_settings()
  FROM PUBLIC, anon, authenticated, circles_admin_runtime, circles_admin_native_executor;
-- Schema USAGE is required to address this one qualified function. It gives
-- the dedicated server DB role no direct table or other function permission.
GRANT USAGE ON SCHEMA circles_admin TO circles_app_runtime;
GRANT EXECUTE ON FUNCTION circles_admin.read_mobile_feature_settings() TO circles_app_runtime;
COMMIT;
