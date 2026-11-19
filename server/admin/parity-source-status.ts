import {
  isReadBoundaryCapabilityIssue,
  nativeCapabilityIssues,
} from "./parity-capabilities";
import { scopedReadAuthorityIssues } from "./scoped-read-authority";
import { cachedSourceReadiness } from "./source-readiness";
import {
  ageSpaceContractIssues,
  isAgeSpaceColumn,
  isAgeSpaceConstraint,
} from "./age-space";
import {
  MOBILE_SCHEMA,
  type MobileTable,
  type SourceParityStatus,
} from "@shared/parity";
import { numeric } from "./parity-input";
import { TABLE_POLICIES } from "@shared/parity-policy";
import { NATIVE_FUNCTIONS, SOURCE_CATALOG_SQL } from "./parity-sql";
import type { Row } from "./parity-guards";
import type { AdminIdentity, AdminTransactionalPool } from "./types";

function normalizeForCompare(value: unknown): string {
  return (
    String(value ?? "")
      .replace(/\s+/g, " ")
      // pg_get_constraintdef(..., true) may render an equivalent varchar[] to
      // text[] coercion as per-element `varchar::text` casts instead of a final
      // `::text[]` cast. Normalize that formatter-only distinction, while every
      // identifier, operator, value, constraint state, and other type remains
      // an exact comparison.
      .replace(/::character varying::text/g, "::character varying")
      .replace(/\]::text\[\]/g, "]")
      .replace(/;$/, "")
      .trim()
  );
}

function expectedTableMap() {
  return new Map(MOBILE_SCHEMA.tables.map(table => [table.table_name, table]));
}

function arrayValue(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value === "string") {
    return value === "{}"
      ? []
      : value.replace(/^\{/, "").replace(/\}$/, "").split(",");
  }
  return [];
}

function hasBoolean(value: unknown): boolean {
  return value === true || value === "t" || value === "true" || value === 1;
}

function compareSourceContract(rows: {
  tables: Row[];
  columns: Row[];
  constraints: Row[];
  policies: Row[];
  enums: Row[];
  indexes: Row[];
}): string[] {
  const issues: string[] = [];
  const expectedTables = expectedTableMap();
  const actualTables = new Map(
    rows.tables.map(row => [String(row.table_name), row])
  );
  for (const [name, expected] of expectedTables) {
    const actual = actualTables.get(name);
    if (!actual) {
      issues.push(`${name}: missing relation`);
      continue;
    }
    if (hasBoolean(actual.rls_enabled) !== expected.rls_enabled)
      issues.push(`${name}: RLS enabled differs from contract`);
    if (hasBoolean(actual.rls_forced) !== expected.rls_forced)
      issues.push(`${name}: RLS force setting differs from contract`);
  }
  for (const name of actualTables.keys()) {
    if (!expectedTables.has(name as MobileTable))
      issues.push(`${name}: unexpected relation`);
  }

  for (const [name, expected] of expectedTables) {
    const expectedColumns = new Map(
      expected.columns.map(column => [column.name, column])
    );
    const actualColumns = new Map(
      rows.columns
        .filter(row => row.table_name === name)
        .map(row => [String(row.name), row])
    );
    for (const [columnName, expectedColumn] of expectedColumns) {
      const actual = actualColumns.get(columnName);
      if (!actual) {
        issues.push(`${name}.${columnName}: missing column`);
        continue;
      }
      if (String(actual.type) !== expectedColumn.type)
        issues.push(`${name}.${columnName}: type differs`);
      if (String(actual.nullable) !== expectedColumn.nullable)
        issues.push(`${name}.${columnName}: nullability differs`);
      if (
        normalizeForCompare(actual.default) !==
        normalizeForCompare(expectedColumn.default)
      )
        issues.push(`${name}.${columnName}: default differs`);
      if (
        normalizeForCompare(actual.identity) !==
        normalizeForCompare(expectedColumn.identity)
      )
        issues.push(`${name}.${columnName}: identity differs`);
      if (
        String(actual.udt_schema) !== expectedColumn.udt_schema ||
        String(actual.udt_name) !== expectedColumn.udt_name
      )
        issues.push(`${name}.${columnName}: underlying type differs`);
      if (numeric(actual.max_length) !== numeric(expectedColumn.maxLength))
        issues.push(`${name}.${columnName}: length differs`);
    }
    for (const columnName of actualColumns.keys()) {
      if (
        !expectedColumns.has(columnName as never) &&
        !isAgeSpaceColumn(name, columnName)
      )
        issues.push(`${name}.${columnName}: unexpected column`);
    }

    const expectedConstraints = new Map(
      expected.constraints.map(constraint => [
        constraint.constraint_name,
        constraint,
      ])
    );
    const actualConstraints = new Map(
      rows.constraints
        .filter(row => row.table_name === name)
        .map(row => [String(row.constraint_name), row])
    );
    for (const [constraintName, expectedConstraint] of expectedConstraints) {
      const actual = actualConstraints.get(constraintName);
      if (!actual) {
        issues.push(`${name}.${constraintName}: missing constraint`);
        continue;
      }
      if (String(actual.constraint_type) !== expectedConstraint.constraint_type)
        issues.push(`${name}.${constraintName}: constraint type differs`);
      if (hasBoolean(actual.validated) !== expectedConstraint.validated)
        issues.push(`${name}.${constraintName}: constraint validation differs`);
      if (
        normalizeForCompare(actual.definition) !==
        normalizeForCompare(expectedConstraint.definition)
      )
        issues.push(`${name}.${constraintName}: constraint definition differs`);
    }
    for (const constraintName of actualConstraints.keys()) {
      if (
        !expectedConstraints.has(constraintName as never) &&
        !isAgeSpaceConstraint(name, constraintName)
      )
        issues.push(`${name}.${constraintName}: unexpected constraint`);
    }

    const expectedIndexes = new Map(
      (
        (expected as typeof expected & { indexes?: readonly Row[] }).indexes ??
        []
      ).map(index => [String(index.index_name), index])
    );
    const actualIndexes = new Map(
      rows.indexes
        .filter(row => row.table_name === name)
        .map(row => [String(row.index_name), row])
    );
    for (const [indexName, expectedIndex] of expectedIndexes) {
      const actual = actualIndexes.get(indexName);
      if (!actual) {
        issues.push(`${name}.${indexName}: missing index`);
        continue;
      }
      if (hasBoolean(actual.is_unique) !== hasBoolean(expectedIndex.is_unique))
        issues.push(`${name}.${indexName}: index uniqueness differs`);
      if (
        hasBoolean(actual.constraint_backed) !==
        hasBoolean(expectedIndex.constraint_backed)
      )
        issues.push(`${name}.${indexName}: index constraint backing differs`);
      if (
        normalizeForCompare(actual.definition) !==
        normalizeForCompare(expectedIndex.definition)
      )
        issues.push(`${name}.${indexName}: index definition differs`);
    }
    for (const indexName of actualIndexes.keys()) {
      if (!expectedIndexes.has(indexName))
        issues.push(`${name}.${indexName}: unexpected index`);
    }

    // Additive admin policies are expected. Preserve and compare each captured
    // mobile policy, but do not label an extra dedicated admin policy as drift.
    const expectedPolicies = new Map(
      expected.policies.map(policy => [policy.policyname, policy])
    );
    const actualPolicies = new Map(
      rows.policies
        .filter(row => row.tablename === name)
        .map(row => [String(row.policyname), row])
    );
    for (const [policyName, expectedPolicy] of expectedPolicies) {
      const actual = actualPolicies.get(policyName);
      if (!actual) {
        issues.push(`${name}.${policyName}: missing mobile RLS policy`);
        continue;
      }
      if (
        String(actual.cmd) !== expectedPolicy.cmd ||
        String(actual.roles) !== expectedPolicy.roles
      )
        issues.push(
          `${name}.${policyName}: RLS policy command or role differs`
        );
      if (
        normalizeForCompare(actual.qual) !==
        normalizeForCompare(expectedPolicy.qual)
      )
        issues.push(`${name}.${policyName}: RLS policy predicate differs`);
      if (
        normalizeForCompare(actual.with_check) !==
        normalizeForCompare(expectedPolicy.with_check)
      )
        issues.push(`${name}.${policyName}: RLS policy check differs`);
    }
  }

  const expectedEnums = new Map(
    MOBILE_SCHEMA.enums.map(item => [
      `${item.schema_name}.${item.type_name}`,
      item,
    ])
  );
  const actualEnums = new Map(
    rows.enums.map(row => [`${row.schema_name}.${row.type_name}`, row])
  );
  for (const [key, expectedEnum] of expectedEnums) {
    const actual = actualEnums.get(key);
    if (!actual) {
      issues.push(`${key}: missing enum`);
      continue;
    }
    const actualValues = arrayValue(actual.values);
    if (actualValues.join("\u0000") !== expectedEnum.values.join("\u0000"))
      issues.push(`${key}: enum values differ`);
  }
  for (const key of actualEnums.keys()) {
    if (!expectedEnums.has(key)) issues.push(`${key}: unexpected enum`);
  }
  // Teen/Adult separation needs the assumed ageSpace columns (shared/age-space.ts).
  issues.push(...ageSpaceContractIssues(rows.columns));
  return issues;
}

/**
 * Inspects pg_catalog instead of information_schema so the status remains
 * useful without granting raw SELECT on protected relations. No database error
 * is returned to callers; a failed inspection reports an unavailable source.
 */
async function inspectSourceParityStatus(
  pool: AdminTransactionalPool,
  _actor: AdminIdentity
): Promise<SourceParityStatus> {
  try {
    const [
      checkedRows,
      tableRows,
      columnRows,
      constraintRows,
      policyRows,
      enumRows,
      indexRows,
      operationRows,
    ] = await Promise.all([
      pool.query<Row>("SELECT now() AS checked_at"),
      pool.query<Row>(SOURCE_CATALOG_SQL.tables),
      pool.query<Row>(SOURCE_CATALOG_SQL.columns),
      pool.query<Row>(SOURCE_CATALOG_SQL.constraints),
      pool.query<Row>(SOURCE_CATALOG_SQL.policies),
      pool.query<Row>(SOURCE_CATALOG_SQL.enums),
      pool.query<Row>(SOURCE_CATALOG_SQL.indexes),
      pool.query<Row>(SOURCE_CATALOG_SQL.operations, [NATIVE_FUNCTIONS]),
    ]);
    const nativeIssues = await nativeCapabilityIssues(pool);
    const readBoundaryIssues = nativeIssues.filter(
      isReadBoundaryCapabilityIssue
    );
    const schemaIssues = [
      ...compareSourceContract({
        tables: tableRows.rows,
        columns: columnRows.rows,
        constraints: constraintRows.rows,
        policies: policyRows.rows,
        enums: enumRows.rows,
        indexes: indexRows.rows,
      }),
      ...(await scopedReadAuthorityIssues(pool)),
      ...readBoundaryIssues,
    ];
    const executable = new Map(
      operationRows.rows.map(row => [
        String(row.proname),
        hasBoolean(row.executable),
      ])
    );
    const writeIssues = [
      ...NATIVE_FUNCTIONS.flatMap(name =>
        executable.get(name)
          ? []
          : [`${name}: named operation is not executable by the admin runtime`]
      ),
      ...nativeIssues.filter(issue => !isReadBoundaryCapabilityIssue(issue)),
    ];
    const checked = checkedRows.rows[0]?.checked_at;
    const checkedAt =
      checked instanceof Date
        ? checked.toISOString()
        : typeof checked === "string"
          ? checked
          : new Date().toISOString();
    return {
      schema: "circles_app",
      projectRef: MOBILE_SCHEMA.projectRef,
      checkedAt,
      capturedAt: MOBILE_SCHEMA.capturedAt,
      source: "live",
      ready: schemaIssues.length === 0,
      sourceWritesReady: schemaIssues.length === 0 && writeIssues.length === 0,
      issues: [...schemaIssues, ...writeIssues],
      policies: TABLE_POLICIES,
      tableCount: MOBILE_SCHEMA.tables.length,
    };
  } catch {
    return {
      schema: "circles_app",
      projectRef: MOBILE_SCHEMA.projectRef,
      checkedAt: null,
      capturedAt: MOBILE_SCHEMA.capturedAt,
      source: "captured",
      ready: false,
      sourceWritesReady: false,
      issues: ["Live source metadata inspection is unavailable"],
      policies: TABLE_POLICIES,
      tableCount: MOBILE_SCHEMA.tables.length,
    };
  }
}

/**
 * Structural source readiness is bounded and single-flight per pool. Actor,
 * session, role, provider, and resource authority remain uncached and are
 * rechecked for every live page by loadDataPage.
 */
export async function sourceParityStatus(
  pool: AdminTransactionalPool,
  actor: AdminIdentity
): Promise<SourceParityStatus> {
  return cachedSourceReadiness(pool, () =>
    inspectSourceParityStatus(pool, actor)
  );
}
