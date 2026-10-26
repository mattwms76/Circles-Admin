-- Native executor sealing guard for already-installed Circles admin parity.
--
-- Apply after 0002_supabase_admin_security.sql. This additive migration does
-- not rewrite migration history or mutate source/mobile records: it validates
-- the already-installed executor role and reviewed native-function catalogue.
-- It intentionally rejects dirty state instead of repairing memberships or
-- named EXECUTE grants, so a reviewer can distinguish approved posture from
-- retained privilege drift.
BEGIN;

DO $native_executor_postinstall_guard$
DECLARE
  v_executor pg_catalog.pg_roles%ROWTYPE;
  v_schema_owner oid;
  v_runtime oid;
  v_member record;
  v_function record;
  v_acl record;
  v_name_count integer;
BEGIN
  SELECT n.nspowner INTO v_schema_owner
  FROM pg_catalog.pg_namespace n
  WHERE n.nspname = 'circles_admin';
  SELECT * INTO v_executor
  FROM pg_catalog.pg_roles
  WHERE rolname = 'circles_admin_native_executor';
  SELECT oid INTO v_runtime
  FROM pg_catalog.pg_roles
  WHERE rolname = 'circles_admin_runtime';

  IF v_schema_owner IS NULL OR v_executor.oid IS NULL OR v_runtime IS NULL THEN
    RAISE EXCEPTION 'Native executor sealing requires circles_admin, executor, and runtime roles';
  END IF;
  IF v_executor.rolcanlogin
     OR v_executor.rolsuper
     OR v_executor.rolcreaterole
     OR v_executor.rolbypassrls
     OR v_executor.rolinherit THEN
    RAISE EXCEPTION 'Native executor must retain NOLOGIN NOSUPERUSER NOCREATEROLE NOBYPASSRLS NOINHERIT';
  END IF;

  -- The only retained incoming membership is the PostgreSQL 16 creator ADMIN
  -- edge for the actual circles_admin schema owner. It never grants SET or
  -- INHERIT; executor membership in any other role is always rejected.
  FOR v_member IN
    SELECT m.*
    FROM pg_catalog.pg_auth_members m
    WHERE m.roleid = v_executor.oid
  LOOP
    IF v_member.member <> v_schema_owner
       OR NOT v_member.admin_option
       OR v_member.inherit_option
       OR v_member.set_option THEN
      RAISE EXCEPTION 'Native executor has an unapproved direct membership edge';
    END IF;
  END LOOP;
  IF EXISTS (
    WITH RECURSIVE incoming(member_oid, path, depth) AS (
      SELECT m.member, ARRAY[m.roleid, m.member]::oid[], 1
      FROM pg_catalog.pg_auth_members m
      WHERE m.roleid = v_executor.oid
      UNION ALL
      SELECT m.member, incoming.path || m.member, incoming.depth + 1
      FROM pg_catalog.pg_auth_members m
      JOIN incoming ON m.roleid = incoming.member_oid
      WHERE NOT m.member = ANY(incoming.path)
        AND incoming.depth < 64
    )
    SELECT 1 FROM incoming WHERE depth > 1
  ) THEN
    RAISE EXCEPTION 'Native executor has an unapproved transitive incoming membership';
  END IF;
  IF EXISTS (
    WITH RECURSIVE outgoing(role_oid, path, depth) AS (
      SELECT m.roleid, ARRAY[m.member, m.roleid]::oid[], 1
      FROM pg_catalog.pg_auth_members m
      WHERE m.member = v_executor.oid
      UNION ALL
      SELECT m.roleid, outgoing.path || m.roleid, outgoing.depth + 1
      FROM pg_catalog.pg_auth_members m
      JOIN outgoing ON m.member = outgoing.role_oid
      WHERE NOT m.roleid = ANY(outgoing.path)
        AND outgoing.depth < 64
    )
    SELECT 1 FROM outgoing
  ) THEN
    RAISE EXCEPTION 'Native executor has an unapproved outgoing membership';
  END IF;

  -- A stale executor-owned helper would inherit the executor's new source-DML
  -- privileges. There is no global function whitelist here: only the finite,
  -- reviewed native implementation set may be executor-owned in circles_admin.
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE p.proowner = v_executor.oid
      AND (n.nspname <> 'circles_admin' OR p.proname NOT IN (
        'native_require_actor', 'native_append_audit', 'native_profile_correct',
        'native_circle_home', 'native_circle_pin', 'native_membership_approve',
        'native_membership_role', 'native_membership_remove', 'native_moderation_resolve',
        'native_stream_force_end', 'native_circle_home_read',
        'native_assert_replay', 'native_report_review_allowed'
      ))
  ) THEN
    RAISE EXCEPTION 'Native executor owns an unexpected callable helper';
  END IF;

  FOR v_function IN
    SELECT *
    FROM (VALUES
      ('native_require_actor', 'uuid, text, text', false),
      ('native_append_audit', 'uuid, text, text, integer, uuid, text, text, text, text, text, jsonb', false),
      ('native_profile_correct', 'uuid, text, text, uuid, text, text, integer, text, text, text', true),
      ('native_circle_home', 'uuid, text, text, uuid, text, text, integer, text, jsonb', true),
      ('native_circle_pin', 'uuid, text, text, uuid, text, text, integer, integer', true),
      ('native_membership_approve', 'uuid, text, text, uuid, text, text, integer, integer', true),
      ('native_membership_role', 'uuid, text, text, uuid, text, text, integer, integer, text', true),
      ('native_membership_remove', 'uuid, text, text, uuid, text, text, integer, integer', true),
      ('native_moderation_resolve', 'uuid, text, text, uuid, text, text, integer, integer, text', true),
      ('native_stream_force_end', 'uuid, text, text, uuid, text, text, integer', true),
      ('native_circle_home_read', 'uuid, text, text, integer', true),
      ('native_assert_replay', 'uuid, text, text, text, integer, integer', true),
      ('native_report_review_allowed', 'uuid, text, text, integer', true)
    ) AS expected(proname, argtypes, runtime_callable)
  LOOP
    SELECT count(*) INTO v_name_count
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'circles_admin' AND p.proname = v_function.proname;
    IF v_name_count <> 1 THEN
      RAISE EXCEPTION 'Native executor function is missing or overloaded';
    END IF;

    SELECT p.* INTO v_member
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'circles_admin'
      AND p.proname = v_function.proname
      AND p.prokind = 'f'
      AND pg_catalog.oidvectortypes(p.proargtypes) = v_function.argtypes;
    IF NOT FOUND
       OR v_member.proowner <> v_executor.oid
       OR NOT v_member.prosecdef
       OR NOT ('search_path=pg_catalog, circles_admin, circles_app' = ANY(COALESCE(v_member.proconfig, ARRAY[]::text[]))) THEN
      RAISE EXCEPTION 'Native executor function violates its reviewed definer contract';
    END IF;

    IF v_function.runtime_callable
       AND NOT pg_catalog.has_function_privilege(v_runtime, v_member.oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'Native executor callable is missing runtime EXECUTE';
    END IF;
    IF NOT v_function.runtime_callable
       AND pg_catalog.has_function_privilege(v_runtime, v_member.oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'Native executor internal helper is runtime callable';
    END IF;

    FOR v_acl IN
      SELECT acl.*
      FROM pg_catalog.aclexplode(COALESCE(v_member.proacl, pg_catalog.acldefault('f', v_member.proowner))) acl
      WHERE acl.privilege_type = 'EXECUTE'
    LOOP
      IF v_acl.grantee = 0
         OR (v_acl.grantee <> v_member.proowner
             AND (NOT v_function.runtime_callable OR v_acl.grantee <> v_runtime)) THEN
        RAISE EXCEPTION 'Native executor function has an unapproved EXECUTE grantee';
      END IF;
    END LOOP;
  END LOOP;
END;
$native_executor_postinstall_guard$;

COMMIT;
