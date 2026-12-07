// Author: Grok
import { describe, expect, it, vi } from "vitest";
import {
  compareWindows,
  MODERATION_HISTORY_MAX_DAYS,
  fillHistoryDays,
  loadModerationHistory,
  parseBucket,
  parseBucketDay,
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
    expect(parseHistoryDays(MODERATION_HISTORY_MAX_DAYS)).toBe(365);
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

describe("history bucket filling", () => {
  const now = new Date("2026-11-28T12:00:00Z");

  it("includes quiet days, and the bucket holding the window start", () => {
    const filled = fillHistoryDays(
      {
        bucket: "day",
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
        comparison: compareWindows(
          { resolved: 2, dismissed: 0, reviewing: 0, reports: 2 },
          { resolved: 0, dismissed: 0, reviewing: 0, reports: 0 }
        ),
      },
      now
    );
    expect(filled.map(day => day.day)).toEqual([
      "2026-11-25",
      "2026-11-26",
      "2026-11-27",
      "2026-11-28",
    ]);
    expect(filled[3]?.resolved).toBe(2);
    expect(filled[1]).toEqual({
      day: "2026-11-26",
      resolved: 0,
      dismissed: 0,
      reviewing: 0,
      reports: 0,
    });
  });

  it("buckets weeks from Monday and months from the 1st", () => {
    const weeks = fillHistoryDays(
      {
        bucket: "week",
        windowDays: 21,
        days: [],
        totals: { resolved: 0, dismissed: 0, reviewing: 0, reports: 0 },
        comparison: compareWindows(
          { resolved: 0, dismissed: 0, reviewing: 0, reports: 0 },
          { resolved: 0, dismissed: 0, reviewing: 0, reports: 0 }
        ),
      },
      now
    );
    // 28 Nov 2026 is a Saturday, so its week starts Monday 23 Nov.
    expect(weeks.at(-1)?.day).toBe("2026-11-23");
    expect(weeks[0]?.day).toBe("2026-11-02");

    const months = fillHistoryDays(
      {
        bucket: "month",
        windowDays: 365,
        days: [],
        totals: { resolved: 0, dismissed: 0, reviewing: 0, reports: 0 },
        comparison: compareWindows(
          { resolved: 0, dismissed: 0, reviewing: 0, reports: 0 },
          { resolved: 0, dismissed: 0, reviewing: 0, reports: 0 }
        ),
      },
      now
    );
    expect(months.at(-1)?.day).toBe("2026-11-01");
    expect(months).toHaveLength(13);
  });
});

describe("bucket validation", () => {
  it("refuses daily bars over the readable limit", () => {
    expect(() => parseBucket("day", 200)).toThrow(AdminServiceError);
    expect(parseBucket(undefined, 200)).toBe("week");
    expect(parseBucket(undefined, 14)).toBe("day");
  });

  it("accepts only the three buckets", () => {
    expect(() => parseBucket("hour", 14)).toThrow(AdminServiceError);
  });

  it("rejects a day that is not a real calendar date", () => {
    expect(() => parseBucketDay("2026-02-30")).toThrow(AdminServiceError);
    expect(() => parseBucketDay("2026-11-28")).not.toThrow();
  });
});

describe("decision drill-down", () => {
  it("never selects the moderation note", async () => {
    const { loadModerationDecisions } = await import("./moderation-history");
    const { pool, calls } = poolWith([]);
    const result = await loadModerationDecisions(
      pool,
      owner,
      "2026-11-28",
      "day"
    );
    expect(result.decisions).toEqual([]);
    expect(calls[0]!.sql).not.toMatch(/\bnote\b/);
    expect(calls[0]!.sql).toContain("LIMIT $2::int");
  });

  it("refuses analysts before touching the database", async () => {
    const { loadModerationDecisions } = await import("./moderation-history");
    const { pool, client } = poolWith([]);
    await expect(
      loadModerationDecisions(
        pool,
        { ...owner, role: "analyst" },
        "2026-11-28",
        "day"
      )
    ).rejects.toMatchObject({ status: 403 });
    expect(client.query).not.toHaveBeenCalled();
  });

  it("rejects a malformed day before building any query", async () => {
    const { loadModerationDecisions } = await import("./moderation-history");
    const { pool, client } = poolWith([]);
    await expect(
      loadModerationDecisions(pool, owner, "28/11/2026", "day")
    ).rejects.toMatchObject({ status: 400 });
    expect(client.query).not.toHaveBeenCalled();
  });
});

describe("drill-down window", () => {
  it("clamps decisions to the chart's window, not just the bucket", async () => {
    const { loadModerationDecisions } = await import("./moderation-history");
    const { pool, calls } = poolWith([]);
    await loadModerationDecisions(pool, owner, "2026-11-28", "day", "14");
    expect(calls[0]!.sql).toContain("r.created_at >= pg_catalog.now()");
    expect(calls[0]!.values).toEqual(["2026-11-28", 101, 14]);
  });

  it("refuses an invalid window before querying", async () => {
    const { loadModerationDecisions } = await import("./moderation-history");
    const { pool, client } = poolWith([]);
    await expect(
      loadModerationDecisions(pool, owner, "2026-11-28", "day", "9999")
    ).rejects.toMatchObject({ status: 400 });
    expect(client.query).not.toHaveBeenCalled();
  });
});

describe("window comparison", () => {
  const zero = { resolved: 0, dismissed: 0, reviewing: 0, reports: 0 };
  const at = (reports: number) => ({ ...zero, reports });

  it("shows a growing backlog as up, with a percentage", () => {
    const c = compareWindows(at(15), at(10));
    expect(c.direction).toBe("up");
    expect(c.reportsChange).toBe(5);
    expect(c.reportsChangePercent).toBe(50);
  });

  it("shows a shrinking backlog as down", () => {
    const c = compareWindows(at(4), at(10));
    expect(c.direction).toBe("down");
    expect(c.reportsChangePercent).toBe(-60);
  });

  it("reports flat when nothing moved", () => {
    const c = compareWindows(at(7), at(7));
    expect(c.direction).toBe("flat");
    expect(c.reportsChange).toBe(0);
  });

  it("reports new activity without dividing by zero", () => {
    const c = compareWindows(at(3), at(0));
    expect(c.direction).toBe("new");
    expect(c.reportsChangePercent).toBeNull();
  });

  it("reports flat for two quiet windows rather than inventing a trend", () => {
    const c = compareWindows(at(0), at(0));
    expect(c.direction).toBe("flat");
    expect(c.reportsChangePercent).toBeNull();
  });

  it("queries the current window and the preceding same-length window", async () => {
    const { pool, calls } = poolWith([]);
    await loadModerationHistory(pool, owner, "7");
    const sqls = calls.map(call => call.sql).join("\n");
    expect(sqls).toContain(
      "created_at >= pg_catalog.now() - ($1::int || ' days')::interval"
    );
    expect(sqls).toContain(
      "created_at <  pg_catalog.now() - ($1::int || ' days')::interval"
    );
  });
});
