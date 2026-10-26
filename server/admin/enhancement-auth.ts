import type { AdminRole } from "@shared/admin";
import type {
  AdminIdentity,
  AdminQueryClient,
  AdminTransactionalPool,
} from "./types";
import { AdminServiceError } from "./service";

export interface EnhancementActor {
  operatorId: string;
  name: string;
  openId: string;
  role: AdminRole;
}

/** Current DB role/provider/session authority, never the cached console role. */
export async function requireEnhancementActor(
  client: AdminQueryClient,
  actor: AdminIdentity,
  lock = false
): Promise<EnhancementActor> {
  const result = await client.query(
    `SELECT o.id::text AS operator_id, o.name, o.open_id, o.role
       FROM circles_admin.operators o
       JOIN circles_admin.sessions s ON s.operator_id = o.id
      WHERE o.id = $1::uuid AND o.open_id = $2
        AND o.status = 'active' AND s.fingerprint = $3
        AND s.revoked_at IS NULL AND s.expires_at > now()
      LIMIT 1 ${lock ? "FOR UPDATE OF o, s" : ""}`,
    [actor.operatorId, actor.openId, actor.sessionFingerprint]
  );
  const row = result.rows[0];
  if (
    !row ||
    !["owner", "admin", "moderator", "analyst"].includes(String(row.role))
  ) {
    throw new AdminServiceError(
      403,
      "Administrative session is no longer authorized"
    );
  }
  return {
    operatorId: String(row.operator_id),
    name: String(row.name),
    openId: String(row.open_id),
    role: row.role as AdminRole,
  };
}

export async function enhancementTransaction<T>(
  pool: AdminTransactionalPool,
  work: (client: AdminQueryClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL SERIALIZABLE");
    await client.query("SET LOCAL statement_timeout = '8s'");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
