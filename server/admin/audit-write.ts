import { randomUUID } from "node:crypto";
import type { AdminQueryClient } from "./types";

export type AuditEntry = {
  /** Defaults to a fresh UUID. */
  id?: string;
  /** Defaults to `id` (a one-off event); replayable actions pass the caller's request id. */
  requestId?: string;
  operatorId: string;
  actorName: string;
  actorRole: string;
  action: string;
  targetKind: string;
  targetId: string;
  note: string;
  /** Only replayable native/admin actions carry a payload digest. */
  requestDigest?: string;
};

/**
 * The single writer of circles_admin.audit rows. The table is append-only and
 * the caller always passes the transaction client of the change being audited,
 * so a failed insert rolls the change back.
 */
export async function appendAudit(
  client: AdminQueryClient,
  entry: AuditEntry
): Promise<void> {
  const id = entry.id ?? randomUUID();
  const withDigest = entry.requestDigest !== undefined;
  await client.query(
    `INSERT INTO circles_admin.audit (
       id, actor_operator_id, actor_name, actor_role, request_id,
       action, target_kind, target_id, note${withDigest ? ", request_digest" : ""}
     ) VALUES ($1::uuid, $2::uuid, $3, $4, $5::uuid, $6, $7, $8, $9${withDigest ? ", $10" : ""})`,
    [
      id,
      entry.operatorId,
      entry.actorName,
      entry.actorRole,
      entry.requestId ?? id,
      entry.action,
      entry.targetKind,
      entry.targetId,
      entry.note,
      ...(withDigest ? [entry.requestDigest] : []),
    ]
  );
}

export const REQUEST_ID_REUSED_MESSAGE =
  "request ID was already used for a different operation or payload";

export type PriorRequest = {
  action: string;
  targetId: string;
  /** NULL for rows written before the digest column existed. */
  requestDigest: string | null;
};

/** The earlier audited use of this operator's request id, if any (the replay key). */
export async function findPriorRequest(
  client: AdminQueryClient,
  operatorId: string,
  requestId: string
): Promise<PriorRequest | null> {
  const result = await client.query(
    `SELECT action, target_id, request_digest
       FROM circles_admin.audit
       WHERE actor_operator_id = $1::uuid AND request_id = $2::uuid
       LIMIT 1`,
    [operatorId, requestId]
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    action: String(row.action),
    targetId: String(row.target_id),
    requestDigest:
      row.request_digest === null || row.request_digest === undefined
        ? null
        : String(row.request_digest),
  };
}
