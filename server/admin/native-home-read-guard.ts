import { NATIVE_HOME_READ_CONTRACTS } from "./native-home-read-contract";
import type { AdminQueryClient } from "./types";

type Row = Record<string, unknown>;
const MAX_HOME_FUNCTION_ROWS = 8;

/** Exact body, signature, owner, language, path and ACL; no permissive boolean coercion. */
export function matchesNativeHomeReadContract(row: Row, name: string): boolean {
  const expected = NATIVE_HOME_READ_CONTRACTS.find(
    contract => contract.proname === name
  );
  if (!expected) return false;
  return (
    row.proname === expected.proname &&
    row.argtypes === expected.argtypes &&
    row.body_md5 === expected.body_md5 &&
    row.prosecdef === expected.prosecdef &&
    row.owner_name === expected.owner_name &&
    row.provolatile === expected.provolatile &&
    row.result_type === expected.result_type &&
    row.acl === expected.acl &&
    row.language === expected.language &&
    Array.isArray(row.proconfig) &&
    row.proconfig.length === expected.proconfig.length &&
    row.proconfig.every(
      (setting, index) => setting === expected.proconfig[index]
    )
  );
}

/**
 * Optional enrichment only. Absence, drift, overload, overflow or inspection
 * failure means unavailable; it must not disable unrelated native writes.
 * Catalog inspection does not execute Home or prove deployment/account access.
 * Do not cache across requests or use this as actor/resource authorization.
 */
export async function nativeHomeReadAvailable(
  query: AdminQueryClient
): Promise<boolean> {
  try {
    const result = await query.query<Row>(
      `SELECT p.proname, pg_catalog.oidvectortypes(p.proargtypes) AS argtypes,
              pg_catalog.md5(p.prosrc) AS body_md5, p.proconfig, p.prosecdef,
              owner.rolname AS owner_name, p.provolatile,
              pg_catalog.pg_get_function_result(p.oid) AS result_type,
              p.proacl::text AS acl, language.lanname AS language
         FROM pg_catalog.pg_proc p
         JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
         JOIN pg_catalog.pg_roles owner ON owner.oid = p.proowner
         JOIN pg_catalog.pg_language language ON language.oid = p.prolang
        WHERE n.nspname = $1 AND p.proname = ANY($2::text[])
        ORDER BY p.proname, p.oid
        LIMIT ${MAX_HOME_FUNCTION_ROWS}`,
      [
        "circles_admin",
        NATIVE_HOME_READ_CONTRACTS.map(contract => contract.proname),
      ]
    );
    if (result.rows.length >= MAX_HOME_FUNCTION_ROWS) return false;
    return NATIVE_HOME_READ_CONTRACTS.every(contract => {
      const matches = result.rows.filter(
        row => row.proname === contract.proname
      );
      return (
        matches.length === 1 &&
        matchesNativeHomeReadContract(matches[0]!, contract.proname)
      );
    });
  } catch {
    return false;
  }
}
