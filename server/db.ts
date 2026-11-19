import { Pool, type PoolClient } from "pg";
import {
  getAdminConfigurationStatus,
  getAdminPoolConfig,
} from "./admin/config";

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
    pool.on("error", () => {
      // A pooled connection can fail asynchronously. Keep the detail out of logs
      // because pg errors can include host/user information.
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
