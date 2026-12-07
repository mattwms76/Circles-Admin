// Author: Grok
import type { AdminQueryClient } from "./types";

type Row = Record<string, unknown>;

const RUNTIME_ROLE = "circles_admin_runtime";
const EXECUTOR_ROLE = "circles_admin_native_executor";
const INITIAL_OWNER_ROUTINE = "provision_initial_owner";
const INITIAL_OWNER_SIGNATURE = "uuid, text, text, text";
const EXPECTED_SEARCH_PATH =
  "search_path=pg_catalog, circles_admin, circles_app";
const MAX_ROLE_EDGE_ROWS = 64;
const MAX_INITIAL_OWNER_ROWS = 2;

export function normalizedBoolean(value: unknown): boolean {
  return value === true || value === "t" || value === "true" || value === 1;
}

export function normalizedWhitespace(value: unknown): string {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

export function settings(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(normalizedWhitespace);
  return typeof value === "string" ? [normalizedWhitespace(value)] : [];
}

export function roleNames(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String) : [];
}

function runtimeRoleIssues(row: Row | undefined): string[] {
  if (!row) return ["Admin runtime role is missing"];
  const issues: string[] = [];
  if (!normalizedBoolean(row.runtime_can_login)) {
    issues.push("Admin runtime must be LOGIN");
  }
  if (normalizedBoolean(row.runtime_inherits)) {
    issues.push("Admin runtime must be NOINHERIT");
  }
  if (normalizedBoolean(row.runtime_is_superuser)) {
    issues.push("Admin runtime must be NOSUPERUSER");
  }
  if (normalizedBoolean(row.runtime_can_create_database)) {
    issues.push("Admin runtime must be NOCREATEDB");
  }
  if (normalizedBoolean(row.runtime_can_create_role)) {
    issues.push("Admin runtime must be NOCREATEROLE");
  }
  if (normalizedBoolean(row.runtime_replication)) {
    issues.push("Admin runtime must be NOREPLICATION");
  }
  if (normalizedBoolean(row.runtime_bypasses_rls)) {
    issues.push("Admin runtime must be NOBYPASSRLS");
  }
  if (!normalizedWhitespace(row.admin_schema_owner)) {
    issues.push("circles_admin schema owner metadata is unavailable");
  }
  return issues;
}

function runtimeRoleEdgeIssues(
  rows: readonly Row[],
  role: Row | undefined
): string[] {
  if (!role) return [];
  const schemaOwner = normalizedWhitespace(role.admin_schema_owner);
  if (!schemaOwner) return [];
  const issues: string[] = [];
  for (const row of rows) {
    const direction = String(row.direction);
    const depth = Number(row.depth);
    const allowedCreatorEdge =
      direction === "incoming" &&
      depth === 1 &&
      String(row.member_name) === schemaOwner &&
      String(row.role_name) === RUNTIME_ROLE &&
      normalizedBoolean(row.admin_option) &&
      !normalizedBoolean(row.inherit_option) &&
      !normalizedBoolean(row.set_option);
    if (allowedCreatorEdge) continue;
    if (direction === "incoming" && depth > 1) {
      issues.push(
        "Admin runtime has an unapproved transitive incoming membership"
      );
    } else if (direction === "outgoing") {
      issues.push("Admin runtime has an unapproved outgoing membership");
    } else {
      issues.push("Admin runtime has an unapproved direct membership edge");
    }
  }
  return [...new Set(issues)];
}

function initialOwnerRoutineIssues(rows: readonly Row[]): string[] {
  const exact = rows.filter(
    row =>
      String(row.proname) === INITIAL_OWNER_ROUTINE &&
      normalizedWhitespace(row.argtypes) === INITIAL_OWNER_SIGNATURE
  );
  if (rows.length !== 1 || exact.length !== 1) {
    return ["Initial owner routine is missing or overloaded"];
  }

  const row = exact[0]!;
  const issues: string[] = [];
  if (!normalizedBoolean(row.prosecdef)) {
    issues.push("Initial owner routine must be SECURITY DEFINER");
  }
  if (String(row.owner_name) !== String(row.schema_owner_name)) {
    issues.push(
      "Initial owner routine owner is not the circles_admin schema owner"
    );
  }
  if (
    !settings(row.function_config).some(
      setting => setting.toLowerCase() === EXPECTED_SEARCH_PATH
    )
  ) {
    issues.push("Initial owner routine requires an explicit safe search_path");
  }
  for (const principal of [
    "public",
    "anon",
    "authenticated",
    "service_role",
    "runtime",
    "executor",
  ] as const) {
    if (normalizedBoolean(row[`${principal}_execute`])) {
      issues.push(
        `Initial owner routine must not grant EXECUTE to ${principal}`
      );
    }
  }
  return issues;
}

/**
 * Inspects bounded pg_catalog metadata required for the runtime role and the
 * schema-owner-only initial owner routine. It is suitable for authenticated
 * readiness only; it neither alters roles nor exposes catalog details.
 */
export async function runtimeBoundaryIssues(
  pool: AdminQueryClient
): Promise<string[]> {
  try {
    const [roleResult, roleEdgeResult, initialOwnerResult] = await Promise.all([
      pool.query<Row>(
        `SELECT runtime.rolcanlogin AS runtime_can_login,
                runtime.rolinherit AS runtime_inherits,
                runtime.rolsuper AS runtime_is_superuser,
                runtime.rolcreatedb AS runtime_can_create_database,
                runtime.rolcreaterole AS runtime_can_create_role,
                runtime.rolreplication AS runtime_replication,
                runtime.rolbypassrls AS runtime_bypasses_rls,
                (
                  SELECT owner.rolname
                  FROM pg_catalog.pg_namespace AS admin_schema
                  JOIN pg_catalog.pg_roles AS owner
                    ON owner.oid = admin_schema.nspowner
                  WHERE admin_schema.nspname = 'circles_admin'
                ) AS admin_schema_owner
           FROM pg_catalog.pg_roles AS runtime
          WHERE runtime.rolname = $1
          LIMIT 1`,
        [RUNTIME_ROLE]
      ),
      pool.query<Row>(
        `WITH RECURSIVE incoming(direction, depth, member_oid, role_oid, admin_option, inherit_option, set_option, path) AS (
             SELECT 'incoming'::text,
                    1,
                    membership.member,
                    membership.roleid,
                    membership.admin_option,
                    membership.inherit_option,
                    membership.set_option,
                    ARRAY[membership.roleid, membership.member]::oid[]
             FROM pg_catalog.pg_auth_members AS membership
             JOIN pg_catalog.pg_roles AS runtime ON runtime.oid = membership.roleid
             WHERE runtime.rolname = $1
             UNION ALL
             SELECT 'incoming'::text,
                    incoming.depth + 1,
                    membership.member,
                    membership.roleid,
                    membership.admin_option,
                    membership.inherit_option,
                    membership.set_option,
                    incoming.path || membership.member
             FROM pg_catalog.pg_auth_members AS membership
             JOIN incoming ON membership.roleid = incoming.member_oid
             WHERE NOT membership.member = ANY(incoming.path)
               AND incoming.depth < 64
           ),
           outgoing(direction, depth, member_oid, role_oid, admin_option, inherit_option, set_option, path) AS (
             SELECT 'outgoing'::text,
                    1,
                    membership.member,
                    membership.roleid,
                    membership.admin_option,
                    membership.inherit_option,
                    membership.set_option,
                    ARRAY[membership.member, membership.roleid]::oid[]
             FROM pg_catalog.pg_auth_members AS membership
             JOIN pg_catalog.pg_roles AS runtime ON runtime.oid = membership.member
             WHERE runtime.rolname = $1
             UNION ALL
             SELECT 'outgoing'::text,
                    outgoing.depth + 1,
                    membership.member,
                    membership.roleid,
                    membership.admin_option,
                    membership.inherit_option,
                    membership.set_option,
                    outgoing.path || membership.roleid
             FROM pg_catalog.pg_auth_members AS membership
             JOIN outgoing ON membership.member = outgoing.role_oid
             WHERE NOT membership.roleid = ANY(outgoing.path)
               AND outgoing.depth < 64
           )
           SELECT edge.direction,
                  edge.depth,
                  member_role.rolname AS member_name,
                  role_role.rolname AS role_name,
                  edge.admin_option,
                  edge.inherit_option,
                  edge.set_option
           FROM (
             SELECT * FROM incoming
             UNION ALL
             SELECT * FROM outgoing
           ) AS edge
           JOIN pg_catalog.pg_roles AS member_role ON member_role.oid = edge.member_oid
           JOIN pg_catalog.pg_roles AS role_role ON role_role.oid = edge.role_oid
          ORDER BY edge.direction, edge.depth, member_role.rolname, role_role.rolname
          LIMIT ${MAX_ROLE_EDGE_ROWS}`,
        [RUNTIME_ROLE]
      ),
      pool.query<Row>(
        `SELECT p.proname,
                pg_catalog.oidvectortypes(p.proargtypes) AS argtypes,
                p.prosecdef,
                owner.rolname AS owner_name,
                schema_owner.rolname AS schema_owner_name,
                p.proconfig AS function_config,
                pg_catalog.has_function_privilege('public', p.oid, 'EXECUTE') AS public_execute,
                pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_execute,
                pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_execute,
                pg_catalog.has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role_execute,
                pg_catalog.has_function_privilege($2::name, p.oid, 'EXECUTE') AS runtime_execute,
                pg_catalog.has_function_privilege($3::name, p.oid, 'EXECUTE') AS executor_execute
           FROM pg_catalog.pg_proc AS p
           JOIN pg_catalog.pg_namespace AS admin_schema
             ON admin_schema.oid = p.pronamespace
           JOIN pg_catalog.pg_roles AS owner ON owner.oid = p.proowner
           JOIN pg_catalog.pg_roles AS schema_owner ON schema_owner.oid = admin_schema.nspowner
          WHERE admin_schema.nspname = 'circles_admin'
            AND p.proname = $1
            AND p.prokind = 'f'
          ORDER BY p.oid
          LIMIT ${MAX_INITIAL_OWNER_ROWS}`,
        [INITIAL_OWNER_ROUTINE, RUNTIME_ROLE, EXECUTOR_ROLE]
      ),
    ]);

    const issues = [
      ...(roleEdgeResult.rows.length >= MAX_ROLE_EDGE_ROWS
        ? ["Admin runtime membership metadata limit reached"]
        : []),
      ...(initialOwnerResult.rows.length >= MAX_INITIAL_OWNER_ROWS
        ? ["Initial owner routine metadata limit reached"]
        : []),
      ...runtimeRoleIssues(roleResult.rows[0]),
      ...runtimeRoleEdgeIssues(roleEdgeResult.rows, roleResult.rows[0]),
      ...initialOwnerRoutineIssues(initialOwnerResult.rows),
    ];
    return [...new Set(issues)];
  } catch {
    return ["Admin runtime boundary metadata inspection is unavailable"];
  }
}
