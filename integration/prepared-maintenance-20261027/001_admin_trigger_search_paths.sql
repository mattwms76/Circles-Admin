-- PREPARED ONLY — do not execute without change approval and a rehearsal.
-- Source reference: /home/ubuntu/circladmin/integration/circles-admin-security-install.sql
-- Immutable baseline SHA-256: db5ba7c69e8b4e403359c8721c2aa7791e0b79c21245d82d2fae37855c5a44e5
-- Saved catalog reference: circles-database-readonly-20261027-0949/trigger-helpers-rows.json.
--
-- Validation: the historical isolated PostgreSQL 16.15 rehearsal is retained. The final
-- guard-bearing artifact passed an isolated PostgreSQL 17.11 rehearsal. No live database
-- was read or changed while preparing or rehearsing these artifacts; execution requires
-- separate approval.
--
-- Scope: this changes only the per-function search_path setting. It does not replace a
-- body, alter ownership, toggle SECURITY DEFINER/INVOKER, or modify function ACLs.

BEGIN;

-- Execution is approved only for PostgreSQL 17.x. This must run before every
-- persistent ALTER in this prepared-only transaction.
DO $pg17_version_preflight$
DECLARE
  v_server_version_num integer := pg_catalog.current_setting('server_version_num')::integer;
BEGIN
  IF v_server_version_num < 170000 OR v_server_version_num >= 180000 THEN
    RAISE EXCEPTION USING
      ERRCODE = 'P0001',
      MESSAGE = 'PostgreSQL 17.x is required for this prepared artifact',
      DETAIL = 'server_version_num must be >= 170000 and < 180000.';
  END IF;
END;
$pg17_version_preflight$;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '10min';
SET LOCAL search_path = pg_catalog;

-- Keep the pre-change values in a transaction-local table so the post-check can prove
-- that only the desired search_path setting changed. Other per-function GUCs, if any,
-- are permitted only when they are preserved exactly as a multiset.
CREATE TEMPORARY TABLE circles_admin_helper_before (
  proname name PRIMARY KEY,
  prooid oid NOT NULL,
  proowner oid NOT NULL,
  prosecdef boolean NOT NULL,
  proacl aclitem[],
  prosrc text NOT NULL,
  prosrc_md5 text NOT NULL,
  other_config text[] NOT NULL
) ON COMMIT DROP;

DO $preflight$
DECLARE
  v_expected record;
  v_proc pg_catalog.pg_proc%ROWTYPE;
  v_postgres_owner oid;
  v_trigger_relid oid;
  v_count integer;
  v_config text[];
  v_other_config text[];
BEGIN
  SELECT r.oid
    INTO v_postgres_owner
    FROM pg_catalog.pg_roles AS r
   WHERE r.rolname = 'postgres'
   LIMIT 1;

  IF v_postgres_owner IS NULL OR current_user <> 'postgres' THEN
    RAISE EXCEPTION
      'This prepared change must be run with current_user postgres, the saved helper owner';
  END IF;

  FOR v_expected IN
    SELECT *
      FROM (VALUES
        -- name, exact saved pg_proc.prosrc MD5, required trigger name/relation/type
        ('touch_updated_at'::name,
         '5bdc21b8fa8fb1231bdb021e09a5bc8e'::text,
         'circles_admin_operators_touch'::name,
         'operators'::name,
         19::smallint), -- BEFORE UPDATE FOR EACH ROW
        ('reject_audit_mutation'::name,
         'ce92c0e578bbdb191ecd01b1f2d15694'::text,
         'circles_admin_audit_immutable'::name,
         'audit'::name,
         58::smallint)  -- BEFORE UPDATE OR DELETE OR TRUNCATE FOR EACH STATEMENT
      ) AS expected(
        proname, prosrc_md5, trigger_name, trigger_table, trigger_type
      )
  LOOP
    -- Reject an overload or a missing/renamed function before any ALTER FUNCTION runs.
    SELECT count(*) INTO v_count
      FROM pg_catalog.pg_proc AS p
      JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
     WHERE n.nspname = 'circles_admin'
       AND p.proname = v_expected.proname;
    IF v_count <> 1 THEN
      RAISE EXCEPTION
        'circles_admin.% must have exactly one function of that name; found %',
        v_expected.proname, v_count;
    END IF;

    SELECT p.*
      INTO v_proc
      FROM pg_catalog.pg_proc AS p
      JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
     WHERE n.nspname = 'circles_admin'
       AND p.proname = v_expected.proname
     LIMIT 1;

    IF NOT FOUND
       OR v_proc.prokind <> 'f'
       OR v_proc.pronargs <> 0
       OR v_proc.proargtypes <> ''::oidvector
       OR v_proc.prorettype <> 'pg_catalog.trigger'::regtype
       OR v_proc.prolang <> (
            SELECT l.oid FROM pg_catalog.pg_language AS l WHERE l.lanname = 'plpgsql' LIMIT 1
          ) THEN
      RAISE EXCEPTION
        'circles_admin.% is not the expected zero-argument PL/pgSQL trigger function',
        v_expected.proname;
    END IF;

    -- The saved pg_proc.prosrc hash protects the exact stored PL/pgSQL body. A full
    -- pg_get_functiondef hash is intentionally not used here because it can include the
    -- function GUC that this artifact is designed to add or preserve on replay.
    IF pg_catalog.md5(v_proc.prosrc) <> v_expected.prosrc_md5 THEN
      RAISE EXCEPTION
        'circles_admin.% body/definition differs from the saved catalog; refusing to alter config',
        v_expected.proname;
    END IF;

    IF v_proc.proowner <> v_postgres_owner OR v_proc.prosecdef THEN
      RAISE EXCEPTION
        'circles_admin.% must remain postgres-owned SECURITY INVOKER before this change',
        v_expected.proname;
    END IF;

    v_config := COALESCE(v_proc.proconfig, ARRAY[]::text[]);
    IF (SELECT count(*)
          FROM pg_catalog.unnest(v_config) AS c(config)
         WHERE pg_catalog.split_part(c.config, '=', 1) = 'search_path') > 1
       OR EXISTS (
            SELECT 1
              FROM pg_catalog.unnest(v_config) AS c(config)
             WHERE pg_catalog.split_part(c.config, '=', 1) = 'search_path'
               AND c.config <> 'search_path=pg_catalog'
          ) THEN
      RAISE EXCEPTION
        'circles_admin.% has an unsafe or ambiguous existing search_path function setting',
        v_expected.proname;
    END IF;

    SELECT COALESCE(array_agg(c.config ORDER BY c.config), ARRAY[]::text[])
      INTO v_other_config
      FROM pg_catalog.unnest(v_config) AS c(config)
     WHERE pg_catalog.split_part(c.config, '=', 1) <> 'search_path';

    SELECT c.oid
      INTO v_trigger_relid
      FROM pg_catalog.pg_class AS c
      JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
     WHERE n.nspname = 'circles_admin'
       AND c.relname = v_expected.trigger_table
       AND c.relkind IN ('r', 'p')
     LIMIT 1;
    IF v_trigger_relid IS NULL THEN
      RAISE EXCEPTION 'Expected trigger relation circles_admin.% is absent or not a table',
        v_expected.trigger_table;
    END IF;

    -- Exactly one non-internal trigger may use each helper, and it must retain its
    -- reviewed relation, event/timing, no-WHEN/no-arguments, and enabled wiring.
    SELECT count(*) INTO v_count
      FROM pg_catalog.pg_trigger AS t
     WHERE t.tgfoid = v_proc.oid
       AND NOT t.tgisinternal;
    IF v_count <> 1
       OR NOT EXISTS (
            SELECT 1
              FROM pg_catalog.pg_trigger AS t
             WHERE t.tgfoid = v_proc.oid
               AND NOT t.tgisinternal
               AND t.tgname = v_expected.trigger_name
               AND t.tgrelid = v_trigger_relid
               AND t.tgtype = v_expected.trigger_type
               AND t.tgenabled = 'O'
               AND t.tgqual IS NULL
               AND t.tgargs = ''::bytea
          ) THEN
      RAISE EXCEPTION
        'circles_admin.% trigger wiring is not the saved enabled helper wiring',
        v_expected.proname;
    END IF;

    INSERT INTO pg_temp.circles_admin_helper_before (
      proname, prooid, proowner, prosecdef, proacl, prosrc, prosrc_md5, other_config
    ) VALUES (
      v_expected.proname, v_proc.oid, v_proc.proowner, v_proc.prosecdef, v_proc.proacl,
      v_proc.prosrc, v_expected.prosrc_md5, v_other_config
    );
  END LOOP;
END;
$preflight$;

-- These are deliberately the only persistent DDL statements in this artifact.
-- They are replay-safe only after the preceding guards accept NULL or already-fixed
-- search_path configuration; ALTER FUNCTION preserves any other per-function GUC.
ALTER FUNCTION circles_admin.touch_updated_at() SET search_path = pg_catalog;
ALTER FUNCTION circles_admin.reject_audit_mutation() SET search_path = pg_catalog;

DO $postcheck$
DECLARE
  v_before pg_temp.circles_admin_helper_before%ROWTYPE;
  v_proc pg_catalog.pg_proc%ROWTYPE;
  v_trigger_relid oid;
  v_count integer;
  v_config text[];
  v_other_config text[];
  v_trigger_name name;
  v_trigger_table name;
  v_trigger_type smallint;
BEGIN
  FOR v_before IN
    SELECT * FROM pg_temp.circles_admin_helper_before ORDER BY proname
  LOOP
    SELECT p.* INTO v_proc
      FROM pg_catalog.pg_proc AS p
     WHERE p.oid = v_before.prooid
     LIMIT 1;
    IF NOT FOUND
       OR v_proc.prokind <> 'f'
       OR v_proc.pronargs <> 0
       OR v_proc.proargtypes <> ''::oidvector
       OR v_proc.prorettype <> 'pg_catalog.trigger'::regtype
       OR v_proc.prolang <> (
            SELECT l.oid FROM pg_catalog.pg_language AS l WHERE l.lanname = 'plpgsql' LIMIT 1
          )
       OR v_proc.proowner IS DISTINCT FROM v_before.proowner
       OR v_proc.prosecdef IS DISTINCT FROM v_before.prosecdef
       OR v_proc.proacl IS DISTINCT FROM v_before.proacl
       OR v_proc.prosrc IS DISTINCT FROM v_before.prosrc
       OR pg_catalog.md5(v_proc.prosrc) <> v_before.prosrc_md5
       OR v_proc.proowner <> (SELECT r.oid FROM pg_catalog.pg_roles AS r WHERE r.rolname = 'postgres' LIMIT 1)
       OR v_proc.prosecdef THEN
      RAISE EXCEPTION
        'circles_admin.% body, owner, ACL, or SECURITY INVOKER contract changed during this transaction',
        v_before.proname;
    END IF;

    v_config := COALESCE(v_proc.proconfig, ARRAY[]::text[]);
    IF (SELECT count(*)
          FROM pg_catalog.unnest(v_config) AS c(config)
         WHERE pg_catalog.split_part(c.config, '=', 1) = 'search_path') <> 1
       OR EXISTS (
            SELECT 1
              FROM pg_catalog.unnest(v_config) AS c(config)
             WHERE pg_catalog.split_part(c.config, '=', 1) = 'search_path'
               AND c.config <> 'search_path=pg_catalog'
          ) THEN
      RAISE EXCEPTION 'circles_admin.% did not end with exactly search_path=pg_catalog', v_before.proname;
    END IF;

    SELECT COALESCE(array_agg(c.config ORDER BY c.config), ARRAY[]::text[])
      INTO v_other_config
      FROM pg_catalog.unnest(v_config) AS c(config)
     WHERE pg_catalog.split_part(c.config, '=', 1) <> 'search_path';
    IF v_other_config IS DISTINCT FROM v_before.other_config THEN
      RAISE EXCEPTION 'circles_admin.% changed a non-search_path function setting', v_before.proname;
    END IF;

    IF v_before.proname = 'touch_updated_at' THEN
      v_trigger_name := 'circles_admin_operators_touch';
      v_trigger_table := 'operators';
      v_trigger_type := 19;
    ELSE
      v_trigger_name := 'circles_admin_audit_immutable';
      v_trigger_table := 'audit';
      v_trigger_type := 58;
    END IF;

    SELECT c.oid INTO v_trigger_relid
      FROM pg_catalog.pg_class AS c
      JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
     WHERE n.nspname = 'circles_admin'
       AND c.relname = v_trigger_table
       AND c.relkind IN ('r', 'p')
     LIMIT 1;

    SELECT count(*) INTO v_count
      FROM pg_catalog.pg_trigger AS t
     WHERE t.tgfoid = v_before.prooid
       AND NOT t.tgisinternal;
    IF v_trigger_relid IS NULL
       OR v_count <> 1
       OR NOT EXISTS (
            SELECT 1
              FROM pg_catalog.pg_trigger AS t
             WHERE t.tgfoid = v_before.prooid
               AND NOT t.tgisinternal
               AND t.tgname = v_trigger_name
               AND t.tgrelid = v_trigger_relid
               AND t.tgtype = v_trigger_type
               AND t.tgenabled = 'O'
               AND t.tgqual IS NULL
               AND t.tgargs = ''::bytea
          ) THEN
      RAISE EXCEPTION 'circles_admin.% helper trigger is no longer wired and enabled as reviewed',
        v_before.proname;
    END IF;
  END LOOP;
END;
$postcheck$;

COMMIT;
