-- PREPARED ONLY / NOT APPLIED.
--
-- DB-OPS-04 successor: validate exactly eleven accepted circles_app constraints that
-- were observed as NOT VALID in the 2026-10-27 read-only catalog evidence. This is
-- not an auto-run migration and must not be executed without a separately approved
-- exact production payload, current owner/catalog review, privacy-scoped historical
-- data approval, and the app/schema-readiness successor contract.
--
-- Immutable installer (not modified by this artifact):
-- integration/circles-admin-security-install.sql
-- SHA-256: db5ba7c69e8b4e403359c8721c2aa7791e0b79c21245d82d2fae37855c5a44e5
--
-- Scope: this transaction performs no application-row SELECT, INSERT, UPDATE, DELETE,
-- repair, privilege, role, grant, policy, column, FK, or schema change. Its only
-- intended durable change is convalidated=false -> true for the eleven enumerated
-- constraints below. A current historical-data validation failure aborts the whole
-- transaction; it is not repaired or bypassed here.
--
-- PostgreSQL 17 definition fingerprints are md5(pg_get_constraintdef(oid,false)) for
-- the saved NOT VALID representation. They deliberately fail closed on a deparser or
-- definition difference and are not a substitute for a fresh production catalog check.
BEGIN;
-- Execution is approved only for PostgreSQL 17.x. This must run before every
-- persistent VALIDATE CONSTRAINT statement in this prepared-only transaction.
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

-- VALIDATE CONSTRAINT takes SHARE UPDATE EXCLUSIVE itself. Acquiring that same mode
-- for the complete ordered set prevents concurrent DDL from invalidating the guarded
-- catalog between preflight and postcondition while allowing ordinary DML.
LOCK TABLE ONLY circles_app.circles IN SHARE UPDATE EXCLUSIVE MODE;
LOCK TABLE ONLY circles_app.conversations IN SHARE UPDATE EXCLUSIVE MODE;
LOCK TABLE ONLY circles_app.follows IN SHARE UPDATE EXCLUSIVE MODE;
LOCK TABLE ONLY circles_app.messages IN SHARE UPDATE EXCLUSIVE MODE;
LOCK TABLE ONLY circles_app.profiles IN SHARE UPDATE EXCLUSIVE MODE;

CREATE TEMPORARY TABLE circles_security_constraint_expected (
  table_name name NOT NULL,
  constraint_name name NOT NULL UNIQUE,
  constraint_type "char" NOT NULL,
  definition_md5 text NOT NULL,
  connoinherit boolean NOT NULL,
  is_fk boolean NOT NULL DEFAULT false
) ON COMMIT DROP;

INSERT INTO circles_security_constraint_expected
  (table_name, constraint_name, constraint_type, definition_md5, connoinherit, is_fk)
VALUES
  ('circles',       'circles_home_pinned_post_id_fkey',       'f', '76b9838b9e1e877d6498ae586818f8c9', true,  true),
  ('circles',       'circles_home_pinned_post_id_positive_check', 'c', 'dc4796a140f0e097c7f3cc078871defb', false, false),
  ('circles',       'circles_home_rules_check',                'c', 'e1a196894b5156a9d4c9ee5b7c0d49e0', false, false),
  ('circles',       'circles_home_welcome_message_check',      'c', '1b57264d5f43d44235845ff988520e40', false, false),
  ('conversations', 'conversations_kind_target_check',         'c', '2f06cdcff16dc2ef422cdb58c5fa193e', false, false),
  ('follows',       'follows_not_self_check',                  'c', '27942099b6d704698ebe446ac09039be', false, false),
  ('messages',      'messages_client_message_id_check',        'c', '33638f35e345e6736befea1669849297', false, false),
  ('messages',      'messages_content_check',                  'c', '8ed0927b6c466ecb3cd5d125b1129fe7', false, false),
  ('profiles',      'profiles_onboarding_completion_check',    'c', '65386ca15436b144a4c6fb29b4f2c0dd', false, false),
  ('profiles',      'profiles_onboarding_interests_check',     'c', '43e5c231a2f0a00e06ebef237908ca67', false, false),
  ('profiles',      'profiles_onboarding_step_check',          'c', 'd134dc4ca7cb906ac0d2a2a1e6b54ef5', false, false);

CREATE TEMPORARY TABLE circles_security_constraint_before (
  constraint_oid oid PRIMARY KEY,
  relation_oid oid NOT NULL,
  constraint_name name NOT NULL UNIQUE,
  constraint_type "char" NOT NULL,
  definition_without_not_valid_md5 text NOT NULL,
  condeferrable boolean NOT NULL,
  condeferred boolean NOT NULL,
  conislocal boolean NOT NULL,
  coninhcount integer NOT NULL,
  connoinherit boolean NOT NULL,
  conparentid oid NOT NULL,
  confrelid oid NOT NULL,
  confupdtype "char" NOT NULL,
  confdeltype "char" NOT NULL,
  confmatchtype "char" NOT NULL
) ON COMMIT DROP;

DO $preflight$
DECLARE
  v_current_owner oid;
  v_expected record;
  v_relation record;
  v_constraint record;
  v_named_count integer;
  v_child_columns name[];
  v_parent_columns name[];
BEGIN
  SELECT r.oid
    INTO v_current_owner
    FROM pg_catalog.pg_roles AS r
   WHERE r.rolname = current_user
   LIMIT 1;
  IF v_current_owner IS NULL THEN
    RAISE EXCEPTION 'constraint validation current role metadata is unavailable';
  END IF;

  -- An unexpected same-named constraint on a different relation is a collision, not a
  -- harmless extra. Only the saved eleven names may participate in this successor.
  SELECT count(*)
    INTO v_named_count
    FROM pg_catalog.pg_constraint AS con
    JOIN pg_catalog.pg_namespace AS n ON n.oid = con.connamespace
   WHERE n.nspname = 'circles_app'
     AND con.conname IN (
       SELECT e.constraint_name FROM circles_security_constraint_expected AS e
     );
  IF v_named_count <> 11 THEN
    RAISE EXCEPTION
      'constraint validation target identity guard found % named constraints, expected exactly 11',
      v_named_count;
  END IF;

  FOR v_expected IN
    SELECT *
      FROM circles_security_constraint_expected
     ORDER BY table_name, constraint_name
  LOOP
    SELECT c.oid, c.relkind, c.relowner
      INTO v_relation
      FROM pg_catalog.pg_class AS c
      JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
     WHERE n.nspname = 'circles_app'
       AND c.relname = v_expected.table_name
     LIMIT 1;
    IF NOT FOUND
       OR v_relation.relkind <> 'r'
       OR v_relation.relowner <> v_current_owner THEN
      RAISE EXCEPTION
        'circles_app.% must be an ordinary table owned by current_user before constraint validation',
        v_expected.table_name;
    END IF;

    SELECT con.oid,
           con.conrelid,
           con.contype,
           con.convalidated,
           con.condeferrable,
           con.condeferred,
           con.conislocal,
           con.coninhcount,
           con.connoinherit,
           con.conparentid,
           con.confrelid,
           con.confupdtype,
           con.confdeltype,
           con.confmatchtype,
           pg_catalog.md5(pg_catalog.pg_get_constraintdef(con.oid, false)) AS definition_md5
      INTO v_constraint
      FROM pg_catalog.pg_constraint AS con
      JOIN pg_catalog.pg_class AS c ON c.oid = con.conrelid
      JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
     WHERE n.nspname = 'circles_app'
       AND c.relname = v_expected.table_name
       AND con.conname = v_expected.constraint_name
     LIMIT 1;

    IF NOT FOUND
       OR v_constraint.conrelid <> v_relation.oid
       OR v_constraint.contype <> v_expected.constraint_type
       OR v_constraint.convalidated
       OR v_constraint.condeferrable
       OR v_constraint.condeferred
       OR NOT v_constraint.conislocal
       OR v_constraint.coninhcount <> 0
       OR v_constraint.connoinherit <> v_expected.connoinherit
       OR v_constraint.conparentid <> 0
       OR v_constraint.definition_md5 <> v_expected.definition_md5 THEN
      RAISE EXCEPTION
        'constraint validation identity/definition guard failed for circles_app.%.%',
        v_expected.table_name, v_expected.constraint_name;
    END IF;

    IF v_expected.is_fk THEN
      SELECT COALESCE(array_agg(a.attname ORDER BY key_part.ordinality), ARRAY[]::name[])
        INTO v_child_columns
        FROM unnest((SELECT con.conkey FROM pg_catalog.pg_constraint AS con WHERE con.oid = v_constraint.oid))
             WITH ORDINALITY AS key_part(attnum, ordinality)
        JOIN pg_catalog.pg_attribute AS a
          ON a.attrelid = v_constraint.conrelid
         AND a.attnum = key_part.attnum;
      SELECT COALESCE(array_agg(a.attname ORDER BY key_part.ordinality), ARRAY[]::name[])
        INTO v_parent_columns
        FROM unnest((SELECT con.confkey FROM pg_catalog.pg_constraint AS con WHERE con.oid = v_constraint.oid))
             WITH ORDINALITY AS key_part(attnum, ordinality)
        JOIN pg_catalog.pg_attribute AS a
          ON a.attrelid = v_constraint.confrelid
         AND a.attnum = key_part.attnum;
      IF v_constraint.confrelid <> 'circles_app.posts'::regclass
         OR v_constraint.confupdtype <> 'a'::"char"
         OR v_constraint.confdeltype <> 'n'::"char"
         OR v_constraint.confmatchtype <> 's'::"char"
         OR v_child_columns <> ARRAY['pinnedPostId'::name]
         OR v_parent_columns <> ARRAY['id'::name] THEN
        RAISE EXCEPTION
          'constraint validation FK identity guard failed for circles_app.%.%',
          v_expected.table_name, v_expected.constraint_name;
      END IF;
    END IF;

    INSERT INTO circles_security_constraint_before (
      constraint_oid, relation_oid, constraint_name, constraint_type,
      definition_without_not_valid_md5, condeferrable, condeferred, conislocal,
      coninhcount, connoinherit, conparentid, confrelid, confupdtype, confdeltype,
      confmatchtype
    ) VALUES (
      v_constraint.oid,
      v_constraint.conrelid,
      v_expected.constraint_name,
      v_constraint.contype,
      pg_catalog.md5(regexp_replace(
        pg_catalog.pg_get_constraintdef(v_constraint.oid, false),
        ' NOT VALID$',
        ''
      )),
      v_constraint.condeferrable,
      v_constraint.condeferred,
      v_constraint.conislocal,
      v_constraint.coninhcount,
      v_constraint.connoinherit,
      v_constraint.conparentid,
      v_constraint.confrelid,
      v_constraint.confupdtype,
      v_constraint.confdeltype,
      v_constraint.confmatchtype
    );
  END LOOP;

  IF (SELECT count(*) FROM circles_security_constraint_before) <> 11 THEN
    RAISE EXCEPTION 'constraint validation did not snapshot exactly eleven guarded constraints';
  END IF;
END
$preflight$;

-- Deliberately explicit and enumerated: this artifact never discovers or validates
-- arbitrary NOT VALID constraints.
ALTER TABLE ONLY circles_app.circles VALIDATE CONSTRAINT circles_home_pinned_post_id_fkey;
ALTER TABLE ONLY circles_app.circles VALIDATE CONSTRAINT circles_home_pinned_post_id_positive_check;
ALTER TABLE ONLY circles_app.circles VALIDATE CONSTRAINT circles_home_rules_check;
ALTER TABLE ONLY circles_app.circles VALIDATE CONSTRAINT circles_home_welcome_message_check;
ALTER TABLE ONLY circles_app.conversations VALIDATE CONSTRAINT conversations_kind_target_check;
ALTER TABLE ONLY circles_app.follows VALIDATE CONSTRAINT follows_not_self_check;
ALTER TABLE ONLY circles_app.messages VALIDATE CONSTRAINT messages_client_message_id_check;
ALTER TABLE ONLY circles_app.messages VALIDATE CONSTRAINT messages_content_check;
ALTER TABLE ONLY circles_app.profiles VALIDATE CONSTRAINT profiles_onboarding_completion_check;
ALTER TABLE ONLY circles_app.profiles VALIDATE CONSTRAINT profiles_onboarding_interests_check;
ALTER TABLE ONLY circles_app.profiles VALIDATE CONSTRAINT profiles_onboarding_step_check;

DO $postcheck$
DECLARE
  v_mismatch_count integer;
  v_named_count integer;
BEGIN
  SELECT count(*)
    INTO v_named_count
    FROM pg_catalog.pg_constraint AS con
    JOIN pg_catalog.pg_namespace AS n ON n.oid = con.connamespace
   WHERE n.nspname = 'circles_app'
     AND con.conname IN (
       SELECT e.constraint_name FROM circles_security_constraint_expected AS e
     );
  IF v_named_count <> 11 THEN
    RAISE EXCEPTION 'constraint validation postcheck found an unexpected target identity change';
  END IF;

  SELECT count(*)
    INTO v_mismatch_count
    FROM circles_security_constraint_before AS b
    JOIN pg_catalog.pg_constraint AS con ON con.oid = b.constraint_oid
   WHERE NOT con.convalidated
      OR con.conrelid <> b.relation_oid
      OR con.contype <> b.constraint_type
      OR con.condeferrable <> b.condeferrable
      OR con.condeferred <> b.condeferred
      OR con.conislocal <> b.conislocal
      OR con.coninhcount <> b.coninhcount
      OR con.connoinherit <> b.connoinherit
      OR con.conparentid <> b.conparentid
      OR con.confrelid <> b.confrelid
      OR con.confupdtype <> b.confupdtype
      OR con.confdeltype <> b.confdeltype
      OR con.confmatchtype <> b.confmatchtype
      -- pg_get_constraintdef removes only the terminal NOT VALID marker after a
      -- successful validation. The remaining definition must remain byte-identical.
      OR pg_catalog.md5(regexp_replace(
           pg_catalog.pg_get_constraintdef(con.oid, false),
           ' NOT VALID$',
           ''
         )) <> b.definition_without_not_valid_md5;
  IF v_mismatch_count <> 0 THEN
    RAISE EXCEPTION
      'constraint validation postcheck found % metadata changes beyond convalidated=true',
      v_mismatch_count;
  END IF;
END
$postcheck$;

COMMIT;
