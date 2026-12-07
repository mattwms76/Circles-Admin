// Author: Grok
import { createHash } from "node:crypto";
import { isAdminRole } from "@shared/admin";
import { getAdminPool, AdminDatabaseUnavailableError } from "../db";
import type {
  AdminOperatorRecord,
  AdminQueryClient,
  AdminTransactionalPool,
} from "./types";

export function fingerprintSessionId(sessionId: string): string {
  return createHash("sha256").update(sessionId, "utf8").digest("hex");
}

export function operatorRecordFromRow(
  row: Record<string, unknown>,
  options: { activeOnly?: boolean } = {}
): AdminOperatorRecord | null {
  const statuses = options.activeOnly ? ["active"] : ["active", "revoked"];
  if (
    typeof row.id !== "string" ||
    typeof row.name !== "string" ||
    typeof row.email !== "string" ||
    typeof row.open_id !== "string" ||
    !isAdminRole(row.role) ||
    !statuses.includes(String(row.status))
  ) {
    return null;
  }
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    openId: row.open_id,
    role: row.role,
    status: options.activeOnly
      ? "active"
      : (row.status as AdminOperatorRecord["status"]),
    lastActiveAt: options.activeOnly
      ? null
      : (row.last_active_at as Date | string | null),
  };
}

export async function findActiveOperator(
  client: AdminQueryClient,
  openId: string
): Promise<AdminOperatorRecord | null> {
  const result = await client.query(
    `SELECT id::text, name, email, open_id, role, status, last_active_at
     FROM circles_admin.operators
     WHERE open_id = $1 AND status = 'active'
     LIMIT 1`,
    [openId]
  );
  return result.rows[0] ? operatorRecordFromRow(result.rows[0]) : null;
}

export async function createDurableAdminSession(
  client: AdminQueryClient,
  input: {
    fingerprint: string;
    operatorId: string;
    appId: string;
    expiresAt: Date;
  }
): Promise<void> {
  await client.query(
    `INSERT INTO circles_admin.sessions (fingerprint, operator_id, app_id, expires_at)
     VALUES ($1, $2::uuid, $3, $4)`,
    [input.fingerprint, input.operatorId, input.appId, input.expiresAt]
  );
}

export async function findDurableAdminSession(
  client: AdminQueryClient,
  input: { fingerprint: string; openId: string; appId: string; now: Date }
): Promise<
  | (AdminOperatorRecord & {
      expiresAt: Date;
      sourceUserId: string | null;
      sourceIsPlatformAdmin: boolean;
    })
  | null
> {
  const result = await client.query(
    `SELECT o.id::text, o.name, o.email, o.open_id, o.role, o.status, o.last_active_at, s.expires_at,
      source_user.id::text AS source_user_id, source_user.role::text AS source_role
     FROM circles_admin.sessions s
     JOIN circles_admin.operators o ON o.id = s.operator_id
     LEFT JOIN circles_app.users source_user ON source_user.id = circles_admin.source_user_id_for_open_id(o.open_id)
     WHERE s.fingerprint = $1
       AND o.open_id = $2
       AND s.app_id = $3
       AND o.status = 'active'
       AND s.revoked_at IS NULL
       AND s.expires_at > $4
     LIMIT 1`,
    [input.fingerprint, input.openId, input.appId, input.now]
  );
  const row = result.rows[0];
  const operator = row ? operatorRecordFromRow(row) : null;
  if (
    !operator ||
    !(row?.expires_at instanceof Date || typeof row?.expires_at === "string")
  )
    return null;
  const expiresAt = new Date(row.expires_at as Date | string);
  const sourceUserId =
    typeof row?.source_user_id === "string" ? row.source_user_id : null;
  const sourceIsPlatformAdmin = row?.source_role === "admin";
  return Number.isNaN(expiresAt.getTime())
    ? null
    : { ...operator, expiresAt, sourceUserId, sourceIsPlatformAdmin };
}

export async function revokeDurableAdminSessions(
  client: AdminQueryClient,
  fingerprints: readonly string[],
  now = new Date()
): Promise<void> {
  if (!fingerprints.length) return;
  await client.query(
    `UPDATE circles_admin.sessions
     SET revoked_at = $2
     WHERE fingerprint = ANY($1::text[]) AND revoked_at IS NULL`,
    [fingerprints, now]
  );
}

/** How often a read is allowed to rewrite the operator's last-active time. */
export const OPERATOR_ACTIVE_THROTTLE_MS = 60_000;

/**
 * Records operator activity, at most once a minute per operator.
 *
 * This used to write on every authenticated request, which row-locked the
 * operator for the whole request: parallel tabs queued behind each other and a
 * lock timeout surfaced to the user as a spurious "session is no longer
 * authorized" that looked like a logout. The throttle turns that into a rare,
 * bounded write.
 *
 * It is also best-effort: last-active is an audit nicety, never an authorization
 * fact, so a failure here must not fail authentication.
 */
export async function markOperatorActive(
  client: AdminQueryClient,
  operatorId: string,
  now = new Date()
): Promise<void> {
  try {
    await client.query(
      `UPDATE circles_admin.operators SET last_active_at = $2
        WHERE id = $1::uuid AND status = 'active'
          AND (last_active_at IS NULL
               OR last_active_at < $2::timestamptz - $3::interval)`,
      [operatorId, now, `${OPERATOR_ACTIVE_THROTTLE_MS} milliseconds`]
    );
  } catch {
    // Never let telemetry decide whether an operator is authenticated.
  }
}

export function requireAdminPool(): AdminTransactionalPool {
  const pool = getAdminPool();
  if (!pool) throw new AdminDatabaseUnavailableError();
  return pool as AdminTransactionalPool;
}
