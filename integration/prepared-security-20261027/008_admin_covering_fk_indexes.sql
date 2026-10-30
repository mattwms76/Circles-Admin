-- PREPARED ONLY — not a registered migration and not a transactional migration.
-- This artifact creates no index unless a database owner separately approves its exact hash,
-- fresh catalog preflight, measured workload case, backup/readiness coordination, and the
-- per-command autocommit execution protocol below. It must never be sent through
-- apply_migration, an ORM migration runner, psql --single-transaction, or a multi-statement API.
--
-- Immutable installed baseline: integration/circles-admin-security-install.sql
-- SHA-256: db5ba7c69e8b4e403359c8721c2aa7791e0b79c21245d82d2fae37855c5a44e5
--
-- Scope: three historical advisor candidates in the circles_admin control plane only:
--   entity_state.updated_by -> operators(id), ON DELETE RESTRICT
--   report_reviews.reviewer_operator_id -> operators(id), ON DELETE RESTRICT
--   settings.updated_by -> operators(id), ON DELETE SET NULL
-- The 27 October capture did not establish cardinality, selectivity, write cost, or a workload
-- benefit. This file is a guarded proposal, not a performance claim and not a deployment plan.
--
-- EXECUTION PROTOCOL (mandatory after separate approval):
--   1. Use the current owner of schema circles_admin and every table below in a maintenance
--      window that excludes concurrent DDL.
--   2. Keep autocommit ON. Run the version guard, each SET, and the preflight DO block as
--      separate top-level commands in one owner session.
--   3. Run each CREATE INDEX CONCURRENTLY below as its own top-level autocommit command.
--   4. Run the metadata-only postcheck only after all three individual CREATE commands succeed.
-- A name collision, any valid/invalid first-key coverage, or any shape/owner drift is a stop
-- condition. Do not use IF NOT EXISTS, silently reuse an index, or automatically drop one.

-- Run this PostgreSQL-major preflight as one standalone top-level statement first.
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

-- Run each SET as a standalone top-level statement in the same autocommit session.
SET lock_timeout = '5s';
SET statement_timeout = '10min';

-- Run this DO block as one standalone top-level statement before index DDL.
DO $preflight$
DECLARE
  v_expected record;
  v_current_owner oid;
  v_schema record;
  v_parent record;
  v_parent_id record;
  v_child record;
  v_child_column record;
  v_named record;
  v_covering text;
BEGIN
  SELECT r.oid INTO v_current_owner
    FROM pg_catalog.pg_roles AS r
   WHERE r.rolname = current_user
   LIMIT 1;
  IF v_current_owner IS NULL THEN
    RAISE EXCEPTION 'Current role metadata is unavailable';
  END IF;

  SELECT n.oid, n.nspowner INTO v_schema
    FROM pg_catalog.pg_namespace AS n
   WHERE n.nspname = 'circles_admin'
   LIMIT 1;
  IF v_schema.oid IS NULL OR v_schema.nspowner <> v_current_owner THEN
    RAISE EXCEPTION
      'Current role must own schema circles_admin before concurrent index maintenance';
  END IF;

  SELECT c.oid, c.relkind, c.relowner INTO v_parent
    FROM pg_catalog.pg_class AS c
   WHERE c.relnamespace = v_schema.oid
     AND c.relname = 'operators'
   LIMIT 1;
  IF v_parent.oid IS NULL OR v_parent.relkind <> 'r' OR v_parent.relowner <> v_current_owner THEN
    RAISE EXCEPTION 'circles_admin.operators must be an ordinary table owned by current_user';
  END IF;

  SELECT a.attnum, a.atttypid, a.atttypmod INTO v_parent_id
    FROM pg_catalog.pg_attribute AS a
   WHERE a.attrelid = v_parent.oid
     AND a.attname = 'id'
     AND a.attnum > 0
     AND NOT a.attisdropped
   LIMIT 1;
  IF v_parent_id.attnum IS NULL THEN
    RAISE EXCEPTION 'circles_admin.operators.id is absent or dropped';
  END IF;

  FOR v_expected IN
    SELECT *
      FROM (VALUES
        ('entity_state'::name, 'updated_by'::name,
         'circles_admin_entity_state_updated_by_idx'::name,
         'entity_state_updated_by_fkey'::name, 'r'::"char"),
        ('report_reviews'::name, 'reviewer_operator_id'::name,
         'circles_admin_report_reviews_reviewer_operator_idx'::name,
         'report_reviews_reviewer_operator_id_fkey'::name, 'r'::"char"),
        ('settings'::name, 'updated_by'::name,
         'circles_admin_settings_updated_by_idx'::name,
         'settings_updated_by_fkey'::name, 'n'::"char")
      ) AS expected(child_table, child_column, index_name, constraint_name, delete_action)
  LOOP
    SELECT c.oid, c.relkind, c.relowner INTO v_child
      FROM pg_catalog.pg_class AS c
     WHERE c.relnamespace = v_schema.oid
       AND c.relname = v_expected.child_table
     LIMIT 1;
    IF v_child.oid IS NULL OR v_child.relkind <> 'r' OR v_child.relowner <> v_current_owner THEN
      RAISE EXCEPTION
        'circles_admin.% must be an ordinary table owned by current_user', v_expected.child_table;
    END IF;

    SELECT a.attnum, a.atttypid, a.atttypmod INTO v_child_column
      FROM pg_catalog.pg_attribute AS a
     WHERE a.attrelid = v_child.oid
       AND a.attname = v_expected.child_column
       AND a.attnum > 0
       AND NOT a.attisdropped
     LIMIT 1;
    IF v_child_column.attnum IS NULL
       OR v_child_column.atttypid <> v_parent_id.atttypid
       OR v_child_column.atttypmod <> v_parent_id.atttypmod THEN
      RAISE EXCEPTION
        'circles_admin.%.% is absent/dropped or does not exactly match circles_admin.operators.id type',
        v_expected.child_table, v_expected.child_column;
    END IF;

    IF NOT EXISTS (
      SELECT 1
        FROM pg_catalog.pg_constraint AS fk
       WHERE fk.conname = v_expected.constraint_name
         AND fk.contype = 'f'
         AND fk.convalidated
         AND NOT fk.condeferrable
         AND NOT fk.condeferred
         AND fk.conrelid = v_child.oid
         AND fk.confrelid = v_parent.oid
         AND fk.conkey = ARRAY[v_child_column.attnum]::smallint[]
         AND fk.confkey = ARRAY[v_parent_id.attnum]::smallint[]
         AND fk.confupdtype = 'a'::"char"
         AND fk.confdeltype = v_expected.delete_action
         AND fk.confmatchtype = 's'::"char"
    ) THEN
      RAISE EXCEPTION
        'Expected FK %.% (% -> circles_admin.operators.id) is missing or drifted',
        v_expected.child_table, v_expected.constraint_name, v_expected.child_column;
    END IF;

    SELECT c.oid, c.relkind, i.indisvalid, i.indisready,
           CASE WHEN c.relkind = 'i' THEN pg_catalog.pg_get_indexdef(c.oid) END AS definition
      INTO v_named
      FROM pg_catalog.pg_class AS c
      LEFT JOIN pg_catalog.pg_index AS i ON i.indexrelid = c.oid
     WHERE c.relnamespace = v_schema.oid
       AND c.relname = v_expected.index_name
     LIMIT 1;
    IF v_named.oid IS NOT NULL THEN
      RAISE EXCEPTION
        'Name circles_admin.% is already occupied (kind %, valid %, ready %, definition %); refusing blind reuse',
        v_expected.index_name, v_named.relkind, v_named.indisvalid, v_named.indisready, v_named.definition;
    END IF;

    SELECT string_agg(
             pg_catalog.format('%I [valid=%s ready=%s] %s', idx.relname,
                               ix.indisvalid, ix.indisready, pg_catalog.pg_get_indexdef(idx.oid)),
             E'\n' ORDER BY idx.relname
           ) INTO v_covering
      FROM pg_catalog.pg_index AS ix
      JOIN pg_catalog.pg_class AS idx ON idx.oid = ix.indexrelid
     WHERE ix.indrelid = v_child.oid
       AND ix.indnkeyatts >= 1
       AND ix.indkey[0] = v_child_column.attnum;
    IF v_covering IS NOT NULL THEN
      RAISE EXCEPTION
        'circles_admin.%.% already has a first-key child-column index; refusing redundant or unsafe creation: %',
        v_expected.child_table, v_expected.child_column, v_covering;
    END IF;
  END LOOP;
END;
$preflight$;

-- Run EACH command separately at top level with autocommit enabled.
CREATE INDEX CONCURRENTLY circles_admin_entity_state_updated_by_idx
  ON circles_admin.entity_state USING btree (updated_by);

CREATE INDEX CONCURRENTLY circles_admin_report_reviews_reviewer_operator_idx
  ON circles_admin.report_reviews USING btree (reviewer_operator_id);

CREATE INDEX CONCURRENTLY circles_admin_settings_updated_by_idx
  ON circles_admin.settings USING btree (updated_by);

-- OPTIONAL POSTCHECK. Run only after every individual CREATE reports success.
DO $postcheck$
DECLARE
  v_expected record;
  v_schema_oid oid;
  v_child_oid oid;
  v_child_attnum smallint;
  v_index record;
BEGIN
  SELECT n.oid INTO v_schema_oid
    FROM pg_catalog.pg_namespace AS n
   WHERE n.nspname = 'circles_admin'
   LIMIT 1;
  IF v_schema_oid IS NULL THEN
    RAISE EXCEPTION 'circles_admin schema is absent';
  END IF;

  FOR v_expected IN
    SELECT *
      FROM (VALUES
        ('entity_state'::name, 'updated_by'::name, 'circles_admin_entity_state_updated_by_idx'::name),
        ('report_reviews'::name, 'reviewer_operator_id'::name,
         'circles_admin_report_reviews_reviewer_operator_idx'::name),
        ('settings'::name, 'updated_by'::name, 'circles_admin_settings_updated_by_idx'::name)
      ) AS expected(child_table, child_column, index_name)
  LOOP
    SELECT c.oid INTO v_child_oid
      FROM pg_catalog.pg_class AS c
     WHERE c.relnamespace = v_schema_oid
       AND c.relname = v_expected.child_table
       AND c.relkind = 'r'
     LIMIT 1;
    SELECT a.attnum INTO v_child_attnum
      FROM pg_catalog.pg_attribute AS a
     WHERE a.attrelid = v_child_oid
       AND a.attname = v_expected.child_column
       AND a.attnum > 0
       AND NOT a.attisdropped
     LIMIT 1;

    SELECT idx.oid, idx.relowner, am.amname, ix.indrelid, ix.indisunique,
           ix.indisvalid, ix.indisready, ix.indpred, ix.indexprs,
           ix.indnkeyatts, ix.indnatts, ix.indkey
      INTO v_index
      FROM pg_catalog.pg_class AS idx
      JOIN pg_catalog.pg_index AS ix ON ix.indexrelid = idx.oid
      JOIN pg_catalog.pg_am AS am ON am.oid = idx.relam
     WHERE idx.relnamespace = v_schema_oid
       AND idx.relname = v_expected.index_name
     LIMIT 1;

    IF v_child_oid IS NULL OR v_child_attnum IS NULL
       OR v_index.oid IS NULL
       OR v_index.relowner <> (SELECT r.oid FROM pg_catalog.pg_roles AS r WHERE r.rolname = current_user LIMIT 1)
       OR v_index.amname <> 'btree'
       OR v_index.indrelid <> v_child_oid
       OR v_index.indisunique
       OR NOT v_index.indisvalid
       OR NOT v_index.indisready
       OR v_index.indpred IS NOT NULL
       OR v_index.indexprs IS NOT NULL
       OR v_index.indnkeyatts <> 1
       OR v_index.indnatts <> 1
       OR v_index.indkey[0] <> v_child_attnum THEN
      RAISE EXCEPTION
        'Postcheck failed for circles_admin.%: expected one valid/ready nonunique full btree index on %',
        v_expected.index_name, v_expected.child_column;
    END IF;
  END LOOP;
END;
$postcheck$;

-- If any CREATE fails or disconnects, do not casually rerun this file and do not auto-drop an
-- invalid object. The current owner must inspect the exact named catalog object and prepare a
-- new approved preflight for only the remaining work. Reset timeouts separately when finished.
-- RESET lock_timeout;
-- RESET statement_timeout;
