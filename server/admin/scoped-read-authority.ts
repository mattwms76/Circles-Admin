import { AdminServiceError } from "./service";
import type {
  AdminIdentity,
  AdminQueryClient,
  AdminTransactionClient,
  AdminTransactionalPool,
} from "./types";

type Row = Record<string, unknown>;

const RUNTIME_ROLE = "circles_admin_runtime";
const EXPECTED_SEARCH_PATH =
  "search_path=pg_catalog, circles_admin, circles_app";
const HELPER_NAME = "scoped_read_allowed";
const HELPER_ARGUMENTS = "uuid, text, text, text, text, integer, text";

export type ScopedReadResource = "circle" | "post" | "stream" | "case";
export type ScopedReadRequirement =
  | "content"
  | "moderator"
  | "stream_moderator";

export type ScopedReadContext = {
  resource: ScopedReadResource;
  resourceId: number;
  requirement: ScopedReadRequirement;
};

function enabled(value: unknown): boolean {
  return value === true || value === "t" || value === "true" || value === 1;
}

function normalized(value: unknown): string {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

function settings(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(normalized);
  return typeof value === "string" ? [normalized(value)] : [];
}

function roleNames(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String) : [];
}

function scopedReadFailure(error: unknown): AdminServiceError {
  if (error instanceof AdminServiceError) return error;
  return new AdminServiceError(503, "Live source data is unavailable");
}

/**
 * Holds the parent-circle shared lock and evaluates the boolean-only volatile
 * owner helper before any final scoped projection. READ COMMITTED is required:
 * if a parent-first removal commits while the helper waits for its parent lock,
 * the helper's post-lock authority/membership query receives a current snapshot
 * and rejects the read. The callback receives the exact same transaction
 * client; it must not resume work through the pool.
 */
export async function withScopedReadAuthority<T>(
  pool: AdminTransactionalPool,
  actor: AdminIdentity,
  appId: string,
  context: ScopedReadContext,
  work: (client: AdminTransactionClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    await client.query("SET LOCAL statement_timeout = '8s'");
    await client.query("SET LOCAL lock_timeout = '8s'");
    const result = await client.query<Row>(
      `SELECT circles_admin.scoped_read_allowed(
         $1::uuid, $2::text, $3::text, $4::text, $5::text, $6::int, $7::text
       ) AS allowed`,
      [
        actor.operatorId,
        actor.openId,
        actor.sessionFingerprint,
        appId,
        context.resource,
        context.resourceId,
        context.requirement,
      ]
    );
    if (!enabled(result.rows[0]?.allowed)) {
      throw new AdminServiceError(
        403,
        "Current source-circle authority is required"
      );
    }
    const value = await work(client);
    await client.query("COMMIT");
    return value;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw scopedReadFailure(error);
  } finally {
    client.release();
  }
}

/**
 * Verifies only bounded catalog facts for the schema-owner scoped-read helper.
 * It never reads function definitions or source identities. The native
 * executor's owned/callable manifest is deliberately outside this check.
 */
export async function scopedReadAuthorityIssues(
  client: AdminQueryClient
): Promise<string[]> {
  try {
    const result = await client.query<Row>(
      `SELECT p.proname,
              pg_catalog.oidvectortypes(p.proargtypes) AS argtypes,
              p.prokind,
              p.prosecdef,
              p.provolatile,
              function_owner.rolname AS function_owner,
              schema_owner.rolname AS schema_owner,
              p.proconfig AS function_config,
              pg_catalog.has_function_privilege($2::name, p.oid, 'EXECUTE') AS runtime_execute,
              pg_catalog.has_function_privilege('public', p.oid, 'EXECUTE') AS public_execute,
              pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_execute,
              pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_execute,
              pg_catalog.has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role_execute,
              ARRAY(
                SELECT grantee.rolname
                FROM pg_catalog.aclexplode(
                  COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))
                ) AS acl
                JOIN pg_catalog.pg_roles grantee ON grantee.oid = acl.grantee
                WHERE acl.privilege_type = 'EXECUTE'
                  AND acl.grantee <> p.proowner
                ORDER BY grantee.rolname
              )::text[] AS named_execute_grantees
         FROM pg_catalog.pg_proc p
         JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
         JOIN pg_catalog.pg_roles function_owner ON function_owner.oid = p.proowner
         JOIN pg_catalog.pg_roles schema_owner ON schema_owner.oid = n.nspowner
        WHERE n.nspname = $1
          AND p.proname = $3
          AND p.prokind = 'f'
        ORDER BY p.oid
        LIMIT 2`,
      ["circles_admin", RUNTIME_ROLE, HELPER_NAME]
    );
    if (result.rows.length !== 1) {
      return ["Scoped read authority helper is missing or overloaded"];
    }
    const helper = result.rows[0]!;
    const issues: string[] = [];
    if (normalized(helper.argtypes) !== HELPER_ARGUMENTS) {
      issues.push("Scoped read authority helper signature differs");
    }
    if (!enabled(helper.prosecdef)) {
      issues.push("Scoped read authority helper must be SECURITY DEFINER");
    }
    if (String(helper.provolatile) !== "v") {
      issues.push("Scoped read authority helper volatility differs");
    }
    if (String(helper.function_owner) !== String(helper.schema_owner)) {
      issues.push(
        "Scoped read authority helper owner differs from schema owner"
      );
    }
    if (
      !settings(helper.function_config).some(
        setting => setting.toLowerCase() === EXPECTED_SEARCH_PATH
      )
    ) {
      issues.push("Scoped read authority helper safe search_path is missing");
    }
    if (!enabled(helper.runtime_execute)) {
      issues.push("Scoped read authority helper runtime EXECUTE is missing");
    }
    if (
      enabled(helper.public_execute) ||
      enabled(helper.anon_execute) ||
      enabled(helper.authenticated_execute) ||
      enabled(helper.service_role_execute)
    ) {
      issues.push(
        "Scoped read authority helper has an unapproved EXECUTE grant"
      );
    }
    const named = roleNames(helper.named_execute_grantees).sort();
    if (named.length !== 1 || named[0] !== RUNTIME_ROLE) {
      issues.push("Scoped read authority helper named EXECUTE grants differ");
    }
    return issues;
  } catch {
    return ["Scoped read authority metadata inspection is unavailable"];
  }
}
