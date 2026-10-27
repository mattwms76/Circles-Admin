-- PREPARED-ONLY / NOT APPLIED
--
-- Purpose: consolidate exactly twelve duplicate PERMISSIVE RLS policies without
-- changing policy semantics. This file is an approval/rehearsal artifact only.
-- It does not edit the immutable installer or any applied migration.
-- The historical PostgreSQL 16.15 rehearsal is retained; the final guard-bearing
-- artifact passed an isolated PostgreSQL 17.11 rehearsal. No production application
-- or real-account validation was performed.
-- Expected successor counts: circles_app 96 -> 86, circles_admin 28 -> 26 policies.
-- Preserve historical approval receipts; record a separately approved successor.
--
-- Evidence baseline:
--   source commit: 9535ce20ae3be6df79138bd480adc3d5b1763b6f
--   immutable installer SHA-256:
--     db5ba7c69e8b4e403359c8721c2aa7791e0b79c21245d82d2fae37855c5a44e5
--   policy metadata:
--     /home/ubuntu/audits/circles-database-readonly-20261027-0949/policies-rows.json
--
-- Scope (and only scope):
--   * Ten circles_app SELECT duplicates for circles_admin_runtime:
--       retain circles_admin_parity_read_*, retire circles_admin_read_*.
--   * circles_admin.audit SELECT:
--       retain circles_admin_runtime_audit_select,
--       retire circles_admin_parity_audit_read.
--   * circles_admin.audit INSERT:
--       retain circles_admin_runtime_audit_insert,
--       retire circles_admin_parity_audit_append.
--
-- Safety properties:
--   * one transaction; bounded lock and statement waits;
--   * ACCESS EXCLUSIVE locks on only the eleven relations whose policies are
--     examined or changed, preventing concurrent policy DDL between guard/drop;
--   * every target table must retain the captured postgres owner, and the current
--     session must be that owner or a member of its role (a superuser is also
--     accepted);
--   * every survivor must exactly match the approved role/kind/command/predicate;
--   * a retirement policy may already be absent for safe replay, but it is never
--     silently ignored when present with a mismatching definition;
--   * before/after catalog JSON snapshots prove that only the named retirement
--     rows disappeared and that touched relation ACL/RLS metadata did not change.
--
-- No SELECT below reads application rows. All reads are pg_catalog metadata.

BEGIN;

-- Execution is approved only for PostgreSQL 17.x. This must run before every
-- persistent DROP POLICY in this prepared-only transaction.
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
SET LOCAL statement_timeout = '30s';
SET LOCAL search_path = pg_catalog;

-- RLS policy DDL requires ACCESS EXCLUSIVE. Lock in a stable order before the
-- catalog guard so no concurrent DDL can alter a guarded policy until commit.
LOCK TABLE ONLY circles_admin.audit IN ACCESS EXCLUSIVE MODE;
LOCK TABLE ONLY circles_app.circles IN ACCESS EXCLUSIVE MODE;
LOCK TABLE ONLY circles_app.comments IN ACCESS EXCLUSIVE MODE;
LOCK TABLE ONLY circles_app."liveViewers" IN ACCESS EXCLUSIVE MODE;
LOCK TABLE ONLY circles_app.memberships IN ACCESS EXCLUSIVE MODE;
LOCK TABLE ONLY circles_app.posts IN ACCESS EXCLUSIVE MODE;
LOCK TABLE ONLY circles_app.profiles IN ACCESS EXCLUSIVE MODE;
LOCK TABLE ONLY circles_app.reactions IN ACCESS EXCLUSIVE MODE;
LOCK TABLE ONLY circles_app.reports IN ACCESS EXCLUSIVE MODE;
LOCK TABLE ONLY circles_app.streams IN ACCESS EXCLUSIVE MODE;
LOCK TABLE ONLY circles_app.users IN ACCESS EXCLUSIVE MODE;

DO $migration$
DECLARE
  v_targets pg_catalog.jsonb;
  v_relations pg_catalog.jsonb;
  v_runtime_role_oid pg_catalog.oid;
  v_expected_owner_role_oid pg_catalog.oid;
  v_audit_insert_check_expected_normalized pg_catalog.text;

  v_before_policy_json pg_catalog.jsonb;
  v_before_policy_hash pg_catalog.text;
  v_expected_after_policy_json pg_catalog.jsonb;
  v_expected_after_policy_hash pg_catalog.text;
  v_after_policy_json pg_catalog.jsonb;
  v_after_policy_hash pg_catalog.text;

  v_before_relation_security_json pg_catalog.jsonb;
  v_after_relation_security_json pg_catalog.jsonb;

  v_bad_count pg_catalog.int8;
  v_before_policy_count pg_catalog.int4;
  v_after_policy_count pg_catalog.int4;
  v_expected_after_policy_count pg_catalog.int4;
  v_expected_drop_count pg_catalog.int8 := 0;
  v_actual_drop_count pg_catalog.int8 := 0;
  v_candidate_present pg_catalog.bool;
  v_phase pg_catalog.int4;
  v_target pg_catalog.record;
BEGIN
  -- Fix the procedural lookup path as well as the transaction lookup path.
  -- Every function below is explicitly pg_catalog-qualified.
  PERFORM pg_catalog.set_config('search_path', 'pg_catalog', true);

  -- Match the saved pg_get_expr(..., false) representation exactly. Do not strip
  -- whitespace inside quoted SQL literals: that can hide a changed predicate.
  -- A PostgreSQL release with different deparser output must fail for re-review.
  v_audit_insert_check_expected_normalized := pg_catalog.btrim(
    $approved_audit_insert_check$
(EXISTS ( SELECT 1
   FROM circles_admin.operators o
  WHERE ((o.id = audit.actor_operator_id) AND ((o.status)::text = 'active'::text) AND ((o.role)::text = (audit.actor_role)::text))))
$approved_audit_insert_check$,
    E' \t\r\n'
  );

  -- Each record is one authorized survivor/retirement pair. The expected
  -- predicate values are normalized pg_get_expr() output: NULL is represented
  -- as JSON null; literal true as text "true".
  v_targets := pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object(
      'schemaname', 'circles_app', 'tablename', 'circles',
      'canonical_name', 'circles_admin_parity_read_circles',
      'retired_name', 'circles_admin_read_circles',
      'command_code', 'r', 'expected_qual_normalized', 'true',
      'expected_with_check_normalized', NULL
    ),
    pg_catalog.jsonb_build_object(
      'schemaname', 'circles_app', 'tablename', 'comments',
      'canonical_name', 'circles_admin_parity_read_comments',
      'retired_name', 'circles_admin_read_comments',
      'command_code', 'r', 'expected_qual_normalized', 'true',
      'expected_with_check_normalized', NULL
    ),
    pg_catalog.jsonb_build_object(
      'schemaname', 'circles_app', 'tablename', 'liveViewers',
      'canonical_name', 'circles_admin_parity_read_liveviewers',
      'retired_name', 'circles_admin_read_liveviewers',
      'command_code', 'r', 'expected_qual_normalized', 'true',
      'expected_with_check_normalized', NULL
    ),
    pg_catalog.jsonb_build_object(
      'schemaname', 'circles_app', 'tablename', 'memberships',
      'canonical_name', 'circles_admin_parity_read_memberships',
      'retired_name', 'circles_admin_read_memberships',
      'command_code', 'r', 'expected_qual_normalized', 'true',
      'expected_with_check_normalized', NULL
    ),
    pg_catalog.jsonb_build_object(
      'schemaname', 'circles_app', 'tablename', 'posts',
      'canonical_name', 'circles_admin_parity_read_posts',
      'retired_name', 'circles_admin_read_posts',
      'command_code', 'r', 'expected_qual_normalized', 'true',
      'expected_with_check_normalized', NULL
    ),
    pg_catalog.jsonb_build_object(
      'schemaname', 'circles_app', 'tablename', 'profiles',
      'canonical_name', 'circles_admin_parity_read_profiles',
      'retired_name', 'circles_admin_read_profiles',
      'command_code', 'r', 'expected_qual_normalized', 'true',
      'expected_with_check_normalized', NULL
    ),
    pg_catalog.jsonb_build_object(
      'schemaname', 'circles_app', 'tablename', 'reactions',
      'canonical_name', 'circles_admin_parity_read_reactions',
      'retired_name', 'circles_admin_read_reactions',
      'command_code', 'r', 'expected_qual_normalized', 'true',
      'expected_with_check_normalized', NULL
    ),
    pg_catalog.jsonb_build_object(
      'schemaname', 'circles_app', 'tablename', 'reports',
      'canonical_name', 'circles_admin_parity_read_reports',
      'retired_name', 'circles_admin_read_reports',
      'command_code', 'r', 'expected_qual_normalized', 'true',
      'expected_with_check_normalized', NULL
    ),
    pg_catalog.jsonb_build_object(
      'schemaname', 'circles_app', 'tablename', 'streams',
      'canonical_name', 'circles_admin_parity_read_streams',
      'retired_name', 'circles_admin_read_streams',
      'command_code', 'r', 'expected_qual_normalized', 'true',
      'expected_with_check_normalized', NULL
    ),
    pg_catalog.jsonb_build_object(
      'schemaname', 'circles_app', 'tablename', 'users',
      'canonical_name', 'circles_admin_parity_read_users',
      'retired_name', 'circles_admin_read_users',
      'command_code', 'r', 'expected_qual_normalized', 'true',
      'expected_with_check_normalized', NULL
    ),
    pg_catalog.jsonb_build_object(
      'schemaname', 'circles_admin', 'tablename', 'audit',
      'canonical_name', 'circles_admin_runtime_audit_select',
      'retired_name', 'circles_admin_parity_audit_read',
      'command_code', 'r', 'expected_qual_normalized', 'true',
      'expected_with_check_normalized', NULL
    ),
    pg_catalog.jsonb_build_object(
      'schemaname', 'circles_admin', 'tablename', 'audit',
      'canonical_name', 'circles_admin_runtime_audit_insert',
      'retired_name', 'circles_admin_parity_audit_append',
      'command_code', 'a', 'expected_qual_normalized', NULL,
      'expected_with_check_normalized', v_audit_insert_check_expected_normalized
    )
  );

  v_relations := pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('schemaname', 'circles_admin', 'tablename', 'audit'),
    pg_catalog.jsonb_build_object('schemaname', 'circles_app', 'tablename', 'circles'),
    pg_catalog.jsonb_build_object('schemaname', 'circles_app', 'tablename', 'comments'),
    pg_catalog.jsonb_build_object('schemaname', 'circles_app', 'tablename', 'liveViewers'),
    pg_catalog.jsonb_build_object('schemaname', 'circles_app', 'tablename', 'memberships'),
    pg_catalog.jsonb_build_object('schemaname', 'circles_app', 'tablename', 'posts'),
    pg_catalog.jsonb_build_object('schemaname', 'circles_app', 'tablename', 'profiles'),
    pg_catalog.jsonb_build_object('schemaname', 'circles_app', 'tablename', 'reactions'),
    pg_catalog.jsonb_build_object('schemaname', 'circles_app', 'tablename', 'reports'),
    pg_catalog.jsonb_build_object('schemaname', 'circles_app', 'tablename', 'streams'),
    pg_catalog.jsonb_build_object('schemaname', 'circles_app', 'tablename', 'users')
  );

  IF pg_catalog.jsonb_array_length(v_targets) <> 12
     OR pg_catalog.jsonb_array_length(v_relations) <> 11 THEN
    RAISE EXCEPTION USING
      ERRCODE = 'P0001',
      MESSAGE = 'prepared RLS consolidation target inventory is internally inconsistent';
  END IF;

  SELECT r.oid
    INTO v_runtime_role_oid
    FROM pg_catalog.pg_roles AS r
   WHERE r.rolname = 'circles_admin_runtime';

  IF v_runtime_role_oid IS NULL THEN
    RAISE EXCEPTION USING
      ERRCODE = 'P0001',
      MESSAGE = 'required role circles_admin_runtime is absent; refusing RLS policy changes';
  END IF;

  SELECT r.oid
    INTO v_expected_owner_role_oid
    FROM pg_catalog.pg_roles AS r
   WHERE r.rolname = 'postgres';

  IF v_expected_owner_role_oid IS NULL THEN
    RAISE EXCEPTION USING
      ERRCODE = 'P0001',
      MESSAGE = 'required postgres owner role is absent; refusing RLS policy changes';
  END IF;

  -- Verify exact table identity, the captured postgres owner identity, and
  -- that this session can act as every owner. The superuser branch accommodates
  -- controlled DBA migration sessions.
  WITH expected_relations AS (
    SELECT t.schemaname, t.tablename
      FROM pg_catalog.jsonb_to_recordset(v_relations)
        AS t(schemaname pg_catalog.text, tablename pg_catalog.text)
  ),
  actual_relations AS (
    SELECT e.schemaname,
           e.tablename,
           c.oid AS relation_oid,
           c.relkind,
           c.relowner
      FROM expected_relations AS e
      LEFT JOIN pg_catalog.pg_namespace AS n
        ON n.nspname = e.schemaname
      LEFT JOIN pg_catalog.pg_class AS c
        ON c.relnamespace = n.oid
       AND c.relname = e.tablename
  )
  SELECT pg_catalog.count(*)
    INTO v_bad_count
    FROM actual_relations AS a
   WHERE a.relation_oid IS NULL
      OR a.relkind NOT IN ('r', 'p')
      OR a.relowner <> v_expected_owner_role_oid
      OR NOT (
        pg_catalog.pg_has_role(current_user, a.relowner, 'USAGE')
        OR COALESCE((
             SELECT me.rolsuper
               FROM pg_catalog.pg_roles AS me
              WHERE me.rolname = current_user
           ), false)
      );

  IF v_bad_count <> 0 THEN
    RAISE EXCEPTION USING
      ERRCODE = 'P0001',
      MESSAGE = 'target relation is missing, not a table, has an unexpected owner, or current session lacks table-owner authority';
  END IF;

  -- Complete policy catalog snapshot for the eleven touched relations. It
  -- carries every pg_policy datum in semantic/catalog form, including policy
  -- OIDs, relation OIDs, raw command/role OIDs, rendered predicates, and
  -- resolved role names. The order is deterministic before hashing.
  WITH expected_relations AS (
    SELECT t.schemaname, t.tablename
      FROM pg_catalog.jsonb_to_recordset(v_relations)
        AS t(schemaname pg_catalog.text, tablename pg_catalog.text)
  )
  SELECT COALESCE(
           pg_catalog.jsonb_agg(
             pg_catalog.jsonb_build_object(
               'policy_oid', p.oid,
               'relation_oid', p.polrelid,
               'schemaname', n.nspname,
               'tablename', c.relname,
               'policyname', p.polname,
               'permissive', p.polpermissive,
               'command_code', p.polcmd,
               'command', CASE p.polcmd
                 WHEN 'r' THEN 'SELECT'
                 WHEN 'a' THEN 'INSERT'
                 WHEN 'w' THEN 'UPDATE'
                 WHEN 'd' THEN 'DELETE'
                 WHEN '*' THEN 'ALL'
                 ELSE p.polcmd::pg_catalog.text
               END,
               'role_oids', p.polroles,
               'role_names', (
                 SELECT COALESCE(
                          pg_catalog.jsonb_agg(
                            CASE
                              WHEN u.role_oid = 0::pg_catalog.oid THEN 'PUBLIC'
                              ELSE pg_catalog.pg_get_userbyid(u.role_oid)::pg_catalog.text
                            END
                            ORDER BY CASE
                              WHEN u.role_oid = 0::pg_catalog.oid THEN 'PUBLIC'
                              ELSE pg_catalog.pg_get_userbyid(u.role_oid)::pg_catalog.text
                            END
                          ),
                          '[]'::pg_catalog.jsonb
                        )
                   FROM pg_catalog.unnest(p.polroles) AS u(role_oid)
               ),
               'using_expression', pg_catalog.pg_get_expr(p.polqual, p.polrelid, false),
               'with_check_expression', pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid, false)
             )
             ORDER BY n.nspname, c.relname, p.polname
           ),
           '[]'::pg_catalog.jsonb
         )
    INTO v_before_policy_json
    FROM pg_catalog.pg_policy AS p
    JOIN pg_catalog.pg_class AS c
      ON c.oid = p.polrelid
    JOIN pg_catalog.pg_namespace AS n
      ON n.oid = c.relnamespace
    JOIN expected_relations AS e
      ON e.schemaname = n.nspname
     AND e.tablename = c.relname;

  v_before_policy_hash := pg_catalog.md5(v_before_policy_json::pg_catalog.text);
  v_before_policy_count := pg_catalog.jsonb_array_length(v_before_policy_json);

  -- Separate snapshot proves DROP POLICY did not change ACL/RLS settings of a
  -- touched table. No wider ACL catalog scan is needed because this statement
  -- has no GRANT/REVOKE/ALTER OWNER/ALTER TABLE RLS operation.
  WITH expected_relations AS (
    SELECT t.schemaname, t.tablename
      FROM pg_catalog.jsonb_to_recordset(v_relations)
        AS t(schemaname pg_catalog.text, tablename pg_catalog.text)
  )
  SELECT COALESCE(
           pg_catalog.jsonb_agg(
             pg_catalog.jsonb_build_object(
               'relation_oid', c.oid,
               'schemaname', n.nspname,
               'tablename', c.relname,
               'owner_oid', c.relowner,
               'relation_acl', c.relacl,
               'row_security_enabled', c.relrowsecurity,
               'force_row_security', c.relforcerowsecurity
             )
             ORDER BY n.nspname, c.relname
           ),
           '[]'::pg_catalog.jsonb
         )
    INTO v_before_relation_security_json
    FROM pg_catalog.pg_class AS c
    JOIN pg_catalog.pg_namespace AS n
      ON n.oid = c.relnamespace
    JOIN expected_relations AS e
      ON e.schemaname = n.nspname
     AND e.tablename = c.relname;

  -- First pass: canonical survivor must be present and exact. A retirement
  -- policy may be absent for replay safety; if present, it must be the same
  -- exact approved policy. Second pass (after DROP) requires it to be absent.
  FOR v_phase IN 1..2 LOOP
    WITH specs AS (
      SELECT t.schemaname,
             t.tablename,
             t.canonical_name,
             t.retired_name,
             t.command_code,
             t.expected_qual_normalized,
             t.expected_with_check_normalized
        FROM pg_catalog.jsonb_to_recordset(v_targets) AS t(
          schemaname pg_catalog.text,
          tablename pg_catalog.text,
          canonical_name pg_catalog.text,
          retired_name pg_catalog.text,
          command_code pg_catalog.text,
          expected_qual_normalized pg_catalog.text,
          expected_with_check_normalized pg_catalog.text
        )
    ),
    observed AS (
      SELECT s.schemaname,
             s.tablename,
             s.canonical_name,
             s.retired_name,
             p.oid AS policy_oid,
             p.polname,
             (
               p.oid IS NOT NULL
               AND p.polpermissive
               AND p.polcmd::pg_catalog.text = s.command_code
               AND p.polroles = ARRAY[v_runtime_role_oid]::pg_catalog.oid[]
               AND pg_catalog.pg_get_expr(p.polqual, p.polrelid, false)
                   IS NOT DISTINCT FROM s.expected_qual_normalized
               AND pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid, false)
                   IS NOT DISTINCT FROM s.expected_with_check_normalized
             ) AS is_exact
        FROM specs AS s
        LEFT JOIN pg_catalog.pg_namespace AS n
          ON n.nspname = s.schemaname
        LEFT JOIN pg_catalog.pg_class AS c
          ON c.relnamespace = n.oid
         AND c.relname = s.tablename
        LEFT JOIN pg_catalog.pg_policy AS p
          ON p.polrelid = c.oid
         AND p.polname IN (s.canonical_name, s.retired_name)
    ),
    per_pair AS (
      SELECT o.schemaname,
             o.tablename,
             o.canonical_name,
             o.retired_name,
             pg_catalog.count(o.policy_oid) FILTER (
               WHERE o.polname = o.canonical_name
             ) AS canonical_count,
             pg_catalog.count(o.policy_oid) FILTER (
               WHERE o.polname = o.canonical_name AND o.is_exact
             ) AS canonical_exact_count,
             pg_catalog.count(o.policy_oid) FILTER (
               WHERE o.polname = o.retired_name
             ) AS retired_count,
             pg_catalog.count(o.policy_oid) FILTER (
               WHERE o.polname = o.retired_name AND o.is_exact
             ) AS retired_exact_count
        FROM observed AS o
       GROUP BY o.schemaname, o.tablename, o.canonical_name, o.retired_name
    )
    SELECT pg_catalog.count(*)
      INTO v_bad_count
      FROM per_pair AS p
     WHERE p.canonical_count <> 1
        OR p.canonical_exact_count <> 1
        OR p.retired_count > 1
        OR p.retired_exact_count <> p.retired_count
        OR (v_phase = 2 AND p.retired_count <> 0);

    IF v_bad_count <> 0 THEN
      RAISE EXCEPTION USING
        ERRCODE = 'P0001',
        MESSAGE = CASE v_phase
          WHEN 1 THEN 'pre-drop RLS policy guard failed: canonical or duplicate policy does not exactly match the approved definition'
          ELSE 'post-drop RLS policy guard failed: survivor mismatch or retirement policy remains'
        END;
    END IF;

    IF v_phase = 1 THEN
      -- Count exactly the guarded retirement names before changing anything.
      SELECT pg_catalog.count(*)
        INTO v_expected_drop_count
        FROM pg_catalog.pg_policy AS p
        JOIN pg_catalog.pg_class AS c
          ON c.oid = p.polrelid
        JOIN pg_catalog.pg_namespace AS n
          ON n.oid = c.relnamespace
        JOIN pg_catalog.jsonb_to_recordset(v_targets) AS t(
          schemaname pg_catalog.text,
          tablename pg_catalog.text,
          canonical_name pg_catalog.text,
          retired_name pg_catalog.text,
          command_code pg_catalog.text,
          expected_qual_normalized pg_catalog.text,
          expected_with_check_normalized pg_catalog.text
        )
          ON t.schemaname = n.nspname
         AND t.tablename = c.relname
         AND t.retired_name = p.polname;

      IF v_expected_drop_count > 12 THEN
        RAISE EXCEPTION USING
          ERRCODE = 'P0001',
          MESSAGE = 'retirement candidate count exceeds the approved twelve-policy scope';
      END IF;

      -- An absent candidate is accepted only after the exact canonical guard;
      -- a present candidate is dropped by its fully quoted, exact
      -- schema/table/policy identity, never by a silent conditional DDL form.
      FOR v_target IN
        SELECT t.schemaname,
               t.tablename,
               t.retired_name
          FROM pg_catalog.jsonb_to_recordset(v_targets) AS t(
            schemaname pg_catalog.text,
            tablename pg_catalog.text,
            canonical_name pg_catalog.text,
            retired_name pg_catalog.text,
            command_code pg_catalog.text,
            expected_qual_normalized pg_catalog.text,
            expected_with_check_normalized pg_catalog.text
          )
         ORDER BY t.schemaname, t.tablename, t.retired_name
      LOOP
        SELECT EXISTS (
          SELECT 1
            FROM pg_catalog.pg_policy AS p
            JOIN pg_catalog.pg_class AS c
              ON c.oid = p.polrelid
            JOIN pg_catalog.pg_namespace AS n
              ON n.oid = c.relnamespace
           WHERE n.nspname = v_target.schemaname
             AND c.relname = v_target.tablename
             AND p.polname = v_target.retired_name
        )
          INTO v_candidate_present;

        IF v_candidate_present THEN
          EXECUTE pg_catalog.format(
            'DROP POLICY %I ON %I.%I',
            v_target.retired_name,
            v_target.schemaname,
            v_target.tablename
          );
          v_actual_drop_count := v_actual_drop_count + 1;
        END IF;
      END LOOP;

      IF v_actual_drop_count <> v_expected_drop_count THEN
        RAISE EXCEPTION USING
          ERRCODE = 'P0001',
          MESSAGE = 'retirement action count differs from its guarded catalog count';
      END IF;
    END IF;
  END LOOP;

  -- Build the exact allowed after-image by removing only the twelve named
  -- (schema, table, policy name) retirement rows from the BEFORE snapshot.
  WITH candidates AS (
    SELECT t.schemaname, t.tablename, t.retired_name
      FROM pg_catalog.jsonb_to_recordset(v_targets) AS t(
        schemaname pg_catalog.text,
        tablename pg_catalog.text,
        canonical_name pg_catalog.text,
        retired_name pg_catalog.text,
        command_code pg_catalog.text,
        expected_qual_normalized pg_catalog.text,
        expected_with_check_normalized pg_catalog.text
      )
  )
  SELECT COALESCE(
           pg_catalog.jsonb_agg(
             e.policy_row
             ORDER BY e.policy_row ->> 'schemaname',
                      e.policy_row ->> 'tablename',
                      e.policy_row ->> 'policyname'
           ),
           '[]'::pg_catalog.jsonb
         )
    INTO v_expected_after_policy_json
    FROM pg_catalog.jsonb_array_elements(v_before_policy_json) AS e(policy_row)
   WHERE NOT EXISTS (
     SELECT 1
       FROM candidates AS c
      WHERE c.schemaname = e.policy_row ->> 'schemaname'
        AND c.tablename = e.policy_row ->> 'tablename'
        AND c.retired_name = e.policy_row ->> 'policyname'
   );

  v_expected_after_policy_hash := pg_catalog.md5(v_expected_after_policy_json::pg_catalog.text);
  v_expected_after_policy_count := pg_catalog.jsonb_array_length(v_expected_after_policy_json);

  -- Complete AFTER policy snapshot, using the same complete catalog row shape
  -- and sort order as the BEFORE snapshot.
  WITH expected_relations AS (
    SELECT t.schemaname, t.tablename
      FROM pg_catalog.jsonb_to_recordset(v_relations)
        AS t(schemaname pg_catalog.text, tablename pg_catalog.text)
  )
  SELECT COALESCE(
           pg_catalog.jsonb_agg(
             pg_catalog.jsonb_build_object(
               'policy_oid', p.oid,
               'relation_oid', p.polrelid,
               'schemaname', n.nspname,
               'tablename', c.relname,
               'policyname', p.polname,
               'permissive', p.polpermissive,
               'command_code', p.polcmd,
               'command', CASE p.polcmd
                 WHEN 'r' THEN 'SELECT'
                 WHEN 'a' THEN 'INSERT'
                 WHEN 'w' THEN 'UPDATE'
                 WHEN 'd' THEN 'DELETE'
                 WHEN '*' THEN 'ALL'
                 ELSE p.polcmd::pg_catalog.text
               END,
               'role_oids', p.polroles,
               'role_names', (
                 SELECT COALESCE(
                          pg_catalog.jsonb_agg(
                            CASE
                              WHEN u.role_oid = 0::pg_catalog.oid THEN 'PUBLIC'
                              ELSE pg_catalog.pg_get_userbyid(u.role_oid)::pg_catalog.text
                            END
                            ORDER BY CASE
                              WHEN u.role_oid = 0::pg_catalog.oid THEN 'PUBLIC'
                              ELSE pg_catalog.pg_get_userbyid(u.role_oid)::pg_catalog.text
                            END
                          ),
                          '[]'::pg_catalog.jsonb
                        )
                   FROM pg_catalog.unnest(p.polroles) AS u(role_oid)
               ),
               'using_expression', pg_catalog.pg_get_expr(p.polqual, p.polrelid, false),
               'with_check_expression', pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid, false)
             )
             ORDER BY n.nspname, c.relname, p.polname
           ),
           '[]'::pg_catalog.jsonb
         )
    INTO v_after_policy_json
    FROM pg_catalog.pg_policy AS p
    JOIN pg_catalog.pg_class AS c
      ON c.oid = p.polrelid
    JOIN pg_catalog.pg_namespace AS n
      ON n.oid = c.relnamespace
    JOIN expected_relations AS e
      ON e.schemaname = n.nspname
     AND e.tablename = c.relname;

  v_after_policy_hash := pg_catalog.md5(v_after_policy_json::pg_catalog.text);
  v_after_policy_count := pg_catalog.jsonb_array_length(v_after_policy_json);

  IF v_after_policy_json IS DISTINCT FROM v_expected_after_policy_json
     OR v_after_policy_hash IS DISTINCT FROM v_expected_after_policy_hash
     OR v_after_policy_count <> v_expected_after_policy_count
     OR v_before_policy_count - v_after_policy_count <> v_actual_drop_count THEN
    RAISE EXCEPTION USING
      ERRCODE = 'P0001',
      MESSAGE = 'post-drop policy snapshot differs from BEFORE snapshot minus only approved retirement rows';
  END IF;

  WITH expected_relations AS (
    SELECT t.schemaname, t.tablename
      FROM pg_catalog.jsonb_to_recordset(v_relations)
        AS t(schemaname pg_catalog.text, tablename pg_catalog.text)
  )
  SELECT COALESCE(
           pg_catalog.jsonb_agg(
             pg_catalog.jsonb_build_object(
               'relation_oid', c.oid,
               'schemaname', n.nspname,
               'tablename', c.relname,
               'owner_oid', c.relowner,
               'relation_acl', c.relacl,
               'row_security_enabled', c.relrowsecurity,
               'force_row_security', c.relforcerowsecurity
             )
             ORDER BY n.nspname, c.relname
           ),
           '[]'::pg_catalog.jsonb
         )
    INTO v_after_relation_security_json
    FROM pg_catalog.pg_class AS c
    JOIN pg_catalog.pg_namespace AS n
      ON n.oid = c.relnamespace
    JOIN expected_relations AS e
      ON e.schemaname = n.nspname
     AND e.tablename = c.relname;

  IF v_after_relation_security_json IS DISTINCT FROM v_before_relation_security_json THEN
    RAISE EXCEPTION USING
      ERRCODE = 'P0001',
      MESSAGE = 'touched relation owner, ACL, or RLS enablement metadata changed unexpectedly';
  END IF;

  -- The variables intentionally retain complete JSON and md5 evidence only
  -- inside this transaction. This prepared migration writes no audit fixture,
  -- receipt, application row, or persistent helper object.
END;
$migration$ LANGUAGE plpgsql;

COMMIT;
