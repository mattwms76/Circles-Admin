// Author: Grok
import { createHash } from "node:crypto";
import type { AdminQueryClient } from "./types";

export const REPORT_REVIEW_THRESHOLD_CONTRACT =
  "circles-report-review-threshold-v1";
export const REPORT_REVIEW_THRESHOLD_READER_ROLE =
  "circles_admin_report_threshold_reader";
// Pinned from the actual pg_proc.prosrc after the owned PG17 source rehearsal.
export const REPORT_REVIEW_THRESHOLD_BODY_SHA256 =
  "33021ef085473581d2ec91bdb9525b63235343f193c4ea5fa6195636767832ca";
export const REPORT_REVIEW_THRESHOLD_DEFINITION_SHA256 =
  "94b0cdd48b661f1b72f1e6649212910e36731e9291cb010b5ba0164f1c9742cd";
export type ReportThresholdReadiness = {
  ready: boolean;
  contract: typeof REPORT_REVIEW_THRESHOLD_CONTRACT;
  threshold: number | null;
  issues: string[];
};
type Row = Record<string, unknown>;
const ROLE = REPORT_REVIEW_THRESHOLD_READER_ROLE;
const FUNCTION = "read_mobile_report_review_threshold_v1";
const MAX = 64;
export function validReportReviewThreshold(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= 100
  );
}
/** Parent-only data-page projection; inputs must come from authorized current source reads. */
export function deriveAdminReportReviewFlag(
  status: unknown,
  currentOpenReportCount: unknown,
  threshold: number | null
): {
  reviewRequired: boolean | null;
  reviewThreshold: number | null;
  currentOpenReportCount: number | null;
} {
  const certifiedThreshold = validReportReviewThreshold(threshold)
    ? threshold
    : null;
  if (["kept", "removed", "actioned", "dismissed"].includes(String(status))) {
    return {
      reviewRequired: false,
      reviewThreshold: certifiedThreshold,
      currentOpenReportCount: null,
    };
  }
  const count =
    typeof currentOpenReportCount === "number" &&
    Number.isSafeInteger(currentOpenReportCount) &&
    currentOpenReportCount >= 0
      ? currentOpenReportCount
      : null;
  return {
    reviewRequired:
      status === "open" && count !== null && certifiedThreshold !== null
        ? count >= certifiedThreshold
        : null,
    reviewThreshold: certifiedThreshold,
    currentOpenReportCount: count,
  };
}
function result(
  issues: string[],
  threshold: number | null = null
): ReportThresholdReadiness {
  return {
    ready: issues.length === 0,
    contract: REPORT_REVIEW_THRESHOLD_CONTRACT,
    threshold: issues.length === 0 ? threshold : null,
    issues,
  };
}

/**
 * Fresh exact helper/ACL/value enablement, not a deployment/provider receipt.
 * No G06 requirements, cache, default3 or mutation. Parent MUST independently
 * require exact whole-source/runtime readiness, current owner/admin + source-admin,
 * authenticated step-up and atomic desired-state settings/audit serialization.
 * Admin cannot execute the app-only SECURITY DEFINER reader.
 */
export async function readReportReviewThresholdReadiness(
  client: AdminQueryClient
): Promise<ReportThresholdReadiness> {
  try {
    const role = await client.query<Row>(
      `
      SELECT r.rolcanlogin,r.rolsuper,r.rolcreatedb,r.rolcreaterole,r.rolinherit,r.rolreplication,r.rolbypassrls,
        pg_catalog.has_schema_privilege(r.oid,'circles_admin','USAGE') AS schema_usage,
        pg_catalog.has_schema_privilege(r.oid,'circles_admin','CREATE') AS schema_create,
        pg_catalog.has_table_privilege(r.oid,'circles_admin.settings','SELECT') AS table_select,
        pg_catalog.has_table_privilege(r.oid,'circles_admin.settings','INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS table_write,
        pg_catalog.has_column_privilege(r.oid,'circles_admin.settings','singleton','SELECT') AS singleton_select,
        pg_catalog.has_column_privilege(r.oid,'circles_admin.settings','value','SELECT') AS value_select,
        pg_catalog.has_any_column_privilege('circles_app_runtime','circles_admin.settings','SELECT,INSERT,UPDATE,REFERENCES') AS app_columns,
        pg_catalog.has_table_privilege('circles_app_runtime','circles_admin.settings','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS app_table,
        c.relrowsecurity,c.relforcerowsecurity
      FROM pg_catalog.pg_roles r JOIN pg_catalog.pg_class c ON c.oid='circles_admin.settings'::regclass
      WHERE r.rolname=$1 LIMIT 2`,
      [ROLE]
    );
    const functions = await client.query<Row>(
      `
      SELECT p.proname,pg_catalog.pg_get_function_identity_arguments(p.oid) AS args,
        pg_catalog.pg_get_function_result(p.oid) AS result,p.prosecdef,p.provolatile,p.prokind,p.proconfig,p.prosrc,l.lanname,
        pg_catalog.pg_get_functiondef(p.oid) AS definition,p.proisstrict,p.proleakproof,p.proparallel,p.proretset,p.pronargdefaults,
        pg_catalog.pg_get_userbyid(p.proowner) AS owner,
        pg_catalog.has_function_privilege('circles_app_runtime',p.oid,'EXECUTE') AS app_execute,
        (SELECT count(*)=2 FROM pg_catalog.aclexplode(COALESCE(p.proacl,pg_catalog.acldefault('f',p.proowner)))) AND
        NOT EXISTS (SELECT 1 FROM pg_catalog.aclexplode(COALESCE(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
          WHERE a.grantee NOT IN (p.proowner,(SELECT oid FROM pg_catalog.pg_roles WHERE rolname='circles_app_runtime'))
            OR a.grantor<>p.proowner OR a.is_grantable OR a.privilege_type<>'EXECUTE') AS acl_exact
      FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
      JOIN pg_catalog.pg_language l ON l.oid=p.prolang
      WHERE n.nspname='circles_admin' AND p.proname=$1 LIMIT 2`,
      [FUNCTION]
    );
    const edges = await client.query<Row>(
      `
      SELECT granted.rolname AS role_name,member.rolname AS member_name,m.admin_option,m.inherit_option,m.set_option
      FROM pg_catalog.pg_auth_members m JOIN pg_catalog.pg_roles granted ON granted.oid=m.roleid
      JOIN pg_catalog.pg_roles member ON member.oid=m.member
      WHERE granted.rolname=$1 OR member.rolname=$1 LIMIT 64`,
      [ROLE]
    );
    const owned = await client.query<Row>(
      `
      SELECT n.nspname,p.proname FROM pg_catalog.pg_proc p
      JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace JOIN pg_catalog.pg_roles r ON r.oid=p.proowner
      WHERE r.rolname=$1 LIMIT 2`,
      [ROLE]
    );
    const grants = await client.query<Row>(
      `
      SELECT n.nspname,c.relname,''::text AS column_name,a.privilege_type,a.is_grantable
      FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      CROSS JOIN LATERAL pg_catalog.aclexplode(c.relacl) a JOIN pg_catalog.pg_roles r ON r.oid=a.grantee WHERE r.rolname=$1
      UNION ALL
      SELECT n.nspname,c.relname,col.attname,a.privilege_type,a.is_grantable
      FROM pg_catalog.pg_attribute col JOIN pg_catalog.pg_class c ON c.oid=col.attrelid
      JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      CROSS JOIN LATERAL pg_catalog.aclexplode(col.attacl) a JOIN pg_catalog.pg_roles r ON r.oid=a.grantee WHERE r.rolname=$1 LIMIT 64`,
      [ROLE]
    );
    const schemas = await client.query<Row>(
      `
      SELECT n.nspname,a.privilege_type,a.is_grantable,pg_catalog.pg_get_userbyid(n.nspowner) AS owner
      FROM pg_catalog.pg_namespace n CROSS JOIN LATERAL pg_catalog.aclexplode(n.nspacl) a
      JOIN pg_catalog.pg_roles r ON r.oid=a.grantee WHERE r.rolname=$1 LIMIT 64`,
      [ROLE]
    );
    const policies = await client.query<Row>(
      `
      SELECT n.nspname,c.relname,p.polname,p.polcmd,p.polpermissive,
        pg_catalog.pg_get_expr(p.polqual,p.polrelid) AS expression,p.polwithcheck IS NULL AS no_check,
        p.polroles=ARRAY[r.oid] AS role_exact
      FROM pg_catalog.pg_policy p JOIN pg_catalog.pg_class c ON c.oid=p.polrelid
      JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace JOIN pg_catalog.pg_roles r ON r.oid=ANY(p.polroles)
      WHERE r.rolname=$1 LIMIT 64`,
      [ROLE]
    );
    const settings = await client.query<Row>(`
      SELECT value->'reportThreshold' AS threshold,value->>'reportThreshold' AS threshold_text
      FROM circles_admin.settings WHERE singleton=true LIMIT 2`);
    const issues: string[] = [];
    const r = role.rows[0];
    if (
      role.rows.length !== 1 ||
      !r ||
      [
        "rolcanlogin",
        "rolsuper",
        "rolcreatedb",
        "rolcreaterole",
        "rolinherit",
        "rolreplication",
        "rolbypassrls",
        "schema_create",
        "table_select",
        "table_write",
        "app_columns",
        "app_table",
      ].some(k => r[k] !== false) ||
      [
        "schema_usage",
        "singleton_select",
        "value_select",
        "relrowsecurity",
        "relforcerowsecurity",
      ].some(k => r[k] !== true)
    ) {
      issues.push("Threshold reader role/RLS/privilege boundary is incorrect");
    }
    const f = functions.rows[0];
    if (
      functions.rows.length !== 1 ||
      !f ||
      f.args !== "" ||
      f.result !== "integer" ||
      f.prosecdef !== true ||
      f.provolatile !== "v" ||
      f.prokind !== "f" ||
      f.lanname !== "plpgsql" ||
      f.owner !== ROLE ||
      f.app_execute !== true ||
      f.acl_exact !== true ||
      !Array.isArray(f.proconfig) ||
      f.proconfig.length !== 1 ||
      f.proisstrict !== false ||
      f.proleakproof !== false ||
      f.proparallel !== "u" ||
      f.proretset !== false ||
      f.pronargdefaults !== 0 ||
      typeof f.definition !== "string" ||
      createHash("sha256").update(f.definition).digest("hex") !==
        REPORT_REVIEW_THRESHOLD_DEFINITION_SHA256 ||
      f.proconfig[0] !== "search_path=pg_catalog, circles_admin" ||
      typeof f.prosrc !== "string" ||
      createHash("sha256").update(f.prosrc).digest("hex") !==
        REPORT_REVIEW_THRESHOLD_BODY_SHA256
    ) {
      issues.push("Threshold reader exact function contract is unavailable");
    }
    if (
      edges.rows.length > 1 ||
      edges.rows.some(
        e =>
          e.role_name !== ROLE ||
          e.member_name !== "postgres" ||
          e.admin_option !== true ||
          e.inherit_option !== false ||
          e.set_option !== false
      ) ||
      owned.rows.length !== 1 ||
      owned.rows[0]?.nspname !== "circles_admin" ||
      owned.rows[0]?.proname !== FUNCTION
    ) {
      issues.push("Threshold reader ownership or membership is incorrect");
    }
    if (
      grants.rows.length >= MAX ||
      grants.rows.length !== 2 ||
      !["singleton", "value"].every(column =>
        grants.rows.some(
          g =>
            g.nspname === "circles_admin" &&
            g.relname === "settings" &&
            g.column_name === column &&
            g.privilege_type === "SELECT" &&
            g.is_grantable === false
        )
      )
    ) {
      issues.push("Threshold reader relation grants are incorrect");
    }
    if (
      schemas.rows.length !== 1 ||
      schemas.rows[0]?.nspname !== "circles_admin" ||
      schemas.rows[0]?.privilege_type !== "USAGE" ||
      schemas.rows[0]?.is_grantable !== false ||
      schemas.rows[0]?.owner !== "postgres"
    ) {
      issues.push("Threshold reader schema grants are incorrect");
    }
    const p = policies.rows[0];
    if (
      policies.rows.length !== 1 ||
      !p ||
      p.nspname !== "circles_admin" ||
      p.relname !== "settings" ||
      p.polname !== "circles_admin_report_threshold_reader_select" ||
      p.polcmd !== "r" ||
      p.polpermissive !== true ||
      p.expression !== "(singleton = true)" ||
      p.no_check !== true ||
      p.role_exact !== true
    ) {
      issues.push("Threshold reader policy is incorrect");
    }
    const s = settings.rows[0];
    if (
      settings.rows.length !== 1 ||
      !s ||
      !validReportReviewThreshold(s.threshold) ||
      typeof s.threshold_text !== "string" ||
      s.threshold_text !== String(s.threshold)
    ) {
      issues.push("Threshold value is unavailable or malformed");
    }
    return result(
      issues,
      s && validReportReviewThreshold(s.threshold) ? s.threshold : null
    );
  } catch {
    return result(["Threshold metadata inspection is unavailable"]);
  }
}
