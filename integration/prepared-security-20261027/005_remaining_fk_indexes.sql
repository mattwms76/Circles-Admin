-- PREPARED ONLY — not an ORM migration and not a transactional migration.
-- This file is outside registered/auto-run migration directories. It was not applied.
--
-- Immutable installed baseline: integration/circles-admin-security-install.sql
-- SHA-256: db5ba7c69e8b4e403359c8721c2aa7791e0b79c21245d82d2fae37855c5a44e5
-- Fresh catalog reference: /home/ubuntu/audits/circles-security-20261027-1105/
-- evidence/db-mcp-constraints-rows.json and db-mcp-indexes-rows.json.
--
-- Scope: only the selected-model circles_app.circles."pinnedPostId" child-side
-- FK. The saved FK is named circles_home_pinned_post_id_fkey, references
-- circles_app.posts(id), is NOT VALID, uses ON UPDATE NO ACTION / ON DELETE SET
-- NULL, and must remain exactly that shape. This file does not validate the FK,
-- inspect application rows, change RLS/ACLs, or change any constraint.
--
-- The other remaining advisor candidates are deliberately not DDL in this file:
-- circles_admin.entity_state.updated_by, circles_admin.report_reviews.
-- reviewer_operator_id, circles_admin.settings.updated_by, and
-- private.store_transactions.user_id. See docs/security-fk-indexes-20261027.md.
--
-- Successor-only contract: the existing 002 draft has four selected-app indexes.
-- If both reviewed drafts succeed, the selected app contract is 70 -> 75 indexes.
-- The installed snapshot, mappings, readiness, and backup contracts remain at 70
-- and MUST NOT be edited or treated as updated by this prepared artifact.
--
-- EXECUTION PROTOCOL (mandatory):
--   1. Use the owner of schema circles_app and the two involved tables during a
--      maintenance window that excludes concurrent DDL.
--   2. Keep client autocommit ON. Run each statement below as its own top-level
--      statement in ONE session. Do not use BEGIN/COMMIT, an apply_migration
--      wrapper, psql --single-transaction, or a whole-file multi-statement API.
--   3. Run both SET commands, then the preflight DO block. Only when it succeeds,
--      run the single CREATE INDEX CONCURRENTLY command as its own top-level,
--      autocommit command. Then run the optional metadata-only postcheck.
--   4. If creation fails or the session disconnects, inspect the exact named
--      catalog object. Do not blindly rerun, use IF NOT EXISTS, or auto-drop an
--      invalid index; prepare a new owner-reviewed recovery/preflight instead.
--
-- Run this PostgreSQL-major preflight as one standalone top-level statement before every
-- other command in this file and before the CREATE INDEX CONCURRENTLY command.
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

-- Run as one standalone top-level statement in the same autocommit session.
SET lock_timeout = '5s';

-- Run as one standalone top-level statement in the same autocommit session.
SET statement_timeout = '10min';

-- Run this entire DO block as one standalone top-level statement before index DDL.
DO $preflight$
DECLARE
  v_current_owner oid;
  v_schema record;
  v_child record;
  v_parent record;
  v_child_column record;
  v_parent_id record;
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
   WHERE n.nspname = 'circles_app'
   LIMIT 1;
  IF v_schema.oid IS NULL OR v_schema.nspowner <> v_current_owner THEN
    RAISE EXCEPTION
      'Current role must be the owner of schema circles_app before concurrent index maintenance';
  END IF;

  SELECT c.oid, c.relkind, c.relowner INTO v_child
    FROM pg_catalog.pg_class AS c
   WHERE c.relnamespace = v_schema.oid
     AND c.relname = 'circles'
   LIMIT 1;
  IF v_child.oid IS NULL OR v_child.relkind <> 'r' OR v_child.relowner <> v_current_owner THEN
    RAISE EXCEPTION
      'circles_app.circles must be an ordinary table owned by current_user';
  END IF;

  SELECT c.oid, c.relkind, c.relowner INTO v_parent
    FROM pg_catalog.pg_class AS c
   WHERE c.relnamespace = v_schema.oid
     AND c.relname = 'posts'
   LIMIT 1;
  IF v_parent.oid IS NULL OR v_parent.relkind <> 'r' OR v_parent.relowner <> v_current_owner THEN
    RAISE EXCEPTION
      'circles_app.posts must be an ordinary table owned by current_user';
  END IF;

  SELECT a.attnum, a.atttypid, a.atttypmod INTO v_child_column
    FROM pg_catalog.pg_attribute AS a
   WHERE a.attrelid = v_child.oid
     AND a.attname = 'pinnedPostId'
     AND a.attnum > 0
     AND NOT a.attisdropped
   LIMIT 1;
  SELECT a.attnum, a.atttypid, a.atttypmod INTO v_parent_id
    FROM pg_catalog.pg_attribute AS a
   WHERE a.attrelid = v_parent.oid
     AND a.attname = 'id'
     AND a.attnum > 0
     AND NOT a.attisdropped
   LIMIT 1;
  IF v_child_column.attnum IS NULL
     OR v_parent_id.attnum IS NULL
     OR v_child_column.atttypid <> v_parent_id.atttypid
     OR v_child_column.atttypmod <> v_parent_id.atttypmod THEN
    RAISE EXCEPTION
      'circles_app.circles."pinnedPostId" or circles_app.posts.id is absent/dropped or types differ';
  END IF;

  -- The fresh catalog's FK is deliberately NOT VALID. This is a shape guard only;
  -- it does not certify historical rows and does not run VALIDATE CONSTRAINT.
  IF NOT EXISTS (
    SELECT 1
      FROM pg_catalog.pg_constraint AS fk
     WHERE fk.conname = 'circles_home_pinned_post_id_fkey'
       AND fk.contype = 'f'
       AND NOT fk.convalidated
       AND NOT fk.condeferrable
       AND NOT fk.condeferred
       AND fk.conrelid = v_child.oid
       AND fk.confrelid = v_parent.oid
       AND fk.conkey = ARRAY[v_child_column.attnum]::smallint[]
       AND fk.confkey = ARRAY[v_parent_id.attnum]::smallint[]
       AND fk.confupdtype = 'a'::"char"
       AND fk.confdeltype = 'n'::"char"
       AND fk.confmatchtype = 's'::"char"
  ) THEN
    RAISE EXCEPTION
      'Expected NOT VALID FK circles_app.circles.circles_home_pinned_post_id_fkey ("pinnedPostId" -> posts.id, SET NULL) is missing or drifted';
  END IF;

  -- Reject every namespace collision, including an invalid or wrong-shape index.
  -- Plain CREATE below remains the race-safe arbiter; do not replace it with IF NOT EXISTS.
  SELECT c.oid, c.relkind, i.indisvalid, i.indisready,
         CASE WHEN c.relkind = 'i' THEN pg_catalog.pg_get_indexdef(c.oid) END AS definition
    INTO v_named
    FROM pg_catalog.pg_class AS c
    LEFT JOIN pg_catalog.pg_index AS i ON i.indexrelid = c.oid
   WHERE c.relnamespace = v_schema.oid
     AND c.relname = 'circles_home_pinned_post_idx'
   LIMIT 1;
  IF v_named.oid IS NOT NULL THEN
    RAISE EXCEPTION
      'Name circles_app.circles_home_pinned_post_idx is already occupied (kind %, valid %, ready %, definition %); refusing blind reuse',
      v_named.relkind, v_named.indisvalid, v_named.indisready, v_named.definition;
  END IF;

  -- A first-key child-column index covers the FK lookup. Both a valid/ready and
  -- invalid/not-ready match are stop conditions: neither is silently reused or dropped.
  SELECT string_agg(
           pg_catalog.format('%I [valid=%s ready=%s] %s', idx.relname,
                             ix.indisvalid, ix.indisready,
                             pg_catalog.pg_get_indexdef(idx.oid)),
           E'\n' ORDER BY idx.relname
         ) INTO v_covering
    FROM pg_catalog.pg_index AS ix
    JOIN pg_catalog.pg_class AS idx ON idx.oid = ix.indexrelid
   WHERE ix.indrelid = v_child.oid
     AND ix.indnkeyatts >= 1
     AND ix.indkey[0] = v_child_column.attnum;
  IF v_covering IS NOT NULL THEN
    RAISE EXCEPTION
      'circles_app.circles."pinnedPostId" already has a first-key child-column index; refusing redundant or unsafe creation: %',
      v_covering;
  END IF;
END;
$preflight$;

-- Run this ONE command separately at top level with autocommit enabled.
-- Never place CREATE INDEX CONCURRENTLY inside a transaction or DO block.
CREATE INDEX CONCURRENTLY "circles_home_pinned_post_idx"
  ON "circles_app"."circles" USING btree ("pinnedPostId");

-- OPTIONAL POSTCHECK. Run only after the individual CREATE reports success.
-- It reads catalog metadata only and requires one valid/ready, nonunique, full btree index.
DO $postcheck$
DECLARE
  v_schema_oid oid;
  v_child_oid oid;
  v_child_attnum smallint;
  v_index record;
BEGIN
  SELECT n.oid INTO v_schema_oid
    FROM pg_catalog.pg_namespace AS n
   WHERE n.nspname = 'circles_app'
   LIMIT 1;
  SELECT c.oid INTO v_child_oid
    FROM pg_catalog.pg_class AS c
   WHERE c.relnamespace = v_schema_oid
     AND c.relname = 'circles'
     AND c.relkind = 'r'
   LIMIT 1;
  SELECT a.attnum INTO v_child_attnum
    FROM pg_catalog.pg_attribute AS a
   WHERE a.attrelid = v_child_oid
     AND a.attname = 'pinnedPostId'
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
     AND idx.relname = 'circles_home_pinned_post_idx'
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
      'Postcheck failed for circles_app.circles_home_pinned_post_idx: expected one valid/ready nonunique full btree index on "pinnedPostId"';
  END IF;
END;
$postcheck$;

-- If the approved session is finished, reset the same-session timeouts separately.
-- RESET lock_timeout;
-- RESET statement_timeout;
