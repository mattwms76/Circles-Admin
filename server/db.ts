// Author: Grok
import { Pool } from "pg";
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
    loginMethod: "circles-admin",
    role:
      operator.role === "owner" || operator.role === "admin" ? "admin" : "user",
    createdAt: now,
    updatedAt: now,
    lastSignedIn: operator.lastActiveAt ? new Date(operator.lastActiveAt) : now,
  } as LegacyUser;
}
