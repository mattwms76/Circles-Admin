-- PREPARED ONLY — not an ORM migration and not a transactional migration.
-- Source reference: /home/ubuntu/circladmin/integration/circles-admin-security-install.sql
-- Immutable baseline SHA-256: db5ba7c69e8b4e403359c8721c2aa7791e0b79c21245d82d2fae37855c5a44e5
-- Saved catalog references: circles-database-readonly-20261027-0949/indexes-rows.json and
-- circles-database-readonly-20261027-0949/constraints-rows.json.
--
-- Validation: the historical isolated PostgreSQL 16.15 concurrent-build rehearsal is
-- retained. The final guard-bearing artifact passed an isolated PostgreSQL 17.11 rehearsal.
-- No live database was accessed.
-- DEPLOYMENT GATE: the current app/admin captured source index contract is 70 indexes.
-- These four additions produce 74 and the existing admin readiness check correctly rejects
-- them as unexpected indexes. Coordinate accepted app/admin schema/backup expectations
-- before any live application. This artifact does not change those source contracts.
--
-- EXECUTION PROTOCOL (mandatory):
--   1. Use the table/schema owner role in a maintenance window that excludes concurrent DDL.
--   2. Keep client autocommit ON. Run the PostgreSQL-major preflight, the two SET commands,
--      and the catalog preflight DO block below
--      as separate top-level commands in one session.
--   3. After the preflight succeeds, run EACH CREATE INDEX CONCURRENTLY command below as its
--      own top-level autocommit command. Do not send this file as one multi-statement string,
--      do not wrap it in BEGIN/COMMIT, and do not use an apply_migration transaction wrapper.
--   4. Only after all four creations report success, optionally run the SQL postcheck.
--
-- The preflight deliberately rejects an existing proposed name or any index whose first key
-- already covers the target child FK column. It uses plain CREATE INDEX CONCURRENTLY, never
-- blind IF NOT EXISTS, so a metadata race fails visibly rather than silently accepting drift.

-- Run this PostgreSQL-major preflight as one standalone top-level statement before every
-- other command in this file and before any CREATE INDEX CONCURRENTLY command.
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

-- Run this as one standalone top-level statement in the same autocommit session.
SET lock_timeout = '5s';

-- Run this as one standalone top-level statement in the same autocommit session.
SET statement_timeout = '10min';

-- Run this entire DO block as one standalone top-level statement before any index DDL.
DO $preflight$
DECLARE
  v_expected record;
  v_current_owner oid;
  v_schema_oid oid;
  v_schema_owner oid;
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

  SELECT n.oid, n.nspowner INTO v_schema_oid, v_schema_owner
    FROM pg_catalog.pg_namespace AS n
   WHERE n.nspname = 'circles_app'
   LIMIT 1;
  IF v_schema_oid IS NULL OR v_schema_owner <> v_current_owner THEN
    RAISE EXCEPTION
      'Current role must be the owner of schema circles_app before concurrent index maintenance';
  END IF;

  SELECT c.oid, c.relkind, c.relowner INTO v_parent
    FROM pg_catalog.pg_class AS c
   WHERE c.relnamespace = v_schema_oid
     AND c.relname = 'users'
   LIMIT 1;
  IF v_parent.oid IS NULL OR v_parent.relkind <> 'r' OR v_parent.relowner <> v_current_owner THEN
    RAISE EXCEPTION
      'circles_app.users must be an ordinary table owned by current_user';
  END IF;

  SELECT a.attnum, a.atttypid, a.atttypmod INTO v_parent_id
    FROM pg_catalog.pg_attribute AS a
   WHERE a.attrelid = v_parent.oid
     AND a.attname = 'id'
     AND a.attnum > 0
     AND NOT a.attisdropped
   LIMIT 1;
  IF v_parent_id.attnum IS NULL THEN
    RAISE EXCEPTION 'circles_app.users.id is absent or dropped';
  END IF;

  FOR v_expected IN
    SELECT *
      FROM (VALUES
        -- child table, child FK column, proposed index, exact FK constraint, ON DELETE code
        ('messages'::name,        'authorId'::name,      'messages_author_idx'::name,
         'messages_authorId_fkey'::name, 'c'::"char"),
        ('comments'::name,        'authorId'::name,      'comments_author_idx'::name,
         'comments_authorId_fkey'::name, 'c'::"char"),
        ('reports'::name,         'reporterId'::name,    'reports_reporter_idx'::name,
         'reports_reporterId_fkey'::name, 'c'::"char"),
        ('moderationCases'::name, 'subjectUserId'::name, 'moderation_cases_subject_user_idx'::name,
         'moderationCases_subjectUserId_fkey'::name, 'n'::"char")
      ) AS expected(child_table, child_column, index_name, constraint_name, delete_action)
  LOOP
    SELECT c.oid, c.relkind, c.relowner INTO v_child
      FROM pg_catalog.pg_class AS c
     WHERE c.relnamespace = v_schema_oid
       AND c.relname = v_expected.child_table
     LIMIT 1;
    IF v_child.oid IS NULL OR v_child.relkind <> 'r' OR v_child.relowner <> v_current_owner THEN
      RAISE EXCEPTION
        'circles_app.% must be an ordinary table owned by current_user', v_expected.child_table;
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
        'circles_app.%.% is absent/dropped or does not exactly match circles_app.users.id type',
        v_expected.child_table, v_expected.child_column;
    END IF;

    -- Match the saved single-column, validated FK to circles_app.users(id), including its
    -- saved DELETE action. No application-table rows are read.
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
        'Expected FK %.% (% -> circles_app.users.id) is missing or drifted',
        v_expected.child_table, v_expected.constraint_name, v_expected.child_column;
    END IF;

    -- The proposed relation name must be completely unused. Do not accept an existing
    -- same-named index, even if it looks close; plain CREATE below is the race-safe arbiter.
    SELECT c.oid, c.relkind, i.indisvalid, i.indisready,
           CASE WHEN c.relkind = 'i' THEN pg_catalog.pg_get_indexdef(c.oid) END AS definition
      INTO v_named
      FROM pg_catalog.pg_class AS c
      LEFT JOIN pg_catalog.pg_index AS i ON i.indexrelid = c.oid
     WHERE c.relnamespace = v_schema_oid
       AND c.relname = v_expected.index_name
     LIMIT 1;
    IF v_named.oid IS NOT NULL THEN
      RAISE EXCEPTION
        'Name circles_app.% is already occupied (kind %, valid %, ready %, definition %); refusing blind reuse',
        v_expected.index_name, v_named.relkind, v_named.indisvalid, v_named.indisready, v_named.definition;
    END IF;

    -- Any first-key child-column index covers this FK lookup. A valid/ready one is redundant;
    -- an invalid/not-ready one is also a stop condition requiring owner review, never auto-drop.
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
        'circles_app.%.% already has a first-key child-column index; refusing redundant or unsafe creation: %',
        v_expected.child_table, v_expected.child_column, v_covering;
    END IF;
  END LOOP;
END;
$preflight$;

-- Run EACH of the following four commands separately, at top level, with autocommit enabled.
-- Do not put any of them in a transaction block or concatenate them into one command string.
CREATE INDEX CONCURRENTLY messages_author_idx
  ON circles_app.messages USING btree ("authorId");

CREATE INDEX CONCURRENTLY comments_author_idx
  ON circles_app.comments USING btree ("authorId");

CREATE INDEX CONCURRENTLY reports_reporter_idx
  ON circles_app.reports USING btree ("reporterId");

CREATE INDEX CONCURRENTLY moderation_cases_subject_user_idx
  ON circles_app."moderationCases" USING btree ("subjectUserId");

-- OPTIONAL POSTCHECK. Run only after all four CREATE commands have individually succeeded.
-- This is metadata-only and verifies all four conventional, nonunique, full btree indexes.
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
   WHERE n.nspname = 'circles_app'
   LIMIT 1;
  IF v_schema_oid IS NULL THEN
    RAISE EXCEPTION 'circles_app schema is absent';
  END IF;

  FOR v_expected IN
    SELECT *
      FROM (VALUES
        ('messages'::name,        'authorId'::name,      'messages_author_idx'::name),
        ('comments'::name,        'authorId'::name,      'comments_author_idx'::name),
        ('reports'::name,         'reporterId'::name,    'reports_reporter_idx'::name),
        ('moderationCases'::name, 'subjectUserId'::name, 'moderation_cases_subject_user_idx'::name)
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
        'Postcheck failed for circles_app.%: expected one valid/ready nonunique full btree index on %',
        v_expected.index_name, v_expected.child_column;
    END IF;
  END LOOP;
END;
$postcheck$;

-- If a CREATE fails or the session disconnects, do NOT casually re-run this file and do NOT
-- auto-drop an invalid index. Have the owner inspect the named relation with the postcheck/
-- catalog, decide whether a valid exact index already exists, and prepare a new reviewed
-- preflight for only the remaining work. Reset session settings separately when finished.
-- RESET lock_timeout;
-- RESET statement_timeout;
