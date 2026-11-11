import { AdminServiceError } from "./service";
import type {
  AdminIdentity,
  AdminQueryClient,
  AdminTransactionalPool,
  AdminTransactionClient,
} from "./types";

const HELPER_ARGUMENTS = "uuid, text, text, text, boolean";
const EXPECTED_SEARCH_PATH =
  "search_path=pg_catalog, circles_admin, circles_app";
const HELPER_BODY_MD5 = "baa7805e677fe084b97a70ce1ef0a61f";

/** Read-only metadata, never raw source/private account projection. */
export async function unscopedReadAuthorityAvailable(
  client: AdminQueryClient
): Promise<boolean> {
  try {
    const { rows } = await client.query(
      `SELECT pg_catalog.oidvectortypes(p.proargtypes) AS argtypes,
         p.prosecdef, p.provolatile, p.prorettype = 'boolean'::regtype AS returns_boolean,
         pg_catalog.md5(p.prosrc) AS body_md5,
         p.proconfig AS function_config, p.proowner = n.nspowner AS schema_owned,
         pg_catalog.has_function_privilege('circles_admin_runtime', p.oid, 'EXECUTE') AS runtime_execute,
         EXISTS (SELECT 1 FROM pg_catalog.aclexplode(COALESCE(p.proacl, pg_catalog.acldefault('f',p.proowner))) acl
           LEFT JOIN pg_catalog.pg_roles grantee ON grantee.oid = acl.grantee
           WHERE acl.privilege_type = 'EXECUTE' AND acl.grantee <> p.proowner
             AND (acl.grantee = 0 OR grantee.rolname <> 'circles_admin_runtime')) AS unsafe_execute
       FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'circles_admin' AND p.proname = 'unscoped_read_allowed' AND p.prokind = 'f'
       ORDER BY p.oid LIMIT 2`
    );
    if (rows.length !== 1) return false;
    const helper = rows[0]!;
    return (
      helper.argtypes === HELPER_ARGUMENTS &&
      helper.prosecdef === true &&
      helper.provolatile === "v" &&
      helper.returns_boolean === true &&
      helper.body_md5 === HELPER_BODY_MD5 &&
      helper.schema_owned === true &&
      helper.runtime_execute === true &&
      helper.unsafe_execute === false &&
      Array.isArray(helper.function_config) &&
      helper.function_config.includes(EXPECTED_SEARCH_PATH)
    );
  } catch {
    return false;
  }
}

/** Re-lock a source actor that may have appeared since the generic read check. */
export async function unscopedPrivateReadAllowed(
  client: AdminQueryClient,
  actor: AdminIdentity,
  appId: string
): Promise<boolean> {
  const result = await client.query(
    `SELECT circles_admin.unscoped_read_allowed($1::uuid,$2::text,$3::text,$4::text,true) AS allowed`,
    [actor.operatorId, actor.openId, actor.sessionFingerprint, appId]
  );
  return result.rows[0]?.allowed === true;
}

/** Hold durable operator/session/source authority through BOTH projection/count. */
export async function withUnscopedReadAuthority<T>(
  pool: AdminTransactionalPool,
  actor: AdminIdentity,
  appId: string,
  work: (client: AdminTransactionClient) => Promise<T>
): Promise<T> {
  let client: AdminTransactionClient | undefined;
  try {
    client = await pool.connect();
    await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    await client.query("SET LOCAL statement_timeout = '8s'");
    await client.query("SET LOCAL lock_timeout = '8s'");
    if (!(await unscopedReadAuthorityAvailable(client))) {
      throw new AdminServiceError(
        503,
        "Live source read authority is unavailable"
      );
    }
    const result = await client.query(
      `SELECT circles_admin.unscoped_read_allowed($1::uuid,$2::text,$3::text,$4::text) AS allowed`,
      [actor.operatorId, actor.openId, actor.sessionFingerprint, appId]
    );
    if (result.rows[0]?.allowed !== true) {
      throw new AdminServiceError(
        403,
        "Administrative session is no longer authorized"
      );
    }
    const value = await work(client);
    await client.query("COMMIT");
    return value;
  } catch (error) {
    await client?.query("ROLLBACK").catch(() => undefined);
    if (error instanceof AdminServiceError) throw error;
    throw new AdminServiceError(
      503,
      "Administrative service is temporarily unavailable"
    );
  } finally {
    client?.release();
  }
}
