import { describe, expect, it, vi } from "vitest";
import {
  MODERATION_HISTORY_MAX_DAYS,
  fillHistoryDays,
  loadModerationHistory,
  parseHistoryDays,
} from "./moderation-history";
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

function poolWith(rows: Record<string, unknown>[]) {
  const calls: { sql: string; values?: readonly unknown[] }[] = [];
  const client = {
    query: vi.fn(async (sql: string, values?: readonly unknown[]) => {
      calls.push({ sql, values });
      return { rows };
    }),
    release: vi.fn(),
  };
  return {
    pool: {
      connect: async () => client,
      query: client.query,
    } as unknown as AdminTransactionalPool,
    calls,
    client,
  };
}

describe("moderation history", () => {
  it("bounds the window", () => {
    expect(parseHistoryDays(undefined)).toBe(14);
    expect(parseHistoryDays("7")).toBe(7);
    expect(() => parseHistoryDays(0)).toThrow(AdminServiceError);
    expect(() => parseHistoryDays(MODERATION_HISTORY_MAX_DAYS + 1)).toThrow(
      AdminServiceError
    );
    expect(() => parseHistoryDays("abc")).toThrow(AdminServiceError);
  });

  it("groups decisions by UTC day and counts distinct reports", async () => {
    const { pool, calls } = poolWith([
      {
        day: "2026-11-28",
        resolved: 3,
        dismissed: 2,
        reviewing: 1,
        reports: 5,
      },
    ]);
    const history = await loadModerationHistory(pool, owner, "7");
    const sql = calls[0]!.sql;
    expect(sql).toContain("date_trunc('day', created_at AT TIME ZONE 'UTC')");
    expect(sql).toContain("count(DISTINCT report_id)");
    expect(calls[0]!.values).toEqual([7]);
    expect(history.days).toHaveLength(1);
    expect(history.totals).toEqual({
      resolved: 3,
      dismissed: 2,
      reviewing: 1,
      reports: 5,
    });
  });

  it("hides history from analysts", async () => {
    const { pool, client } = poolWith([]);
    await expect(
      loadModerationHistory(pool, { ...owner, role: "analyst" }, "7")
    ).rejects.toMatchObject({ status: 403 });
    expect(client.query).not.toHaveBeenCalled();
  });

  it("always releases the connection", async () => {
    const { pool, client } = poolWith([]);
    await loadModerationHistory(pool, owner, "7");
    expect(client.release).toHaveBeenCalled();
  });
});

describe("history day filling", () => {
  it("includes quiet days so a gap reads as quiet, not missing", () => {
    const filled = fillHistoryDays(
      {
        windowDays: 3,
        days: [
          {
            day: "2026-11-28",
            resolved: 2,
            dismissed: 0,
            reviewing: 0,
            reports: 2,
          },
        ],
        totals: { resolved: 2, dismissed: 0, reviewing: 0, reports: 2 },
      },
      new Date("2026-11-28T12:00:00Z")
    );
    expect(filled.map(day => day.day)).toEqual([
      "2026-11-26",
      "2026-11-27",
      "2026-11-28",
    ]);
    expect(filled[0]).toEqual({
      day: "2026-11-26",
      resolved: 0,
      dismissed: 0,
      reviewing: 0,
      reports: 0,
    });
    expect(filled[2]?.resolved).toBe(2);
  });
});
