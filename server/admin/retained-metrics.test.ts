// Author: Grok
import { describe, expect, it, vi } from "vitest";
import {
  RETAINED_METRIC_KEYS,
  parseRetainedMetricsDto,
  parseRetainedMetricsProjection,
  parseRetainedMetricsWindow,
  retainedMetricsBuckets,
  retainedMetricsWindow,
  unavailableRetainedMetrics,
} from "../../shared/retained-metrics";
import {
  readRetainedMetrics,
  RetainedMetricsAuthorityError,
  RetainedMetricsRequestError,
} from "./retained-metrics";
import type { AdminTransactionalPool, QueryResult } from "./types";

const interval = parseRetainedMetricsWindow({
  from: "2026-12-01T00:00:00.000Z",
  to: "2026-12-03T00:00:00.000Z",
});
const actor = {
  operatorId: "4fcb8c87-d45f-424f-9553-95ee2b61ae71",
  openId: "fixture-actor",
  sessionFingerprint: "fixture-fingerprint",
};
function projection() {
  return {
    schemaVersion: 1,
    generatedAt: "2026-12-05T13:00:00.000Z",
    from: interval.from,
    to: interval.to,
    operatorRole: "analyst",
    ageBand: "adult",
    metrics: Object.fromEntries(RETAINED_METRIC_KEYS.map(key => [key, 0])),
    buckets: retainedMetricsBuckets(interval).map(b => ({
      ...b,
      publicCircles: 0,
      publicPosts: 0,
    })),
  };
}
function harness(response: unknown = projection(), fail?: string) {
  const events: { sql: string; values?: readonly unknown[] }[] = [];
  const release = vi.fn();
  const query = async <Row extends Record<string, unknown>>(
    sql: string,
    values?: readonly unknown[]
  ): Promise<QueryResult<Row>> => {
    events.push({ sql, values });
    if (sql.includes("native_retained_metrics")) {
      if (fail) throw { code: "P0001", message: fail };
      return { rows: [{ metrics: response } as unknown as Row] };
    }
    return { rows: [] };
  };
  const pool: AdminTransactionalPool = {
    query,
    connect: async () => ({ query, release }),
  };
  const readiness = {
    source: vi.fn(async () => true),
    capability: vi.fn(async () => true),
  };
  return { events, release, pool, readiness };
}
const request = { from: interval.from, to: interval.to };
describe("retained metric UTC and DTO boundary", () => {
  it("accepts exactly 90 completed UTC days without local-zone/DST drift", () => {
    const w = retainedMetricsWindow(90, new Date("2026-12-05T01:00:00.000Z"));
    expect(w.days).toBe(90);
    expect(w.to).toBe("2026-12-05T00:00:00.000Z");
    expect(retainedMetricsBuckets(w)).toHaveLength(90);
  });
  it.each([
    { from: interval.from, to: interval.from },
    { from: interval.to, to: interval.from },
    { from: "2026-02-30T00:00:00.000Z", to: interval.to },
    { from: "2026-12-01T00:00:00Z", to: interval.to },
    { from: "2026-12-01T00:00:00.000+00:00", to: interval.to },
    { from: "2026-12-01T01:00:00.000Z", to: interval.to },
    { from: "2026-01-01T00:00:00.000Z", to: interval.to },
    { ...request, userId: 1 },
    { ...request, table: "users" },
    { ...request, sql: "SELECT" },
    { from: [interval.from], to: interval.to },
    null,
  ])("rejects malformed or unbounded inputs %j", input =>
    expect(() => parseRetainedMetricsWindow(input)).toThrow()
  );
  it("does not coerce null, string, negative, fractional or unsafe counts to zero", () => {
    for (const bad of [null, "0", -1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
      const p = projection();
      p.metrics.publicPosts = bad as number;
      expect(() => parseRetainedMetricsProjection(p, interval)).toThrow();
    }
  });
  it("keeps true successful zero measured and all legacy totals null", () => {
    const dto = parseRetainedMetricsProjection(projection(), interval);
    expect(dto.metrics.publicPosts).toEqual({ status: "measured", value: 0 });
    expect(dto.legacyTotals).toBeNull();
    expect(
      parseRetainedMetricsDto(JSON.parse(JSON.stringify(dto)), interval)
    ).toEqual(dto);
  });
  it("represents inaccessible age space as null while sanctioned health remains measured", () => {
    const p = projection();
    p.ageBand = null as unknown as string;
    p.metrics.publicCircles = null as unknown as number;
    p.metrics.publicPosts = null as unknown as number;
    p.buckets = retainedMetricsBuckets(interval) as typeof p.buckets;
    const dto = parseRetainedMetricsProjection(p, interval);
    expect(dto.metrics.publicPosts.value).toBeNull();
    expect(dto.metrics.follows.value).toBe(0);
    expect(dto.unavailableReason).toBe("scope");
  });
  it("bounds DTO/export intervals and accepts reordered exact unavailable keys", () => {
    const dto = unavailableRetainedMetrics(interval, "source");
    const reordered = {
      ...dto,
      scope: {
        ageEligibility: "verified-only",
        ageBand: null,
        operatorRole: null,
        kind: "public-directory-retained",
      },
      buckets: dto.buckets.map(b => ({
        publicPosts: null,
        publicCircles: null,
        to: b.to,
        from: b.from,
      })),
    };
    expect(parseRetainedMetricsDto(reordered, interval)).toEqual(dto);
    const forged = { ...interval, days: 1000 };
    expect(() =>
      parseRetainedMetricsDto({ ...dto, interval: forged }, forged)
    ).toThrow();
    expect(() => retainedMetricsBuckets(forged)).toThrow();
  });
  it("rejects private extras, mixed availability, out-of-order buckets and excess bucket counts", () => {
    const variants = [
      { ...projection(), userId: 3 },
      { ...projection(), from: interval.to },
      { ...projection(), buckets: projection().buckets.reverse() },
      {
        ...projection(),
        buckets: [
          { ...projection().buckets[0], publicPosts: 1 },
          projection().buckets[1],
        ],
      },
      { ...projection(), metrics: { ...projection().metrics, users: 42 } },
    ];
    for (const value of variants)
      expect(() => parseRetainedMetricsProjection(value, interval)).toThrow();
    const dto = unavailableRetainedMetrics(interval, "capability");
    expect(parseRetainedMetricsDto(dto, interval)).toEqual(dto);
    expect(() =>
      parseRetainedMetricsDto(
        {
          ...dto,
          metrics: {
            ...dto.metrics,
            follows: { status: "measured", value: 0 },
          },
        },
        interval
      )
    ).toThrow();
  });
});
describe("focused retained service (mock driver, not SQL/HTTP)", () => {
  it("uses fixed parameterized actor context and one bounded repeatable-read client", async () => {
    const h = harness();
    const result = await readRetainedMetrics(
      h.pool,
      actor,
      "fixture-app",
      request,
      h.readiness
    );
    expect(result.metrics.publicPosts.value).toBe(0);
    expect(h.events.map(e => e.sql)).toEqual([
      "BEGIN ISOLATION LEVEL REPEATABLE READ",
      "SET LOCAL statement_timeout = '8s'",
      "SET LOCAL lock_timeout = '3s'",
      expect.stringContaining("native_retained_metrics"),
      "COMMIT",
    ]);
    expect(h.events[3]?.values).toEqual([
      actor.operatorId,
      actor.openId,
      actor.sessionFingerprint,
      "fixture-app",
      interval.from,
      interval.to,
    ]);
    expect(h.release).toHaveBeenCalledOnce();
  });
  it.each(["source", "capability"] as const)(
    "fails closed before projection when %s is unavailable",
    async key => {
      const h = harness();
      h.readiness[key].mockResolvedValue(false);
      const result = await readRetainedMetrics(
        h.pool,
        actor,
        "app",
        request,
        h.readiness
      );
      expect(result.unavailableReason).toBe(key);
      expect(result.generatedAt).toBeNull();
      expect(
        h.events.some(e => e.sql.includes("native_retained_metrics"))
      ).toBe(false);
      expect(h.events.at(-1)?.sql).toBe("ROLLBACK");
      expect(h.release).toHaveBeenCalledOnce();
    }
  );
  it("rolls back malformed projection instead of returning zero", async () => {
    const h = harness({});
    const result = await readRetainedMetrics(
      h.pool,
      actor,
      "app",
      request,
      h.readiness
    );
    expect(result.unavailableReason).toBe("invalid-response");
    expect(result.metrics.publicPosts.value).toBeNull();
    expect(h.events.at(-1)?.sql).toBe("ROLLBACK");
  });
  it("preserves forbidden authority category without leaking SQL/private error text", async () => {
    const h = harness(undefined, "NATIVE_FORBIDDEN raw fixture identity");
    await expect(
      readRetainedMetrics(h.pool, actor, "app", request, h.readiness)
    ).rejects.toThrow(RetainedMetricsAuthorityError);
    expect(h.events.at(-1)?.sql).toBe("ROLLBACK");
    expect(h.release).toHaveBeenCalledOnce();
  });
  it("does not connect for generic filters or missing app binding", async () => {
    const h = harness();
    const connect = vi.spyOn(h.pool, "connect");
    await expect(
      readRetainedMetrics(
        h.pool,
        actor,
        "app",
        { ...request, scope: 1 },
        h.readiness
      )
    ).rejects.toThrow(RetainedMetricsRequestError);
    await expect(
      readRetainedMetrics(h.pool, actor, "", request, h.readiness)
    ).rejects.toThrow(RetainedMetricsAuthorityError);
    expect(connect).not.toHaveBeenCalled();
  });
});
