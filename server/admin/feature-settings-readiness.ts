// Author: Grok
import { createHash } from "node:crypto";
import type { AdminQueryClient } from "./types";

export const FEATURE_SETTINGS_CONTRACT =
  "circles-feature-settings-v2-admission";
export const FEATURE_SETTINGS_READER_BODY_SHA256 =
  "c53b2062d753cc51b42e3c25c53c5071b149e1fe8df75edd852271795745ab87";
export const FEATURE_SETTING_KEYS = [
  "registrationsOpen",
  "circleCreationEnabled",
  "liveStreamingEnabled",
  "maintenanceMode",
  "maxUploadMb",
] as const;

/** Server-only, operator-reviewed evidence; not inferred from presence/env/source version. */
export type FeatureSettingsAcceptance = {
  contract: typeof FEATURE_SETTINGS_CONTRACT;
  sourceManifestSha256: string;
  consumerArtifactSha256: string;
  deploymentId: string;
  acceptedAt: string;
  admissionSemantics: "statement-snapshot-not-commit-cancellation";
  externalStorageSemantics: "admission-and-claim-recheck-not-provider-rollback";
};
export type FeatureSettingsRequirements = {
  /** Parent config must supply an exact server-only opt-in; absent stays off. */
  enabled: string | undefined;
  acceptance: FeatureSettingsAcceptance | null;
  /** These must come from the independently verified deployed candidate, not this module. */
  expected: {
    sourceManifestSha256: string;
    consumerArtifactSha256: string;
    deploymentId: string;
  } | null;
};
export type FeatureSettingsReadiness = {
  ready: boolean;
  contract: typeof FEATURE_SETTINGS_CONTRACT;
  issues: string[];
};

const READER_ROLE = "circles_admin_feature_reader";
const APP_ROLE = "circles_app_runtime";
const HASH = /^[a-f0-9]{64}$/;
const MAX_METADATA_ROWS = 64;
type Row = Record<string, unknown>;

/** Evidence binds exact candidate/deployment identity; this does not verify provider/device proof. */
export function featureSettingsAcceptanceIssues(
  requirements: FeatureSettingsRequirements,
  now = new Date()
): string[] {
  if (requirements.enabled !== "true")
    return ["Feature settings rollout is not opted in"];
  const receipt = requirements.acceptance;
  const expected = requirements.expected;
  if (!receipt || !expected)
    return ["Feature settings acceptance is unavailable"];
  const acceptedAt = Date.parse(receipt.acceptedAt);
  if (
    receipt.contract !== FEATURE_SETTINGS_CONTRACT ||
    !HASH.test(receipt.sourceManifestSha256) ||
    !HASH.test(receipt.consumerArtifactSha256) ||
    receipt.sourceManifestSha256 !== expected.sourceManifestSha256 ||
    receipt.consumerArtifactSha256 !== expected.consumerArtifactSha256 ||
    !/^[A-Za-z0-9._:-]{1,128}$/.test(receipt.deploymentId) ||
    receipt.deploymentId !== expected.deploymentId ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(receipt.acceptedAt) ||
    !Number.isFinite(acceptedAt) ||
    acceptedAt > now.getTime() ||
    receipt.admissionSemantics !==
      "statement-snapshot-not-commit-cancellation" ||
    receipt.externalStorageSemantics !==
      "admission-and-claim-recheck-not-provider-rollback"
  )
    return ["Feature settings acceptance does not match the deployed contract"];
  return [];
}

function result(issues: string[]): FeatureSettingsReadiness {
  return {
    ready: issues.length === 0,
    contract: FEATURE_SETTINGS_CONTRACT,
    issues,
  };
}

/**
 * Fresh, read-only inspection. No success cache, setting defaults or activation.
 * Parent must ALSO retain exact whole-source/runtime readiness, actor/session/MFA,
 * request-digest audit and settings FOR UPDATE desired-state serialization.
 * This helper deliberately cannot execute the app-only reader as Admin runtime.
 */
export async function readFeatureSettingsReadiness(
  client: AdminQueryClient,
  requirements: FeatureSettingsRequirements,
  now = new Date()
): Promise<FeatureSettingsReadiness> {
  const acceptanceIssues = featureSettingsAcceptanceIssues(requirements, now);
  if (acceptanceIssues.length) return result(acceptanceIssues);
  try {
    const role = await client.query<Row>(
      `SELECT r.rolcanlogin, r.rolsuper, r.rolcreatedb, r.rolcreaterole,
              r.rolinherit, r.rolreplication, r.rolbypassrls,
              pg_catalog.has_schema_privilege(r.oid, 'circles_admin', 'USAGE') AS schema_usage,
              pg_catalog.has_schema_privilege(r.oid, 'circles_admin', 'CREATE') AS schema_create,
              pg_catalog.has_table_privilege(r.oid, 'circles_admin.settings', 'SELECT') AS table_select,
              pg_catalog.has_table_privilege(r.oid, 'circles_admin.settings', 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS table_write,
              pg_catalog.has_column_privilege(r.oid, 'circles_admin.settings', 'singleton', 'SELECT') AS singleton_select,
              pg_catalog.has_column_privilege(r.oid, 'circles_admin.settings', 'value', 'SELECT') AS value_select,
              pg_catalog.has_any_column_privilege('circles_app_runtime', 'circles_admin.settings', 'SELECT,INSERT,UPDATE,REFERENCES') AS app_columns,
              pg_catalog.has_table_privilege('circles_app_runtime', 'circles_admin.settings', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS app_table,
              c.relrowsecurity, c.relforcerowsecurity
         FROM pg_catalog.pg_roles r
         JOIN pg_catalog.pg_class c ON c.oid = 'circles_admin.settings'::regclass
        WHERE r.rolname = $1 LIMIT 2`,
      [READER_ROLE]
    );
    const functions = await client.query<Row>(
      `SELECT p.proname, pg_catalog.pg_get_function_identity_arguments(p.oid) AS args,
              pg_catalog.pg_get_function_result(p.oid) AS result, p.prosecdef,
              p.provolatile, p.prokind, p.proconfig, p.prosrc, l.lanname,
              pg_catalog.pg_get_userbyid(p.proowner) AS owner,
              pg_catalog.has_function_privilege($1::name, p.oid, 'EXECUTE') AS app_execute,
              NOT EXISTS (
                SELECT 1 FROM pg_catalog.aclexplode(COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
                WHERE a.grantee NOT IN (p.proowner, (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = $1))
                   OR a.is_grantable
              ) AS acl_exact
         FROM pg_catalog.pg_proc p
         JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
         JOIN pg_catalog.pg_language l ON l.oid = p.prolang
        WHERE n.nspname = 'circles_admin' AND p.proname = 'read_mobile_feature_settings_v2'
        LIMIT 2`,
      [APP_ROLE]
    );
    const edges = await client.query<Row>(
      `SELECT m.roleid, m.member, granted_role.rolname AS role_name,
              member_role.rolname AS member_name,
              m.admin_option, m.inherit_option, m.set_option,
              pg_catalog.pg_get_userbyid(n.nspowner) AS schema_owner
         FROM pg_catalog.pg_auth_members m
         JOIN pg_catalog.pg_roles r ON r.oid IN (m.roleid, m.member)
         JOIN pg_catalog.pg_roles granted_role ON granted_role.oid=m.roleid
         JOIN pg_catalog.pg_roles member_role ON member_role.oid=m.member
         JOIN pg_catalog.pg_namespace n ON n.nspname='circles_admin'
        WHERE r.rolname = $1 LIMIT 64`,
      [READER_ROLE]
    );
    const owned = await client.query<Row>(
      `SELECT n.nspname, p.proname FROM pg_catalog.pg_proc p
         JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
         JOIN pg_catalog.pg_roles r ON r.oid = p.proowner
        WHERE r.rolname = $1 LIMIT 2`,
      [READER_ROLE]
    );
    const grants = await client.query<Row>(
      `SELECT n.nspname, c.relname, ''::text AS column_name, acl.privilege_type, acl.is_grantable
         FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
         CROSS JOIN LATERAL pg_catalog.aclexplode(c.relacl) acl
         JOIN pg_catalog.pg_roles r ON r.oid = acl.grantee
        WHERE r.rolname = $1
        UNION ALL
       SELECT n.nspname, c.relname, a.attname, acl.privilege_type, acl.is_grantable
         FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
         JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
         CROSS JOIN LATERAL pg_catalog.aclexplode(a.attacl) acl
         JOIN pg_catalog.pg_roles r ON r.oid = acl.grantee
        WHERE r.rolname = $1 LIMIT 64`,
      [READER_ROLE]
    );
    const policy = await client.query<Row>(
      `SELECT p.polcmd, p.polpermissive, pg_catalog.pg_get_expr(p.polqual, p.polrelid) AS expression,
              p.polwithcheck IS NULL AS no_check, p.polroles = ARRAY[r.oid] AS role_exact
         FROM pg_catalog.pg_policy p JOIN pg_catalog.pg_roles r ON r.rolname = $1
        WHERE p.polrelid = 'circles_admin.settings'::regclass
          AND p.polname = 'circles_admin_feature_reader_select' LIMIT 2`,
      [READER_ROLE]
    );
    const settings = await client.query<Row>(
      `SELECT value, value->>'maxUploadMb' AS max_upload_text
         FROM circles_admin.settings WHERE singleton = true LIMIT 2`
    );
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
      issues.push(
        "Feature reader role, RLS or source privilege boundary is incorrect"
      );
    }
    const f = functions.rows[0];
    if (
      functions.rows.length !== 1 ||
      !f ||
      f.args !== "" ||
      f.result !== "jsonb" ||
      f.prosecdef !== true ||
      f.provolatile !== "v" ||
      f.prokind !== "f" ||
      f.lanname !== "plpgsql" ||
      f.owner !== READER_ROLE ||
      f.app_execute !== true ||
      f.acl_exact !== true ||
      !Array.isArray(f.proconfig) ||
      f.proconfig.length !== 1 ||
      f.proconfig[0] !== "search_path=pg_catalog, circles_admin" ||
      typeof f.prosrc !== "string" ||
      createHash("sha256").update(f.prosrc).digest("hex") !==
        FEATURE_SETTINGS_READER_BODY_SHA256
    ) {
      issues.push("Feature reader exact function contract is unavailable");
    }
    if (
      edges.rows.length > 1 ||
      edges.rows.some(
        edge =>
          edge.role_name !== READER_ROLE ||
          edge.member_name !== edge.schema_owner ||
          edge.schema_owner !== "postgres" ||
          edge.admin_option !== true ||
          edge.inherit_option !== false ||
          edge.set_option !== false
      ) ||
      owned.rows.length !== 1 ||
      owned.rows[0]?.nspname !== "circles_admin" ||
      owned.rows[0]?.proname !== "read_mobile_feature_settings_v2"
    ) {
      issues.push("Feature reader ownership or role membership is incorrect");
    }
    if (
      grants.rows.length >= MAX_METADATA_ROWS ||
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
      issues.push("Feature reader has unexpected relation grants");
    }
    const p = policy.rows[0];
    if (
      policy.rows.length !== 1 ||
      !p ||
      p.polcmd !== "r" ||
      p.polpermissive !== true ||
      p.expression !== "(singleton = true)" ||
      p.no_check !== true ||
      p.role_exact !== true
    ) {
      issues.push("Feature reader policy contract is incorrect");
    }
    if (
      settings.rows.length !== 1 ||
      !validSettingsProjection(settings.rows[0]?.value) ||
      typeof settings.rows[0]?.max_upload_text !== "string" ||
      !/^[0-9]{1,2}$/.test(settings.rows[0].max_upload_text)
    ) {
      issues.push("Feature settings value is unavailable or malformed");
    }
    return result(issues);
  } catch {
    return result(["Feature settings metadata inspection is unavailable"]);
  }
}

/** Raw Admin settings may contain branding; only these five values are assessed. */
function validSettingsProjection(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const row = value as Row;
  return (
    FEATURE_SETTING_KEYS.slice(0, 4).every(k => typeof row[k] === "boolean") &&
    typeof row.maxUploadMb === "number" &&
    Number.isInteger(row.maxUploadMb) &&
    row.maxUploadMb >= 1 &&
    row.maxUploadMb <= 20
  );
}
