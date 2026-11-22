import { Pool, type PoolClient } from "pg";
import type { LegacyUser } from "./legacy-user";
import {
  getAdminConfigurationStatus,
  getAdminPoolConfig,
} from "./admin/config";
import type { AdminOperatorRecord } from "./admin/types";

let pool: Pool | null = null;

/** No raw driver errors cross an API boundary. */
export class AdminDatabaseUnavailableError extends Error {
  constructor() {
    super("Admin database is unavailable");
    this.name = "AdminDatabaseUnavailableError";
  }
}

/**
 * The only database used by the standalone console. DATABASE_URL/MySQL is
 * intentionally ignored so an incomplete admin deployment cannot fall back to
 * the starter template’s user table.
 */
export function getAdminPool(): Pool | null {
  if (pool) return pool;
  try {
    pool = new Pool(getAdminPoolConfig());
    pool.on("error", error => {
      // A pooled connection can fail asynchronously. Log only the PostgreSQL
      // event code: pg errors can include host/user information.
      console.warn("Admin database pool connection failed", {
        code: (error as { code?: unknown }).code ?? null,
      });
    });
    return pool;
  } catch {
    return null;
  }
}

export function adminDatabaseStatus() {
  return getAdminConfigurationStatus();
}

export async function closeAdminPool(): Promise<void> {
  const active = pool;
  pool = null;
  if (active) await active.end();
}

export async function getAdminClient(): Promise<PoolClient> {
  const active = getAdminPool();
  if (!active) throw new AdminDatabaseUnavailableError();
  try {
    return await active.connect();
  } catch {
    throw new AdminDatabaseUnavailableError();
  }
}

/** Maps only a provisioned active admin identity to the legacy tRPC LegacyUser shape. */
export function operatorToLegacyUser(
  operator: Pick<AdminOperatorRecord, "openId" | "name" | "email" | "role"> & {
    lastActiveAt?: Date | string | null;
  }
): LegacyUser {
  const now = new Date();
  return {
    // The standalone admin plane deliberately has no mobile-user integer ID.
    // Zero is never accepted as a Circles app identity by source routes.
    id: 0,
    openId: operator.openId,
    name: operator.name,
    email: operator.email,
    loginMethod: "manus-admin",
    role:
      operator.role === "owner" || operator.role === "admin" ? "admin" : "user",
    createdAt: now,
    updatedAt: now,
    lastSignedIn: operator.lastActiveAt ? new Date(operator.lastActiveAt) : now,
  } as LegacyUser;
}

/**
 * Compatibility lookup for the existing tRPC context. It never reads or writes
 * the legacy MySQL users table and returns no record for an unprovisioned user.
 */
export async function getUserByOpenId(
  openId: string
): Promise<LegacyUser | undefined> {
  const active = getAdminPool();
  if (!active) return undefined;
  try {
    const result = await active.query<{
      id: string;
      name: string;
      email: string;
      open_id: string;
      role: AdminOperatorRecord["role"];
      status: AdminOperatorRecord["status"];
      last_active_at: Date | null;
    }>(
      `SELECT id::text, name, email, open_id, role, status, last_active_at
       FROM circles_admin.operators
       WHERE open_id = $1 AND status = 'active'
       LIMIT 1`,
      [openId]
    );
    const row = result.rows[0];
    if (!row) return undefined;
    return operatorToLegacyUser({
      name: row.name,
      email: row.email,
      openId: row.open_id,
      role: row.role,
      lastActiveAt: row.last_active_at,
    });
  } catch {
    return undefined;
  }
}

/**
 * Kept only for callers compiled against the starter API. Authentication may
 * never create or synchronize a mobile user; authorization must be provisioned
 * in circles_admin.operators through the reviewed SQL workflow.
 */
export async function upsertUser(user: {
  openId?: string | null;
}): Promise<void> {
  if (!user.openId || !(await getUserByOpenId(user.openId))) {
    throw new AdminDatabaseUnavailableError();
  }
}
