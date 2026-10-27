-- PREPARED ONLY — DO NOT EXECUTE WITHOUT PUBLISH-WORKFLOW OWNER APPROVAL.
--
-- DB-DESIGN-06 is an informational owner-decision item, not a demonstrated integrity
-- failure. This artifact intentionally contains no CREATE, ALTER, DROP, GRANT, REVOKE,
-- INSERT, UPDATE, DELETE, or data-returning query. It is a read-only catalog and bounded
-- aggregate preflight only; it never adds a primary key and is not an auto-run migration.
--
-- Source/audit baseline:
--   * baseline commit: 42b65063f8f09f2046df604f9f610cd036f2181f
--   * immutable installer SHA-256: db5ba7c69e8b4e403359c8721c2aa7791e0b79c21245d82d2fae37855c5a44e5
--   * saved observation: PostgreSQL 17.11, 2026-10-27 11:10Z
--   * saved evidence: docs/database-audit-20261027/read-only-audit.md:169-179
--
-- The saved report proves a validated UNIQUE ("actorId", "operationId") and a no-primary-
-- key advisor notice. It expressly does not establish the business columns' nullability,
-- full index definition, row state, inbound dependencies, replication identity, ORM mapping,
-- or publish-consumer contract. Do not infer a surrogate/default-generated ID.
--
-- PostgreSQL cannot use a UNIQUE constraint's already-attached backing index in
-- ADD PRIMARY KEY USING INDEX. The existing business unique constraint must remain intact.
-- A separately approved successor could only be designed after this preflight, an owner
-- decision, an exact consumer/dependency review, and a PostgreSQL 17 rehearsal.

BEGIN TRANSACTION READ ONLY;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '15s';
SET LOCAL search_path = pg_catalog;

-- Returns one aggregate/catalog-only row. It deliberately returns no receipt values,
-- hashes, IDs, payloads, or raw application rows. The static target-column references
-- make schema drift fail before any DDL could occur (there is no DDL in this file).
WITH target_relation AS (
  SELECT c.oid AS relid,
         c.relkind,
         r.rolname AS owner_name,
         c.relrowsecurity AS rls_enabled,
         c.relforcerowsecurity AS rls_forced
    FROM pg_catalog.pg_class AS c
    JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
    JOIN pg_catalog.pg_roles AS r ON r.oid = c.relowner
   WHERE n.nspname = 'circles_publish'
     AND c.relname = 'postPublishReceipts'
),
target_columns AS (
  SELECT t.relid,
         MAX(a.attnum) FILTER (WHERE a.attname = 'actorId')::smallint AS actor_attnum,
         MAX(a.attnum) FILTER (WHERE a.attname = 'operationId')::smallint AS operation_attnum,
         COALESCE(bool_and(a.attnotnull) FILTER (WHERE a.attname = 'actorId'), false) AS actor_not_null,
         COALESCE(bool_and(a.attnotnull) FILTER (WHERE a.attname = 'operationId'), false) AS operation_not_null
    FROM target_relation AS t
    LEFT JOIN pg_catalog.pg_attribute AS a
      ON a.attrelid = t.relid
     AND a.attnum > 0
     AND NOT a.attisdropped
   GROUP BY t.relid
),
business_unique AS (
  SELECT con.oid AS constraint_oid,
         con.conname AS constraint_name,
         con.conindid AS index_oid,
         con.convalidated,
         con.condeferrable,
         con.condeferred
    FROM target_relation AS t
    JOIN target_columns AS cols ON cols.relid = t.relid
    JOIN pg_catalog.pg_constraint AS con ON con.conrelid = t.relid
   WHERE con.contype = 'u'
     AND con.conkey = ARRAY[cols.actor_attnum, cols.operation_attnum]::smallint[]
),
business_index AS (
  SELECT u.constraint_oid,
         u.index_oid AS constraint_index_oid,
         i.indexrelid AS index_oid,
         idx.relname AS index_name,
         am.amname AS access_method,
         i.indisunique,
         i.indisvalid,
         i.indisready,
         i.indpred IS NULL AS is_unpartial,
         i.indexprs IS NULL AS has_no_expressions,
         i.indnkeyatts,
         i.indnatts,
         i.indkey
    FROM business_unique AS u
    JOIN pg_catalog.pg_index AS i ON i.indexrelid = u.index_oid
    JOIN pg_catalog.pg_class AS idx ON idx.oid = i.indexrelid
    JOIN pg_catalog.pg_am AS am ON am.oid = idx.relam
),
primary_key AS (
  SELECT count(*)::integer AS primary_key_count
    FROM target_relation AS t
    JOIN pg_catalog.pg_constraint AS con
      ON con.conrelid = t.relid
     AND con.contype = 'p'
),
policy_state AS (
  SELECT count(*)::integer AS policy_count
    FROM target_relation AS t
    JOIN pg_catalog.pg_policy AS p ON p.polrelid = t.relid
),
inbound_foreign_keys AS (
  SELECT count(*)::integer AS inbound_foreign_key_count
    FROM target_relation AS t
    JOIN target_columns AS cols ON cols.relid = t.relid
    JOIN pg_catalog.pg_constraint AS con
      ON con.confrelid = t.relid
     AND con.contype = 'f'
     AND con.confkey = ARRAY[cols.actor_attnum, cols.operation_attnum]::smallint[]
),
receipt_aggregate AS (
  SELECT count(*)::bigint AS receipt_rows,
         count(*) FILTER (WHERE r."actorId" IS NULL)::bigint AS actor_id_null_rows,
         count(*) FILTER (WHERE r."operationId" IS NULL)::bigint AS operation_id_null_rows,
         count(*) FILTER (
           WHERE r."actorId" IS NOT NULL
             AND r."operationId" IS NOT NULL
         )::bigint AS complete_business_key_rows,
         count(DISTINCT ROW(r."actorId", r."operationId")) FILTER (
           WHERE r."actorId" IS NOT NULL
             AND r."operationId" IS NOT NULL
         )::bigint AS distinct_complete_business_key_rows
    FROM circles_publish."postPublishReceipts" AS r
)
SELECT CASE
         WHEN t.relid IS NULL OR t.relkind <> 'r'
           THEN 'blocked: target relation is missing or is not an ordinary table'
         WHEN cols.actor_attnum IS NULL OR cols.operation_attnum IS NULL
           THEN 'blocked: saved business-key columns actorId/operationId are absent or dropped'
         WHEN pk.primary_key_count <> 0
           THEN 'already-has-primary-key: stop; no DDL is prepared'
         WHEN t.owner_name <> 'postgres' OR NOT t.rls_enabled OR NOT t.rls_forced
              OR ps.policy_count <> 3
           THEN 'blocked: owner/RLS/policy catalog no longer matches the saved publish receipt contract'
         WHEN (SELECT count(*) FROM business_unique) <> 1
           THEN 'blocked: exactly one validated actorId/operationId UNIQUE constraint was not found'
         WHEN NOT (SELECT bool_and(convalidated AND NOT condeferrable AND NOT condeferred)
                     FROM business_unique)
           THEN 'blocked: business UNIQUE constraint is unvalidated or deferrable'
         WHEN NOT (cols.actor_not_null AND cols.operation_not_null)
           THEN 'blocked: actorId/operationId are not both NOT NULL; no primary-key DDL is prepared'
         WHEN NOT (SELECT bool_and(
                           access_method = 'btree'
                           AND indisunique
                           AND indisvalid
                           AND indisready
                           AND is_unpartial
                           AND has_no_expressions
                           AND indnkeyatts = 2
                           AND indnatts = 2
                           AND indkey[0] = cols.actor_attnum
                           AND indkey[1] = cols.operation_attnum
                         )
                     FROM business_index)
           THEN 'blocked: business UNIQUE backing index is not an eligible full valid ready btree shape'
         WHEN agg.actor_id_null_rows <> 0 OR agg.operation_id_null_rows <> 0
              OR agg.complete_business_key_rows <> agg.distinct_complete_business_key_rows
           THEN 'blocked: aggregate-only row preflight found null or duplicate business-key state'
         ELSE 'owner-decision-required: existing validated UNIQUE uses a constraint-backed index; ADD PRIMARY KEY USING INDEX cannot attach that index, and no primary key is added'
       END AS decision,
       t.owner_name,
       t.rls_enabled,
       t.rls_forced,
       ps.policy_count,
       pk.primary_key_count = 0 AS no_existing_primary_key,
       (SELECT count(*) FROM business_unique) AS business_unique_constraint_count,
       (SELECT string_agg(constraint_name::text, ',' ORDER BY constraint_name)
          FROM business_unique) AS business_unique_constraint_names,
       cols.actor_not_null AND cols.operation_not_null AS business_key_columns_not_null,
       (SELECT bool_and(convalidated AND NOT condeferrable AND NOT condeferred)
          FROM business_unique) AS business_unique_validated_and_immediate,
       (SELECT string_agg(index_name::text, ',' ORDER BY index_name)
          FROM business_index) AS business_unique_backing_index_names,
       (SELECT bool_and(index_oid = constraint_index_oid)
          FROM business_index) AS business_index_is_constraint_backed,
       fk.inbound_foreign_key_count,
       agg.receipt_rows,
       agg.actor_id_null_rows,
       agg.operation_id_null_rows,
       agg.complete_business_key_rows,
       agg.distinct_complete_business_key_rows,
       'No DDL was executed. Preserve the existing actorId/operationId UNIQUE, RLS, policies, grants, and receipt consumer contract.'
         AS preservation_boundary
  FROM target_relation AS t
  LEFT JOIN target_columns AS cols ON cols.relid = t.relid
 CROSS JOIN primary_key AS pk
 CROSS JOIN policy_state AS ps
 CROSS JOIN inbound_foreign_keys AS fk
 CROSS JOIN receipt_aggregate AS agg;

ROLLBACK;
