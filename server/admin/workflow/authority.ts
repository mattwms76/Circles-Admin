// Author: Grok
import { createHash, randomUUID } from "node:crypto";
import type { AdminRole } from "@shared/admin";
import { AdminServiceError } from "../service";
import type {
  AdminIdentity,
  AdminTransactionClient,
  AdminTransactionalPool,
} from "../types";

/** The setting every workflow RLS policy reads to learn who is acting. */
export const WORKFLOW_OPERATOR_SETTING = "circles_admin.operator_id";

export const ALL_ROLES: readonly AdminRole[] = [
  "owner",
  "admin",
  "moderator",
  "analyst",
];
export const ACTOR_ROLES: readonly AdminRole[] = [
  "owner",
  "admin",
  "moderator",
];
export const MANAGER_ROLES: readonly AdminRole[] = ["owner", "admin"];
export const OWNER_ONLY: readonly AdminRole[] = ["owner"];

export type Row = Record<string, unknown>;

export interface WorkflowContext {
  actor: AdminIdentity;
  /** The role as re-read from the database in this transaction. */
  role: AdminRole;
}

export function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function iso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return typeof value === "string" ? value : "";
}

export function flag(value: unknown): boolean {
  return value === true || value === "t";
}

/**
 * Runs `work` in one transaction with the acting operator bound for row-level
 * security. The operator and a live, unrevoked session are re-read inside the
 * same transaction and the role is checked against `allowed`, so a revocation or
 * role change applies on the very next request rather than at the next sign-in.
 * The database repeats the role rule in its policies; this check exists to give
 * a clear 403 instead of an opaque policy failure.
 */
export async function withWorkflowTx<T>(
  pool: AdminTransactionalPool,
  actor: AdminIdentity,
  allowed: readonly AdminRole[],
  work: (client: AdminTransactionClient, ctx: WorkflowContext) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SELECT pg_catalog.set_config($1, $2, true)`, [
      WORKFLOW_OPERATOR_SETTING,
      actor.operatorId,
    ]);
    const verified = await client.query<Row>(
      `SELECT o.role
         FROM circles_admin.operators o
         JOIN circles_admin.sessions s ON s.operator_id = o.id
        WHERE o.id = $1::uuid AND o.open_id = $2
          AND s.fingerprint = $3
          AND s.revoked_at IS NULL AND s.expires_at > now()
          AND o.status = 'active'`,
      [actor.operatorId, actor.openId, actor.sessionFingerprint]
    );
    const role = text(verified.rows[0]?.role) as AdminRole;
    if (!verified.rows[0])
      throw new AdminServiceError(401, "Your session is no longer valid");
    if (!allowed.includes(role))
      throw new AdminServiceError(403, "Your role cannot do that");
    const result = await work(client, { actor, role });
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      /* the transaction is already closed */
    }
    throw error;
  } finally {
    client.release();
  }
}

export interface AuditEntry {
  action: string;
  targetKind: string;
  targetId: string;
  note: string;
  metadata?: Record<string, unknown>;
}

/**
 * Appends one audit row in the caller's transaction, so a write and its record
 * commit or roll back together. The note is a short fixed sentence: free text an
 * operator typed stays in its own table and is never copied into the audit log.
 */
export async function appendAudit(
  client: AdminTransactionClient,
  ctx: WorkflowContext,
  entry: AuditEntry
): Promise<void> {
  const metadata = entry.metadata ?? {};
  const digest = createHash("sha256")
    .update(
      JSON.stringify([entry.action, entry.targetKind, entry.targetId, metadata])
    )
    .digest("hex");
  const inserted = await client.query(
    `INSERT INTO circles_admin.audit
       (id, actor_operator_id, actor_name, actor_role, request_id, action,
        target_kind, target_id, note, request_digest, request_metadata)
     VALUES ($1::uuid, $2::uuid, $3, $4, $5::uuid, $6, $7, $8, $9, $10, $11::jsonb)
     RETURNING id`,
    [
      randomUUID(),
      ctx.actor.operatorId,
      ctx.actor.name,
      ctx.role,
      randomUUID(),
      entry.action,
      entry.targetKind,
      entry.targetId,
      entry.note.slice(0, 500),
      digest,
      JSON.stringify({ version: 1, ...metadata }),
    ]
  );
  if (inserted.rows.length !== 1)
    throw new AdminServiceError(503, "The audit record could not be written");
}

/** Maps constraint failures a user can cause to a clear 4xx; anything else rethrows. */
export function translateConstraint(
  error: unknown,
  messages: { unique?: string; check?: string }
): never {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === "23505" && messages.unique)
    throw new AdminServiceError(409, messages.unique);
  if (code === "23514" && messages.check)
    throw new AdminServiceError(400, messages.check);
  throw error;
}

export function badRequest(message: string): AdminServiceError {
  return new AdminServiceError(400, message);
}
