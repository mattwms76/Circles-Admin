// Author: Grok
import {
  parseRetainedMetricsProjection,
  parseRetainedMetricsWindow,
  unavailableRetainedMetrics,
  type RetainedMetrics,
} from "../../shared/retained-metrics";
import type {
  AdminIdentity,
  AdminQueryClient,
  AdminTransactionalPool,
} from "./types";

export class RetainedMetricsRequestError extends Error {
  readonly status = 400;
}
export class RetainedMetricsAuthorityError extends Error {
  readonly status = 403;
  constructor() {
    super("Current app-bound source authority is required");
  }
}
/** Parent must provide exact, fresh source + capability checks; no name-only fallback. */
export type RetainedMetricsReadiness = {
  source: (client: AdminQueryClient) => Promise<boolean>;
  capability: (client: AdminQueryClient) => Promise<boolean>;
};

/** Fixed actor-derived projection in one bounded consistent snapshot; no pool fallback. */
export async function readRetainedMetrics(
  pool: AdminTransactionalPool,
  actor: Pick<AdminIdentity, "operatorId" | "openId" | "sessionFingerprint">,
  appId: string,
  input: unknown,
  readiness: RetainedMetricsReadiness
): Promise<RetainedMetrics> {
  let interval;
  try {
    interval = parseRetainedMetricsWindow(input);
  } catch {
    throw new RetainedMetricsRequestError(
      "Use from/to UTC-midnight timestamps for 1–90 days only"
    );
  }
  if (!appId || !actor.operatorId || !actor.openId || !actor.sessionFingerprint)
    throw new RetainedMetricsAuthorityError();
  let client;
  try {
    client = await pool.connect();
  } catch {
    return unavailableRetainedMetrics(interval, "query");
  }
  let failure: RetainedMetrics["unavailableReason"] = "query";
  try {
    // Not READ ONLY: native_require_actor uses FOR UPDATE authority locks but performs no DML.
    // REPEATABLE READ rejects changed locked actor rows instead of mixing old/new authority.
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
    await client.query("SET LOCAL statement_timeout = '8s'");
    await client.query("SET LOCAL lock_timeout = '3s'");
    failure = "source";
    if (!(await readiness.source(client))) {
      await client.query("ROLLBACK");
      return unavailableRetainedMetrics(interval, "source");
    }
    failure = "capability";
    if (!(await readiness.capability(client))) {
      await client.query("ROLLBACK");
      return unavailableRetainedMetrics(interval, "capability");
    }
    failure = "query";
    const result = await client.query<{ metrics: unknown }>(
      `SELECT circles_admin.native_retained_metrics($1::uuid,$2::text,$3::text,$4::text,$5::timestamptz,$6::timestamptz) AS metrics`,
      [
        actor.operatorId,
        actor.openId,
        actor.sessionFingerprint,
        appId,
        interval.from,
        interval.to,
      ]
    );
    failure = "invalid-response";
    if (result.rows.length !== 1)
      throw new Error("Invalid projection row count");
    const parsed = parseRetainedMetricsProjection(
      result.rows[0]?.metrics,
      interval
    );
    await client.query("COMMIT");
    return parsed;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    const sql = error as { code?: unknown; message?: unknown };
    if (
      sql.code === "P0001" &&
      typeof sql.message === "string" &&
      sql.message.startsWith("NATIVE_FORBIDDEN")
    )
      throw new RetainedMetricsAuthorityError();
    return unavailableRetainedMetrics(interval, failure ?? "query");
  } finally {
    client.release();
  }
}
