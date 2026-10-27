import type { Pool } from "pg";

type Row = Record<string, unknown>;

type LegacyFunctionContract = {
  readonly name: string;
  readonly argtypes: string;
  readonly runtimeCallable: boolean;
};

/**
 * Immutable legacy-stage catalog snapshot for the approved installed bundle.
 *
 * This deliberately does not import the evolving successor capability module.
 * Prepared maintenance runs before 004_native_application_binding.sql, so the
 * catalog must retain these sealed legacy signatures until the separately
 * approved successor transaction replaces them. The successor is checked by a
 * separate, exact known-stage assertion in rehearse-prepared-maintenance-catalog.
 */
const LEGACY_FUNCTION_CONTRACTS: readonly LegacyFunctionContract[] = [
  {
    name: "native_require_actor",
    argtypes: "uuid, text, text",
    runtimeCallable: false,
  },
  {
    name: "native_append_audit",
    argtypes:
      "uuid, text, text, integer, uuid, text, text, text, text, text, jsonb",
    runtimeCallable: false,
  },
  {
    name: "native_profile_correct",
    argtypes: "uuid, text, text, uuid, text, text, integer, text, text, text",
    runtimeCallable: true,
  },
  {
    name: "native_circle_home",
    argtypes: "uuid, text, text, uuid, text, text, integer, text, jsonb",
    runtimeCallable: true,
  },
  {
    name: "native_circle_pin",
    argtypes: "uuid, text, text, uuid, text, text, integer, integer",
    runtimeCallable: true,
  },
  {
    name: "native_membership_approve",
    argtypes: "uuid, text, text, uuid, text, text, integer, integer",
    runtimeCallable: true,
  },
  {
    name: "native_membership_role",
    argtypes: "uuid, text, text, uuid, text, text, integer, integer, text",
    runtimeCallable: true,
  },
  {
    name: "native_membership_remove",
    argtypes: "uuid, text, text, uuid, text, text, integer, integer",
    runtimeCallable: true,
  },
  {
    name: "native_moderation_resolve",
    argtypes: "uuid, text, text, uuid, text, text, integer, integer, text",
    runtimeCallable: true,
  },
  {
    name: "native_stream_force_end",
    argtypes: "uuid, text, text, uuid, text, text, integer",
    runtimeCallable: true,
  },
  {
    name: "native_circle_home_read",
    argtypes: "uuid, text, text, integer",
    runtimeCallable: true,
  },
  {
    name: "native_assert_replay",
    argtypes: "uuid, text, text, text, integer, integer",
    runtimeCallable: true,
  },
] as const;

const EXECUTOR_ROLE = "circles_admin_native_executor";
const RUNTIME_ROLE = "circles_admin_runtime";
const EXPECTED_SEARCH_PATH =
  "search_path=pg_catalog, circles_admin, circles_app";

type LegacyFunctionRow = Row & {
  proname: string;
  argtypes: string;
  prokind: string;
  prosecdef: boolean;
  owner_name: string;
  function_config: string[] | string | null;
  runtime_execute: boolean;
  public_execute: boolean;
  named_execute_grantees: string[] | null;
};

type ExecutorOwnedRow = Row & {
  schema_name: string;
  proname: string;
  argtypes: string;
};

function normalized(value: unknown): string {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

function enabled(value: unknown): boolean {
  return value === true || value === "t" || value === "true" || value === 1;
}

function settings(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(normalized);
  return typeof value === "string" ? [normalized(value)] : [];
}

function grantees(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String).sort() : [];
}

/**
 * Verify the complete legacy native callable surface before 004 is installed.
 * Role, relation, policy, and direct-privilege sealing remain independently
 * covered by the current source checker; the source checker is then required
 * to emit exactly the known twelve successor-stage findings and nothing else.
 */
export async function legacyNativeBaselineIssues(
  pool: Pool
): Promise<string[]> {
  const functionNames = LEGACY_FUNCTION_CONTRACTS.map(
    contract => contract.name
  );
  const [functionResult, executorOwnedResult] = await Promise.all([
    pool.query<LegacyFunctionRow>(
      `SELECT p.proname,
              pg_catalog.oidvectortypes(p.proargtypes) AS argtypes,
              p.prokind,
              p.prosecdef,
              owner.rolname AS owner_name,
              p.proconfig AS function_config,
              pg_catalog.has_function_privilege($2::name, p.oid, 'EXECUTE') AS runtime_execute,
              pg_catalog.has_function_privilege('public', p.oid, 'EXECUTE') AS public_execute,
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
         JOIN pg_catalog.pg_roles owner ON owner.oid = p.proowner
        WHERE n.nspname = 'circles_admin'
          AND p.proname = ANY($1::text[])
          AND p.prokind = 'f'
        ORDER BY p.proname, p.oid
        LIMIT 32`,
      [functionNames, RUNTIME_ROLE]
    ),
    pool.query<ExecutorOwnedRow>(
      `SELECT n.nspname AS schema_name,
              p.proname,
              pg_catalog.oidvectortypes(p.proargtypes) AS argtypes
         FROM pg_catalog.pg_proc p
         JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
         JOIN pg_catalog.pg_roles owner ON owner.oid = p.proowner
        WHERE owner.rolname = $1
        ORDER BY n.nspname, p.proname, p.oid
        LIMIT 32`,
      [EXECUTOR_ROLE]
    ),
  ]);

  const issues: string[] = [];
  for (const contract of LEGACY_FUNCTION_CONTRACTS) {
    const matches = functionResult.rows.filter(
      row => row.proname === contract.name
    );
    const exact = matches.filter(
      row => normalized(row.argtypes) === contract.argtypes
    );
    if (matches.length !== 1 || exact.length !== 1) {
      issues.push(
        `${contract.name}: legacy signature is missing or overloaded`
      );
      continue;
    }
    const row = exact[0]!;
    if (row.prokind !== "f") {
      issues.push(`${contract.name}: legacy object is not a function`);
    }
    if (row.owner_name !== EXECUTOR_ROLE) {
      issues.push(`${contract.name}: legacy owner is not the native executor`);
    }
    if (!enabled(row.prosecdef)) {
      issues.push(`${contract.name}: legacy SECURITY DEFINER is required`);
    }
    if (
      !settings(row.function_config).some(
        setting => setting.toLowerCase() === EXPECTED_SEARCH_PATH
      )
    ) {
      issues.push(
        `${contract.name}: legacy explicit safe search_path is missing`
      );
    }
    if (enabled(row.public_execute)) {
      issues.push(`${contract.name}: legacy PUBLIC EXECUTE must be revoked`);
    }
    if (contract.runtimeCallable !== enabled(row.runtime_execute)) {
      issues.push(
        `${contract.name}: legacy admin runtime EXECUTE differs from the reviewed contract`
      );
    }
    const expectedGrantees = contract.runtimeCallable ? [RUNTIME_ROLE] : [];
    const actualGrantees = grantees(row.named_execute_grantees);
    if (
      actualGrantees.length !== expectedGrantees.length ||
      actualGrantees.some(
        (grantee, index) => grantee !== expectedGrantees[index]
      )
    ) {
      issues.push(
        `${contract.name}: legacy named EXECUTE grantees differ from the reviewed contract`
      );
    }
  }

  for (const row of executorOwnedResult.rows) {
    const expected =
      row.schema_name === "circles_admin" &&
      LEGACY_FUNCTION_CONTRACTS.some(
        contract =>
          contract.name === row.proname &&
          contract.argtypes === normalized(row.argtypes)
      );
    if (!expected) {
      issues.push("Native executor owns an unexpected legacy callable helper");
    }
  }

  return [...new Set(issues)].sort();
}

export const EXPECTED_SUCCESSOR_STAGE_ISSUES = [
  "native_require_actor: required signature is missing or overloaded",
  "native_profile_correct: required signature is missing or overloaded",
  "native_circle_home: required signature is missing or overloaded",
  "native_circle_pin: required signature is missing or overloaded",
  "native_membership_approve: required signature is missing or overloaded",
  "native_membership_role: required signature is missing or overloaded",
  "native_membership_remove: required signature is missing or overloaded",
  "native_moderation_resolve: required signature is missing or overloaded",
  "native_stream_force_end: required signature is missing or overloaded",
  "native_circle_home_read: required signature is missing or overloaded",
  "native_assert_replay: required signature is missing or overloaded",
  "Native executor owns an unexpected callable helper",
].sort();
