-- PREPARED ONLY — not a registered migration and not a transactional migration.
-- This artifact is deliberately separate from the circles_admin and circles_app proposals.
-- It requires the private-schema/service owner to confirm the current parent relation, consumer
-- contract, workload evidence, exact payload hash, rollback plan, and maintenance window before
-- any use. It must never be executed by the panel runtime, a client credential, apply_migration,
-- an ORM migration runner, psql --single-transaction, or a multi-statement API.
--
-- Immutable installed baseline: integration/circles-admin-security-install.sql
-- SHA-256: db5ba7c69e8b4e403359c8721c2aa7791e0b79c21245d82d2fae37855c5a44e5
--
-- Captured advisor shape only: private.store_transactions.user_id references private.profiles(id)
-- through store_transactions_user_id_fkey with ON DELETE CASCADE. The capture is not a current
-- catalog proof. This guard refuses execution unless the owner confirms that exact current shape;
-- it does not read application rows, validate historical data, alter RLS/ACLs, or claim a benefit.
--
-- EXECUTION PROTOCOL (mandatory after separate private-owner approval):
--   1. Use the current owner of schema private and both relations in a maintenance window that
--      excludes concurrent DDL.
--   2. Keep autocommit ON. Run the version guard, each SET, and the preflight DO block as
--      separate top-level commands in one owner session.
--   3. Run the one CREATE INDEX CONCURRENTLY as its own top-level autocommit command.
--   4. Run the metadata-only postcheck only after that CREATE command succeeds.
-- Any name collision, valid/invalid first-key coverage, or owner/shape drift is a stop condition.
-- Do not use IF NOT EXISTS, silently reuse an index, or automatically drop an invalid object.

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
   WHERE n.nspname = 'private'
   LIMIT 1;
  IF v_schema.oid IS NULL OR v_schema.nspowner <> v_current_owner THEN
    RAISE EXCEPTION
      'Current role must own schema private before concurrent index maintenance';
  END IF;

  SELECT c.oid, c.relkind, c.relowner INTO v_parent
    FROM pg_catalog.pg_class AS c
   WHERE c.relnamespace = v_schema.oid
     AND c.relname = 'profiles'
   LIMIT 1;
  IF v_parent.oid IS NULL OR v_parent.relkind <> 'r' OR v_parent.relowner <> v_current_owner THEN
    RAISE EXCEPTION 'private.profiles must be an ordinary table owned by current_user';
  END IF;

  SELECT c.oid, c.relkind, c.relowner INTO v_child
    FROM pg_catalog.pg_class AS c
   WHERE c.relnamespace = v_schema.oid
     AND c.relname = 'store_transactions'
   LIMIT 1;
  IF v_child.oid IS NULL OR v_child.relkind <> 'r' OR v_child.relowner <> v_current_owner THEN
    RAISE EXCEPTION 'private.store_transactions must be an ordinary table owned by current_user';
  END IF;

  SELECT a.attnum, a.atttypid, a.atttypmod INTO v_parent_id
    FROM pg_catalog.pg_attribute AS a
   WHERE a.attrelid = v_parent.oid
     AND a.attname = 'id'
     AND a.attnum > 0
     AND NOT a.attisdropped
   LIMIT 1;
  SELECT a.attnum, a.atttypid, a.atttypmod INTO v_child_column
    FROM pg_catalog.pg_attribute AS a
   WHERE a.attrelid = v_child.oid
     AND a.attname = 'user_id'
     AND a.attnum > 0
     AND NOT a.attisdropped
   LIMIT 1;
  IF v_parent_id.attnum IS NULL OR v_child_column.attnum IS NULL
     OR v_child_column.atttypid <> v_parent_id.atttypid
     OR v_child_column.atttypmod <> v_parent_id.atttypmod THEN
    RAISE EXCEPTION
      'private.store_transactions.user_id or private.profiles.id is absent/dropped or types differ';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_catalog.pg_constraint AS fk
     WHERE fk.conname = 'store_transactions_user_id_fkey'
       AND fk.contype = 'f'
       AND fk.convalidated
       AND NOT fk.condeferrable
       AND NOT fk.condeferred
       AND fk.conrelid = v_child.oid
       AND fk.confrelid = v_parent.oid
       AND fk.conkey = ARRAY[v_child_column.attnum]::smallint[]
       AND fk.confkey = ARRAY[v_parent_id.attnum]::smallint[]
       AND fk.confupdtype = 'a'::"char"
       AND fk.confdeltype = 'c'::"char"
       AND fk.confmatchtype = 's'::"char"
  ) THEN
    RAISE EXCEPTION
      'Expected FK private.store_transactions.store_transactions_user_id_fkey (user_id -> profiles.id, CASCADE) is missing or drifted';
  END IF;

  SELECT c.oid, c.relkind, i.indisvalid, i.indisready,
         CASE WHEN c.relkind = 'i' THEN pg_catalog.pg_get_indexdef(c.oid) END AS definition
    INTO v_named
    FROM pg_catalog.pg_class AS c
    LEFT JOIN pg_catalog.pg_index AS i ON i.indexrelid = c.oid
   WHERE c.relnamespace = v_schema.oid
     AND c.relname = 'private_store_transactions_user_idx'
   LIMIT 1;
  IF v_named.oid IS NOT NULL THEN
    RAISE EXCEPTION
      'Name private.private_store_transactions_user_idx is already occupied (kind %, valid %, ready %, definition %); refusing blind reuse',
      v_named.relkind, v_named.indisvalid, v_named.indisready, v_named.definition;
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
      'private.store_transactions.user_id already has a first-key child-column index; refusing redundant or unsafe creation: %',
      v_covering;
  END IF;
END;
$preflight$;

-- Run this ONE command separately at top level with autocommit enabled.
CREATE INDEX CONCURRENTLY private_store_transactions_user_idx
  ON private.store_transactions USING btree (user_id);

-- OPTIONAL POSTCHECK. Run only after the individual CREATE reports success.
DO $postcheck$
DECLARE
  v_schema_oid oid;
  v_child_oid oid;
  v_child_attnum smallint;
  v_index record;
BEGIN
  SELECT n.oid INTO v_schema_oid
    FROM pg_catalog.pg_namespace AS n
   WHERE n.nspname = 'private'
   LIMIT 1;
  SELECT c.oid INTO v_child_oid
    FROM pg_catalog.pg_class AS c
   WHERE c.relnamespace = v_schema_oid
     AND c.relname = 'store_transactions'
     AND c.relkind = 'r'
   LIMIT 1;
  SELECT a.attnum INTO v_child_attnum
    FROM pg_catalog.pg_attribute AS a
   WHERE a.attrelid = v_child_oid
     AND a.attname = 'user_id'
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
     AND idx.relname = 'private_store_transactions_user_idx'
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
      'Postcheck failed for private.private_store_transactions_user_idx: expected one valid/ready nonunique full btree index on user_id';
  END IF;
END;
$postcheck$;

-- If creation fails or the session disconnects, inspect the exact named object with the current
-- private-schema owner and prepare a new approved recovery/preflight. Do not rerun blindly or
-- auto-drop an invalid index. Reset timeouts separately when finished.
-- RESET lock_timeout;
-- RESET statement_timeout;
