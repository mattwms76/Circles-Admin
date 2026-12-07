// Author: Grok
import historicalContracts from "./parity-capability-contracts.generated.json";
import productContracts from "./approved-product-capability-contracts.generated.json";
import currentSource from "../../shared/mobile-schema-source-b22afaf8.generated.json";
import { APPROVED_PRODUCTS_MOBILE_SCHEMA } from "../../shared/mobile-schema-current";
import { normalizedWhitespace } from "./runtime-boundary";
import type { AdminQueryClient } from "./types";

type Row = Record<string, unknown>;
export type NativeCohort =
  | "G09"
  | "G10"
  | "G11"
  | "G08"
  | "hold"
  | "G13"
  | "G14"
  | "productReplay"
  | "thresholdAuthority";
const contracts = {
  ...historicalContracts,
  contracts: {
    ...historicalContracts.contracts,
    ...productContracts.contracts,
  },
  groups: { ...historicalContracts.groups, ...productContracts.groups },
  policies: { ...historicalContracts.policies, ...productContracts.policies },
  grants: { ...historicalContracts.grants, ...productContracts.grants },
};
export type NativePolicyOverlay = {
  schemaname: string;
  tablename: string;
  policyname: string;
  permissive: string;
  roles: string;
  cmd: string;
  qual: string | null;
  with_check: string | null;
};
export const NATIVE_POLICY_OVERLAY_CONTRACTS: readonly NativePolicyOverlay[] =
  Object.values(contracts.policies).flat();
export const NATIVE_COHORT_CONTRACTS = contracts;

export function installedNativeCohorts(
  rows: readonly Row[]
): Set<NativeCohort> {
  const present = new Set(rows.map(row => String(row.proname)));
  const cohorts = new Set<NativeCohort>();
  for (const group of [
    "G09",
    "G10",
    "G08",
    "G13",
    "G14",
    "productReplay",
    "thresholdAuthority",
  ] as const) {
    if (contracts.groups[group].some(name => present.has(name)))
      cohorts.add(group);
  }
  // G11 replaces replay and hold helpers; names alone cannot distinguish it
  // from old004/hold001. Body identity determines which finite cohort to inspect.
  const replay = rows.find(row => row.proname === "native_assert_replay");
  const restore = rows.find(row => row.proname === "native_post_restore");
  if (
    replay?.body_sha256 ===
      variant("native_assert_replay", "G11")?.bodySha256 ||
    restore?.body_sha256 === variant("native_post_restore", "G11")?.bodySha256
  )
    cohorts.add("G11");
  const moderation = rows.find(
    row => row.proname === "native_moderation_resolve"
  );
  if (
    moderation?.body_sha256 ===
    variant("native_moderation_resolve", "historical-hold001")?.bodySha256
  ) {
    cohorts.add("hold");
  }
  return cohorts;
}

export function variant(name: string, cohort: string) {
  return (
    contracts.contracts as Record<
      string,
      {
        variants: Array<{
          bodySha256: string;
          definitionSha256?: string | null;
          returnType?: string;
          language?: string;
          volatility?: string;
          cohort: string;
          argtypes?: string;
          argumentNames?: string[];
        }>;
      }
    >
  )[name]?.variants.find(item => item.cohort === cohort);
}

export function nativeBodyIssues(
  rows: readonly Row[],
  cohorts: ReadonlySet<NativeCohort>
): string[] {
  const issues: string[] = [];
  for (const row of rows) {
    const name = String(row.proname);
    if (!(name in contracts.contracts)) continue;
    const cohort =
      name === "native_assert_replay" && cohorts.has("G11")
        ? "G11"
        : name === "native_moderation_resolve" && cohorts.has("hold")
          ? "historical-hold001"
          : ["native_post_restore", "native_post_removal_hold"].includes(name)
            ? cohorts.has("G11")
              ? "G11"
              : "historical-hold001"
            : (contracts.contracts as Record<string, { group: string }>)[name]!
                  .group === "base"
              ? "app-binding004"
              : (contracts.contracts as Record<string, { group: string }>)[
                  name
                ]!.group;
    const expected = variant(name, cohort);
    if (
      !expected ||
      row.body_sha256 !== expected.bodySha256 ||
      (expected.definitionSha256 &&
        row.definition_sha256 !== expected.definitionSha256)
    ) {
      issues.push(
        `${name}: body definition differs from the immutable approved ${cohort} provenance`
      );
    }
    if (
      expected &&
      ((expected.returnType &&
        normalizedWhitespace(row.return_type) !== expected.returnType) ||
        (expected.language && row.language_name !== expected.language) ||
        (expected.volatility && row.provolatile !== expected.volatility) ||
        (expected.argumentNames &&
          canonical(row.argument_names) !==
            canonical(expected.argumentNames)) ||
        Number(row.pronargdefaults) !== 0 ||
        row.proisstrict !== false ||
        row.proleakproof !== false ||
        row.proparallel !== "u" ||
        row.proretset !== (name === "native_require_actor"))
    )
      issues.push(
        `${name}: return/language/volatility/default/strict/parallel contract differs`
      );
  }
  for (const group of [
    "G09",
    "G10",
    "G11",
    "G08",
    "G13",
    "G14",
    "productReplay",
    "thresholdAuthority",
  ] as const) {
    if (
      cohorts.has(group) &&
      contracts.groups[group].some(
        name => !rows.some(row => row.proname === name)
      )
    ) {
      issues.push(
        `${group}: prepared capability bundle is only partly installed`
      );
    }
  }
  if (cohorts.has("G11") && !cohorts.has("G09"))
    issues.push("G11: exact G09 dependency bundle is required");
  if ((cohorts.has("G11") || cohorts.has("G10")) && !cohorts.has("G09"))
    issues.push("G10: exact G09 dependency bundle is required");
  if (cohorts.has("G11") && !cohorts.has("G10"))
    issues.push("G11: exact G10 dependency bundle is required");
  if (
    cohorts.has("productReplay") &&
    (!cohorts.has("G13") || !cohorts.has("G14"))
  )
    issues.push(
      "Product replay requires both exact approved badge/pause bundles"
    );
  if (
    (cohorts.has("G13") || cohorts.has("G14")) &&
    !["G09", "G10", "G11"].every(group => cohorts.has(group as NativeCohort))
  )
    issues.push(
      "Approved product actions require exact G09/G10/G11 dependencies"
    );
  return issues;
}

/** Descriptor candidates are never authority: callers must first validate exact capabilities. */
export function approvedNativePolicyOverlays(
  functionNames: readonly string[],
  options: { removalHold?: boolean; g11?: boolean } = {}
): readonly NativePolicyOverlay[] {
  const groups: NativeCohort[] = [];
  for (const group of ["G09", "G10", "G08", "G13", "G14"] as const) {
    if (contracts.groups[group].some(name => functionNames.includes(name)))
      groups.push(group);
  }
  if (options.g11) groups.push("G11");
  if (options.removalHold) groups.push("hold");
  return groups.flatMap(group => contracts.policies[group]);
}

const dependencyTables: Record<string, readonly string[]> = {
  G13: ["users", "circles"],
  G14: ["users", "circles", "streams", "activeHostLeases", "liveSignals"],
  productReplay: ["users", "circles"],
  thresholdAuthority: ["users"],
  G09: [
    "users",
    "accountSuspensions",
    "safetyReports",
    "safetyAdminActions",
    "streams",
    "activeHostLeases",
    "liveSignals",
  ],
  G10: [
    "users",
    "posts",
    "moderationCases",
    "moderationAppeals",
    "contentTakedowns",
    "safetyReports",
    "safetyAdminActions",
  ],
  G11: [
    "activityItems",
    "circles",
    "comments",
    "contentTakedowns",
    "mediaDeletionJobs",
    "moderationAppeals",
    "moderationCases",
    "postVideoPosters",
    "posts",
    "safetyAdminActions",
    "socialUploads",
  ],
  G08: [
    "users",
    "circles",
    "posts",
    "activeHostLeases",
    "userAgeRecords",
    "userBlocks",
    "accountSuspensions",
    "contentTakedowns",
    "follows",
    "activityItems",
    "socialUploads",
  ],
};
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const row = value as Row;
    return `{${Object.keys(row)
      .sort()
      .map(key => `${JSON.stringify(key)}:${canonical(row[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

/** Current prepared bundles require exact dependency catalog, never count/name-only activation. */
export async function nativeDependencyCatalogIssues(
  client: AdminQueryClient,
  cohorts: ReadonlySet<NativeCohort>
): Promise<string[]> {
  const tables = [
    ...new Set([...cohorts].flatMap(cohort => dependencyTables[cohort] ?? [])),
  ];
  if (!tables.length) return [];
  const expectedTables = currentSource.tables.filter(table =>
    tables.includes(table.table_name)
  );
  const enumNames = [
    ...new Set(
      expectedTables.flatMap(table =>
        table.columns
          .filter(column => column.udt_schema === "circles_app")
          .map(column => column.udt_name)
      )
    ),
  ];
  try {
    const result = await client.query<Row>(
      `WITH rel AS (
      SELECT c.oid,c.relname,n.nspname,c.relrowsecurity,c.relforcerowsecurity
      FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='circles_app' AND c.relkind='r' AND c.relowner=n.nspowner AND c.relname=ANY($1::text[])
    ), tab AS (
      SELECT r.relname,jsonb_build_object('table_name',r.relname,'rls_enabled',r.relrowsecurity,'rls_forced',r.relforcerowsecurity,
        'columns',COALESCE((SELECT jsonb_agg(jsonb_build_object(
          'name',a.attname,'type',CASE WHEN t.typtype='e' THEN 'USER-DEFINED' ELSE pg_catalog.format_type(a.atttypid,NULL) END,
          'default',pg_catalog.pg_get_expr(d.adbin,d.adrelid),'identity',CASE a.attidentity WHEN 'a' THEN 'ALWAYS' WHEN 'd' THEN 'BY DEFAULT' ELSE NULL END,
          'nullable',CASE WHEN a.attnotnull THEN 'NO' ELSE 'YES' END,'udt_name',t.typname,'udt_schema',tn.nspname,
          'maxLength',CASE WHEN t.typname IN ('varchar','bpchar') THEN a.atttypmod-4 ELSE NULL END) ORDER BY a.attnum)
          FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_type t ON t.oid=a.atttypid JOIN pg_catalog.pg_namespace tn ON tn.oid=t.typnamespace
          LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid=r.oid AND a.attnum>0 AND NOT a.attisdropped),'[]'::jsonb),
        'constraints',COALESCE((SELECT jsonb_agg(jsonb_build_object('schema_name',r.nspname,'table_name',r.relname,'constraint_name',c.conname,'constraint_type',c.contype,'validated',c.convalidated,
          'definition',pg_catalog.pg_get_constraintdef(c.oid,true)) ORDER BY c.conname) FROM pg_catalog.pg_constraint c WHERE c.conrelid=r.oid),'[]'::jsonb),
        'indexes',COALESCE((SELECT jsonb_agg(jsonb_build_object('table_name',r.relname,'index_name',c.relname,'is_unique',i.indisunique,
          'constraint_backed',EXISTS(SELECT 1 FROM pg_catalog.pg_constraint z WHERE z.conindid=i.indexrelid), 'definition',pg_catalog.pg_get_indexdef(i.indexrelid)) ORDER BY c.relname)
          FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class c ON c.oid=i.indexrelid WHERE i.indrelid=r.oid),'[]'::jsonb)) AS item FROM rel r
    ), en AS (
      SELECT t.typname,jsonb_build_object('schema_name',n.nspname,'type_name',t.typname,'values',jsonb_agg(e.enumlabel ORDER BY e.enumsortorder)) AS item
      FROM pg_catalog.pg_type t JOIN pg_catalog.pg_namespace n ON n.oid=t.typnamespace JOIN pg_catalog.pg_enum e ON e.enumtypid=t.oid
      WHERE n.nspname='circles_app' AND t.typname=ANY($2::text[]) GROUP BY n.nspname,t.typname
    ) SELECT jsonb_build_object('tables',COALESCE((SELECT jsonb_agg(item ORDER BY relname) FROM tab),'[]'::jsonb),
      'enums',COALESCE((SELECT jsonb_agg(item ORDER BY typname) FROM en),'[]'::jsonb)) AS dependency_catalog,
      NOT EXISTS(SELECT 1 FROM pg_catalog.pg_index i JOIN rel r ON r.oid=i.indrelid WHERE NOT i.indisvalid OR NOT i.indisready OR NOT i.indislive) AS dependency_indexes_valid
      LIMIT 1`,
      [tables, enumNames]
    );
    const actualCatalog = result.rows[0]?.dependency_catalog;
    const actualTables =
      actualCatalog && typeof actualCatalog === "object"
        ? ((
            actualCatalog as {
              tables?: Array<{
                table_name: string;
                columns: Array<{ name: string }>;
              }>;
            }
          ).tables ?? [])
        : [];
    const productMarker = actualTables.some(table =>
      table.columns.some(
        column =>
          (table.table_name === "users" &&
            column.name === "operatorVerified") ||
          (table.table_name === "circles" && column.name === "paused")
      )
    );
    const sourceContract = productMarker
      ? APPROVED_PRODUCTS_MOBILE_SCHEMA
      : currentSource;
    const selectedTables = sourceContract.tables.filter(table =>
      tables.includes(table.table_name)
    );
    const expected = selectedTables.map(table => ({
      table_name: table.table_name,
      rls_enabled: table.rls_enabled,
      rls_forced: table.rls_forced,
      columns: table.columns,
      constraints: table.constraints,
      indexes: table.indexes,
    }));
    return result.rows[0]?.dependency_indexes_valid === true &&
      canonical(result.rows[0]?.dependency_catalog) ===
        canonical({
          tables: expected,
          enums: sourceContract.enums.filter(item =>
            enumNames.includes(item.type_name)
          ),
        })
      ? []
      : [
          "Prepared native dependency catalog differs from exact actual49 source",
        ];
  } catch {
    return ["Prepared native dependency catalog inspection is unavailable"];
  }
}
