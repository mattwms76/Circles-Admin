// Author: Grok
import type {
  AdminIdentity,
  AdminTransactionalPool,
  AdminTransactionClient,
} from "../types";

export type Reply = { rows?: Record<string, unknown>[]; rowCount?: number };
export type Handler = [RegExp, Reply | ((params: unknown[]) => Reply)];

export interface FakePool {
  pool: AdminTransactionalPool;
  calls: Array<{ sql: string; params: unknown[] }>;
  connects: () => number;
  releases: () => number;
}

export const ACTOR: AdminIdentity = {
  id: "account-1",
  name: "Moe Moderator",
  openId: "open-1",
  role: "moderator",
  operatorId: "33333333-3333-4333-8333-333333333333",
  email: "moe@example.invalid",
  isPlatformAdmin: false,
  sessionFingerprint: "fingerprint-1",
  expiresAt: new Date("2030-01-01T00:00:00Z"),
} as AdminIdentity;

/**
 * A scripted pool. The session/role verification query answers with `role`
 * (or no row, for a revoked session); every other statement is answered by the
 * first matching handler, and an unmatched statement returns no rows.
 */
export function fakePool(
  role: string | null,
  handlers: Handler[] = []
): FakePool {
  const calls: FakePool["calls"] = [];
  let connects = 0;
  let releases = 0;
  const client = {
    async query(sql: string, params: unknown[] = []) {
      calls.push({ sql, params });
      if (
        /FROM circles_admin\.operators o\s+JOIN circles_admin\.sessions/.test(
          sql
        )
      )
        return { rows: role ? [{ role }] : [], rowCount: role ? 1 : 0 };
      if (/INSERT INTO circles_admin\.audit/.test(sql))
        return { rows: [{ id: "audit" }], rowCount: 1 };
      for (const [pattern, reply] of handlers) {
        if (pattern.test(sql)) {
          const value = typeof reply === "function" ? reply(params) : reply;
          return {
            rows: value.rows ?? [],
            rowCount: value.rowCount ?? value.rows?.length ?? 0,
          };
        }
      }
      return { rows: [], rowCount: 0 };
    },
    release() {
      releases += 1;
    },
  } as unknown as AdminTransactionClient;
  const pool = {
    async connect() {
      connects += 1;
      return client;
    },
  } as unknown as AdminTransactionalPool;
  return { pool, calls, connects: () => connects, releases: () => releases };
}

export const statements = (fake: FakePool) =>
  fake.calls.map(call => call.sql.trim().split(/\s+/).slice(0, 3).join(" "));
