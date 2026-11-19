import { CONTROL_TRANSACTION_TIMEOUT, inTransaction } from "./transaction";
import { isAdminRole, type AdminRole } from "@shared/admin";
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
  const role = row?.role;
  if (!row || !isAdminRole(role)) {
    throw new AdminServiceError(
      403,
      "Administrative session is no longer authorized"
    );
  }
  return {
    operatorId: String(row.operator_id),
    name: String(row.name),
    openId: String(row.open_id),
    role,
  };
}

export async function enhancementTransaction<T>(
  pool: AdminTransactionalPool,
  work: (client: AdminQueryClient) => Promise<T>
): Promise<T> {
  return inTransaction(
    pool,
    {
      isolation: "SERIALIZABLE",
      statementTimeout: CONTROL_TRANSACTION_TIMEOUT,
    },
    work
  );
}
