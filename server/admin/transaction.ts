import type { AdminTransactionClient, AdminTransactionalPool } from "./types";

/** Bounds for admin control-plane transactions: a stuck query or lock fails fast. */
export const CONTROL_TRANSACTION_TIMEOUT = "8s";

export type TransactionOptions = {
  /** Omit for the connection default (READ COMMITTED). */
  isolation?: "READ COMMITTED" | "SERIALIZABLE";
  /** e.g. "8s"; applied with SET LOCAL so it ends with the transaction. */
  statementTimeout?: string;
  lockTimeout?: string;
  /** Translates any failure (work, begin or commit) before it is rethrown. */
  mapError?: (error: unknown) => unknown;
};

/**
 * The one place that opens, commits, rolls back and releases an admin
 * transaction. `work` receives the transaction's own client and must not go
 * back to the pool. A failed rollback (the transaction may already be closed by
 * a serialization failure) never hides the original error.
 */
export async function inTransaction<T>(
  pool: Pick<AdminTransactionalPool, "connect">,
  options: TransactionOptions,
  work: (client: AdminTransactionClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query(
      options.isolation ? `BEGIN ISOLATION LEVEL ${options.isolation}` : "BEGIN"
    );
    if (options.statementTimeout)
      await client.query(
        `SET LOCAL statement_timeout = '${options.statementTimeout}'`
      );
    if (options.lockTimeout)
      await client.query(`SET LOCAL lock_timeout = '${options.lockTimeout}'`);
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw options.mapError ? options.mapError(error) : error;
  } finally {
    client.release();
  }
}
