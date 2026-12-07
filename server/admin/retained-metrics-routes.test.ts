// Author: Grok
import express from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  RETAINED_METRIC_KEYS,
  parseRetainedMetricsWindow,
  retainedMetricsBuckets,
} from "../../shared/retained-metrics";
import {
  STEP_UP_REQUIRED_MESSAGE,
  STEP_UP_REJECTED_MESSAGE,
} from "../../shared/const";

// HTTP and the focused metrics service are real; authentication, catalogs and
// the PG driver are synthetic. This is deliberately not HTTP→PostgreSQL proof.
const spies = vi.hoisted(() => ({
  authenticate: vi.fn(),
  verify: vi.fn(),
  pool: vi.fn(),
  source: vi.fn(),
  capability: vi.fn(),
  cachedSource: vi.fn(),
  snapshot: vi.fn(),
}));
vi.mock("../_core/sdk", () => ({
  AdminAuthenticationError: class AdminAuthenticationError extends Error {},
  sdk: { authenticateAdminRequest: spies.authenticate },
}));
vi.mock("../db", () => ({
  AdminDatabaseUnavailableError: class AdminDatabaseUnavailableError extends Error {},
  getAdminPool: spies.pool,
  adminDatabaseStatus: () => ({ configured: true, message: "Synthetic" }),
}));
vi.mock("./supabase-auth", () => ({
  SupabaseAdminAuthenticationError: class SupabaseAdminAuthenticationError extends Error {},
  verifySupabaseStepUpToken: spies.verify,
  exchangeSupabaseAccessToken: vi.fn(),
  verifySupabaseBearerOnly: vi.fn(),
  getSupabaseBrowserConfiguration: vi.fn(),
}));
vi.mock("./parity-service", async importOriginal => ({
  ...(await importOriginal<typeof import("./parity-service")>()),
  inspectSourceParityStatus: spies.source,
  sourceParityStatus: spies.cachedSource,
}));
vi.mock("./parity-capabilities", async importOriginal => ({
  ...(await importOriginal<typeof import("./parity-capabilities")>()),
  retainedMetricsCapabilityIssues: spies.capability,
}));
vi.mock("./service", async importOriginal => ({
  ...(await importOriginal<typeof import("./service")>()),
  loadAdminSnapshot: spies.snapshot,
}));
import { AdminAuthenticationError } from "../_core/sdk";
import { registerAdminRoutes } from "./routes";

const actor = {
  id: "synthetic-source-account",
  name: "Synthetic analyst",
  role: "analyst" as const,
  openId: "synthetic-open-id",
  operatorId: "4fcb8c87-d45f-424f-9553-95ee2b61ae71",
  sessionFingerprint: "synthetic-private-fingerprint",
  isPlatformAdmin: false,
  expiresAt: new Date("2099-01-01T00:00:00.000Z"),
};
const window = {
  from: "2026-12-01T00:00:00.000Z",
  to: "2026-12-03T00:00:00.000Z",
};
const validQuery = new URLSearchParams(window).toString();
let driverFailure: unknown;
let rawProjection: unknown;
const release = vi.fn();
const query = vi.fn(async (sql: string, values?: readonly unknown[]) => {
  if (sql.includes("native_retained_metrics")) {
    if (driverFailure) throw driverFailure;
    const interval = parseRetainedMetricsWindow({
      from: values?.[4],
      to: values?.[5],
    });
    return {
      rows: [
        {
          metrics: rawProjection ?? {
            schemaVersion: 1,
            generatedAt: "2026-12-05T13:00:00.000Z",
            from: interval.from,
            to: interval.to,
            operatorRole: actor.role,
            ageBand: "adult",
            metrics: Object.fromEntries(
              RETAINED_METRIC_KEYS.map(key => [key, 0])
            ),
            buckets: retainedMetricsBuckets(interval).map(bucket => ({
              ...bucket,
              publicCircles: 0,
              publicPosts: 0,
            })),
          },
        },
      ],
    };
  }
  return { rows: [] };
});
const client = { query, release };
const connect = vi.fn(async () => client);
const poolQuery = vi.fn(async () => ({ rows: [{ id: actor.operatorId }] }));
const pool = { query: poolQuery, connect };

async function withServer(run: (base: string) => Promise<void>) {
  const app = express();
  registerAdminRoutes(app);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Synthetic listener missing");
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close(error => (error ? reject(error) : resolve()))
    );
  }
}
function get(
  base: string,
  queryString = validQuery,
  token: string | null = "synthetic-fresh-token"
) {
  return fetch(`${base}/api/admin/retained-metrics?${queryString}`, {
    headers: token ? { "x-admin-step-up": token } : {},
  });
}
beforeEach(() => {
  vi.clearAllMocks();
  driverFailure = undefined;
  rawProjection = undefined;
  vi.stubEnv("CIRCLES_ADMIN_APP_ID", "synthetic-server-app");
  spies.authenticate.mockResolvedValue(actor);
  spies.verify.mockResolvedValue({
    authUserId: "52c7c3e4-1b50-4b15-9cc7-9d55b1db4b7b",
    providerSessionId: "24e8c7a2-3ee5-4a24-9672-7d6b17a2bba7",
    tokenExpiresAt: new Date("2099-01-01T00:00:00.000Z"),
    issuedAt: new Date(),
  });
  spies.pool.mockReturnValue(pool);
  spies.source.mockResolvedValue({ ready: true });
  spies.capability.mockResolvedValue([]);
  poolQuery.mockResolvedValue({ rows: [{ id: actor.operatorId }] });
  connect.mockResolvedValue(client);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("retained metrics HTTP route → real service / mock PG boundary", () => {
  it("authenticates before pool, MFA or catalog work and keeps refusal private no-store", async () => {
    spies.authenticate.mockRejectedValue(new AdminAuthenticationError());
    await withServer(async base => {
      const res = await get(base);
      expect(res.status).toBe(401);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
      expect(await res.json()).toEqual({
        error: "Administrative authentication is required",
      });
    });
    expect(spies.pool).not.toHaveBeenCalled();
    expect(spies.verify).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
  });
  it("requires fresh presented MFA rather than a cookie or cached step-up window", async () => {
    await withServer(async base => {
      const res = await get(base, validQuery, null);
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: STEP_UP_REQUIRED_MESSAGE });
    });
    expect(spies.verify).not.toHaveBeenCalled();
    expect(poolQuery).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
  });
  it.each(["stale", "refresh-only", "malformed-amr"])(
    "preserves the existing rejected-MFA semantics for %s verifier refusal",
    async () => {
      spies.verify.mockRejectedValue(new Error("Private provider detail"));
      await withServer(async base => {
        const res = await get(base);
        expect(res.status).toBe(401);
        expect(await res.json()).toEqual({ error: STEP_UP_REJECTED_MESSAGE });
      });
      expect(connect).not.toHaveBeenCalled();
    }
  );
  it("binds the verified provider token to the acting live operator", async () => {
    poolQuery.mockResolvedValue({ rows: [{ id: "wrong-operator" }] });
    await withServer(async base => {
      const res = await get(base);
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: STEP_UP_REJECTED_MESSAGE });
    });
    expect(connect).not.toHaveBeenCalled();
  });
  it.each([
    `${validQuery}&table=users`,
    `${validQuery}&sql=SELECT`,
    `${validQuery}&operatorId=other`,
    `${validQuery}&appId=other`,
    `${validQuery}&scope=global`,
    `${validQuery}&from=${encodeURIComponent(window.from)}`,
    `from[]=${encodeURIComponent(window.from)}&to=${encodeURIComponent(window.to)}`,
    `from[x]=${encodeURIComponent(window.from)}&to=${encodeURIComponent(window.to)}`,
    new URLSearchParams({ ...window, from: "2026-12-01T00:00:00Z" }).toString(),
    new URLSearchParams({
      ...window,
      from: "2026-12-01T01:00:00.000Z",
    }).toString(),
    new URLSearchParams({
      ...window,
      from: "2026-02-30T00:00:00.000Z",
    }).toString(),
    new URLSearchParams({ ...window, from: window.to }).toString(),
    new URLSearchParams({
      ...window,
      from: "2026-09-03T00:00:00.000Z",
    }).toString(),
    "",
  ])(
    "passes strict unmodified query to service and rejects %s before transaction",
    async badQuery => {
      await withServer(async base => {
        const res = await get(base, badQuery);
        expect(res.status).toBe(400);
        expect(res.headers.get("cache-control")).toBe("private, no-store");
      });
      expect(connect).not.toHaveBeenCalled();
      expect(spies.source).not.toHaveBeenCalled();
      expect(spies.capability).not.toHaveBeenCalled();
    }
  );
  it.each([1, 90])(
    "accepts %i UTC buckets with fresh same-transaction callbacks and server app context",
    async days => {
      const to = new Date(window.from);
      to.setUTCDate(to.getUTCDate() + days);
      const queryString = new URLSearchParams({
        from: window.from,
        to: to.toISOString(),
      }).toString();
      spies.source.mockImplementation(async suppliedClient => {
        expect(suppliedClient).toBe(client);
        expect(query.mock.calls.map(call => call[0])).toEqual([
          "BEGIN ISOLATION LEVEL REPEATABLE READ",
          "SET LOCAL statement_timeout = '8s'",
          "SET LOCAL lock_timeout = '3s'",
        ]);
        return { ready: true };
      });
      spies.capability.mockImplementation(async suppliedClient => {
        expect(suppliedClient).toBe(client);
        expect(spies.source).toHaveBeenCalledWith(client, actor);
        return [];
      });
      await withServer(async base => {
        const res = await get(base, queryString);
        expect(res.status).toBe(200);
        expect(res.headers.get("cache-control")).toBe("private, no-store");
        const dto = await res.json();
        expect(dto.interval.days).toBe(days);
        expect(dto.metrics.publicPosts).toEqual({
          status: "measured",
          value: 0,
        });
        expect(dto.legacyTotals).toBeNull();
        expect(JSON.stringify(dto)).not.toContain(actor.sessionFingerprint);
        expect(JSON.stringify(dto)).not.toContain(actor.operatorId);
      });
      expect(spies.verify).toHaveBeenCalledWith("synthetic-fresh-token");
      const aggregate = query.mock.calls.find(call =>
        call[0].includes("native_retained_metrics")
      );
      expect(aggregate?.[1]).toEqual([
        actor.operatorId,
        actor.openId,
        actor.sessionFingerprint,
        "synthetic-server-app",
        window.from,
        to.toISOString(),
      ]);
      expect(query.mock.calls.at(-1)?.[0]).toBe("COMMIT");
      expect(release).toHaveBeenCalledOnce();
      expect(spies.cachedSource).not.toHaveBeenCalled();
    }
  );
  it.each(["source", "capability", "query", "invalid-response"])(
    "returns null/unavailable instead of fabricated zero on %s failure",
    async reason => {
      if (reason === "source") spies.source.mockResolvedValue({ ready: false });
      if (reason === "capability")
        spies.capability.mockResolvedValue(["Exact metrics routine missing"]);
      if (reason === "query") driverFailure = new Error("Private SQL detail");
      if (reason === "invalid-response") rawProjection = {};
      await withServer(async base => {
        const res = await get(base);
        expect(res.status).toBe(200);
        const dto = await res.json();
        expect(dto.generatedAt).toBeNull();
        expect(dto.unavailableReason).toBe(reason);
        expect(Object.values(dto.metrics)).toEqual(
          RETAINED_METRIC_KEYS.map(() => ({
            status: "unavailable",
            value: null,
          }))
        );
      });
      expect(query.mock.calls.at(-1)?.[0]).toBe("ROLLBACK");
      expect(release).toHaveBeenCalledOnce();
    }
  );
  it("keeps fresh source-authority denial as 403 without private SQL leakage", async () => {
    driverFailure = {
      code: "P0001",
      message: "NATIVE_FORBIDDEN private source identity",
    };
    await withServer(async base => {
      const res = await get(base);
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({
        error: "Current app-bound source authority is required",
      });
      expect(res.headers.get("cache-control")).toBe("private, no-store");
    });
    expect(release).toHaveBeenCalledOnce();
  });
  it("rejects missing server app binding as authority denial without connecting", async () => {
    vi.stubEnv("CIRCLES_ADMIN_APP_ID", "");
    await withServer(async base => expect((await get(base)).status).toBe(403));
    expect(connect).not.toHaveBeenCalled();
  });
  it("sanitizes unexpected route errors without logging auth/query/private message", async () => {
    const logging = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    spies.authenticate.mockRejectedValue(
      new Error("secret provider/fingerprint data")
    );
    await withServer(async base => {
      const res = await get(base);
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({
        error: "Administrative service is temporarily unavailable",
      });
      expect(res.headers.get("cache-control")).toBe("private, no-store");
    });
    expect(JSON.stringify(logging.mock.calls)).not.toContain("secret");
    expect(JSON.stringify(logging.mock.calls)).not.toContain(window.from);
  });
  it("leaves the snapshot source marker/totals/analytics and optional safe featureSettings untouched", async () => {
    const snapshot = {
      totals: null,
      analytics: [],
      source: { projection: "private-projection" },
      featureSettings: { available: false },
    };
    spies.snapshot.mockResolvedValue(snapshot);
    await withServer(async base => {
      const res = await fetch(`${base}/api/admin/snapshot`);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual(snapshot);
    });
    expect(connect).not.toHaveBeenCalled();
    expect(spies.source).not.toHaveBeenCalled();
    expect(spies.capability).not.toHaveBeenCalled();
  });
});
