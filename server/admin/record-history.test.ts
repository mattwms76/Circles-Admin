// Author: Grok
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadRecordHistory } from "./control-pages";
import { AdminServiceError } from "./service";
import type { AdminIdentity, AdminTransactionalPool } from "./types";

const owner: AdminIdentity = {
  id: "1",
  operatorId: "11111111-1111-4111-8111-111111111111",
  name: "Owner",
  email: "owner@example.test",
  role: "owner",
  openId: "owner-open",
  isPlatformAdmin: true,
  sessionFingerprint: "a".repeat(64),
  expiresAt: new Date(Date.now() + 60_000),
};

function poolFor(role: string) {
  const calls: { sql: string; values?: readonly unknown[] }[] = [];
  const client = {
    query: async (sql: string, values?: readonly unknown[]) => {
      calls.push({ sql, values });
      if (sql.includes("FROM circles_admin.operators o")) {
        return { rows: [{ id: owner.operatorId, name: "Owner", role }] };
      }
      if (sql.includes("FROM circles_admin.audit")) {
        return {
          rows: [
            {
              id: "a1",
              actor_name: "Ada",
              actor_role: "admin",
              action: "report.resolve",
              target_kind: "report",
              target_id: "9",
              note: "spam",
              created_at: new Date(),
            },
          ],
        };
      }
      return { rows: [] };
    },
    release: () => undefined,
  };
  return {
    pool: {
      connect: async () => client,
      query: client.query,
    } as unknown as AdminTransactionalPool,
    calls,
  };
}

beforeEach(() => {
  // The control-plane projection binds the durable session to the app id.
  vi.stubEnv("CIRCLES_ADMIN_APP_ID", "circles-admin-history-test");
});
afterEach(() => vi.unstubAllEnvs());

describe("record history", () => {
  it("looks up by exact kind and id, never a scan", async () => {
    const { pool, calls } = poolFor("owner");
    const entries = await loadRecordHistory(pool, owner, {
      kind: "report",
      id: "9",
    });
    expect(entries).toHaveLength(1);
    const q = calls.find(call => call.sql.includes("FROM circles_admin.audit"));
    expect(q?.sql).toContain("a.target_kind = $1");
    expect(q?.sql).toContain("a.target_id = $2");
    expect(q?.values).toEqual(["report", "9"]);
  });

  it("refuses a wildcard or unbounded identifier", async () => {
    const { pool } = poolFor("owner");
    await expect(
      loadRecordHistory(pool, owner, { kind: "report", id: "%" })
    ).rejects.toBeInstanceOf(AdminServiceError);
    await expect(
      loadRecordHistory(pool, owner, { kind: "report", id: "" })
    ).rejects.toBeInstanceOf(AdminServiceError);
  });

  it("redacts actor and note for moderators", async () => {
    const { pool, calls } = poolFor("moderator");
    await loadRecordHistory(pool, owner, { kind: "report", id: "9" });
    const q = calls.find(call => call.sql.includes("FROM circles_admin.audit"));
    expect(q?.sql).toContain("''::text");
    expect(q?.sql).toContain("AS actor_name");
    expect(q?.sql).toContain("Audit details are redacted");
  });

  it("hides history from analysts entirely", async () => {
    const { pool, calls } = poolFor("analyst");
    await expect(
      loadRecordHistory(pool, owner, { kind: "report", id: "9" })
    ).rejects.toMatchObject({ status: 403 });
    expect(
      calls.some(call => call.sql.includes("FROM circles_admin.audit"))
    ).toBe(false);
  });

  it("rejects unknown extra fields instead of ignoring them", async () => {
    const { pool } = poolFor("owner");
    await expect(
      loadRecordHistory(pool, owner, { kind: "report", id: "9", extra: 1 })
    ).rejects.toBeInstanceOf(AdminServiceError);
  });
});
