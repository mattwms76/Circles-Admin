-- PREPARED ONLY. Human-review prioritization; no source mutations or activation receipt.
-- Separate from immutable G06 five-key reader and opt-in. Execute as approved source owner.
BEGIN;
DO $preflight$
BEGIN
  IF current_user <> 'postgres' THEN
    RAISE EXCEPTION 'Use the approved postgres schema owner';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM circles_admin.settings WHERE singleton = true) THEN
    RAISE EXCEPTION 'The seeded singleton settings row must exist';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'circles_admin_report_threshold_reader')
     OR EXISTS (SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
                WHERE n.nspname = 'circles_admin' AND p.proname = 'read_mobile_report_review_threshold_v1') THEN
    RAISE EXCEPTION 'Threshold reader already or partially installed; review state';
  END IF;
END;
$preflight$;
CREATE ROLE circles_admin_report_threshold_reader NOLOGIN NOSUPERUSER NOCREATEDB
  NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
GRANT circles_admin_report_threshold_reader TO postgres WITH INHERIT FALSE, SET TRUE;
GRANT USAGE, CREATE ON SCHEMA circles_admin TO circles_admin_report_threshold_reader;
GRANT SELECT (singleton, value) ON circles_admin.settings TO circles_admin_report_threshold_reader;
CREATE POLICY circles_admin_report_threshold_reader_select ON circles_admin.settings
  FOR SELECT TO circles_admin_report_threshold_reader USING (singleton = true);
CREATE FUNCTION circles_admin.read_mobile_report_review_threshold_v1()
RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, circles_admin
AS $reader$
DECLARE
  v_settings jsonb;
  v_threshold integer;
BEGIN
  IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN
    RETURN NULL;
  END IF;
  -- Fresh statement snapshot, no settings lock or inverse source-parent lock edge.
  SELECT value INTO v_settings FROM circles_admin.settings WHERE singleton = true LIMIT 1;
  IF NOT FOUND OR jsonb_typeof(v_settings) IS DISTINCT FROM 'object'
     OR jsonb_typeof(v_settings -> 'reportThreshold') IS DISTINCT FROM 'number'
     OR (v_settings ->> 'reportThreshold') !~ '^[0-9]{1,3}$' THEN
    RETURN NULL;
  END IF;
  v_threshold := (v_settings ->> 'reportThreshold')::integer;
  IF v_threshold < 1 OR v_threshold > 100 THEN
    RETURN NULL;
  END IF;
  RETURN v_threshold;
END;
$reader$;
ALTER FUNCTION circles_admin.read_mobile_report_review_threshold_v1() OWNER TO circles_admin_report_threshold_reader;
SET LOCAL ROLE circles_admin_report_threshold_reader;
REVOKE ALL ON FUNCTION circles_admin.read_mobile_report_review_threshold_v1()
  FROM PUBLIC, anon, authenticated, circles_admin_runtime, circles_admin_native_executor;
GRANT EXECUTE ON FUNCTION circles_admin.read_mobile_report_review_threshold_v1() TO circles_app_runtime;
RESET ROLE;
GRANT USAGE ON SCHEMA circles_admin TO circles_app_runtime;
REVOKE CREATE ON SCHEMA circles_admin FROM circles_admin_report_threshold_reader;
REVOKE circles_admin_report_threshold_reader FROM postgres;
DO $postflight$
BEGIN
  IF pg_catalog.pg_has_role('postgres','circles_admin_report_threshold_reader','SET')
     OR pg_catalog.has_schema_privilege('circles_admin_report_threshold_reader','circles_admin','CREATE') THEN
    RAISE EXCEPTION 'Transient threshold installer authority was not removed';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_auth_members m
    JOIN pg_catalog.pg_roles r ON r.oid=m.roleid
    JOIN pg_catalog.pg_roles member ON member.oid=m.member
    WHERE r.rolname='circles_admin_report_threshold_reader'
      AND (member.rolname<>'postgres' OR NOT m.admin_option OR m.inherit_option OR m.set_option)
  ) OR EXISTS (
    SELECT 1 FROM pg_catalog.pg_auth_members m JOIN pg_catalog.pg_roles member ON member.oid=m.member
    WHERE member.rolname='circles_admin_report_threshold_reader'
  ) THEN
    RAISE EXCEPTION 'Unexpected threshold reader membership edge';
  END IF;
END;
$postflight$;
COMMIT;
