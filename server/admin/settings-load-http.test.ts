import { afterEach, describe, expect, it, vi } from "vitest";
import express, { type Request } from "express";
import { request as httpRequest, Agent } from "node:http";
import { performance } from "node:perf_hooks";
import { mkdir, writeFile } from "node:fs/promises";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";
import type { AdminAction, PlatformSettings } from "@shared/admin";
import { canAct } from "@shared/admin";
import type { AdminIdentity, AdminActionResult } from "./types";

const seams = vi.hoisted(() => ({
  authenticate: vi.fn(),
  pool: vi.fn(),
  execute: vi.fn(),
  query: vi.fn(() => {
    throw new Error("Real SQL is forbidden in this HTTP fixture");
  }),
  connect: vi.fn(() => {
    throw new Error("Real DB connections are forbidden in this HTTP fixture");
  }),
}));
vi.mock("../_core/sdk", () => ({
  AdminAuthenticationError: class AdminAuthenticationError extends Error {},
  sdk: {
    authenticateAdminRequest: seams.authenticate,
    revokeRequestSessions: vi.fn(),
  },
}));
vi.mock("../db", async importOriginal => ({
  ...(await importOriginal<typeof import("../db")>()),
  getAdminPool: seams.pool,
}));
vi.mock("./service", async importOriginal => ({
  ...(await importOriginal<typeof import("./service")>()),
  executeAdminAction: seams.execute,
}));
vi.mock("./supabase-auth", () => ({
  SupabaseAdminAuthenticationError: class SupabaseAdminAuthenticationError extends Error {},
  exchangeSupabaseAccessToken: vi.fn(() => {
    throw new Error("Providers are forbidden");
  }),
  getSupabaseBrowserConfiguration: vi.fn(() => ({ configured: false })),
}));
import { registerAdminRoutes } from "./routes";
import { AdminAuthenticationError } from "../_core/sdk";
import { AdminServiceError } from "./service";

// Report paths are test artifacts only; never assume a particular runner home.
const OUTPUT = process.env.CIRCLES_SETTINGS_LOAD_REPORT_DIR
  ? join(resolve(process.env.CIRCLES_SETTINGS_LOAD_REPORT_DIR), "http")
  : mkdtempSync(join(tmpdir(), "circles-settings-http-evidence-"));
const ORIGIN = "https://admin.example.test";
const SEED = 0x5e771a11;
const BASELINE: PlatformSettings = {
  appName: " Fixture baseline ",
  supportEmail: " LEGACY@example.test ",
  description: "Fixture description\n",
  registrationsOpen: true,
  circleCreationEnabled: true,
  liveStreamingEnabled: true,
  maintenanceMode: false,
  maxUploadMb: 20,
  reportThreshold: 3,
};
const DESIRED: PlatformSettings = {
  ...BASELINE,
  appName: " Desired fixture ",
  supportEmail: " SUPPORT@example.test ",
  description: " New fixture description ",
};
type Behavior =
  | "success"
  | "idempotent"
  | "auth-denial"
  | "role-denial"
  | "conflict"
  | "unexpected"
  | "gated";
type Scenario = {
  name: string;
  status: number;
  boundary: "unsafe" | "auth" | "validation" | "service";
  behavior?: Behavior;
  origin?: string | null;
  marker?: string | null;
  contentType?: string | null;
  requestId?: string | null;
  bodyId?: string;
  wrap?: boolean;
  modify?: (action: Record<string, unknown>) => void;
};
type Counts = {
  auth: number;
  pool: number;
  service: number;
  mutations: number;
};
type Sample = {
  scenario: string;
  status: number;
  latencyMs: number;
  okay: boolean;
};
const scenarios: Scenario[] = [
  { name: "allowed-origin", status: 201, boundary: "service" },
  {
    name: "idempotent-response",
    status: 200,
    boundary: "service",
    behavior: "idempotent",
  },
  {
    name: "json-charset",
    status: 201,
    boundary: "service",
    contentType: "application/json; charset=utf-8",
  },
  {
    name: "wrapped-action-body-id",
    status: 201,
    boundary: "service",
    wrap: true,
    requestId: null,
  },
  { name: "missing-origin", status: 403, boundary: "unsafe", origin: null },
  {
    name: "disallowed-origin",
    status: 403,
    boundary: "unsafe",
    origin: "https://evil.example.test",
  },
  { name: "null-origin", status: 403, boundary: "unsafe", origin: "null" },
  {
    name: "origin-lookalike",
    status: 403,
    boundary: "unsafe",
    origin: "https://admin.example.test.evil.example.test",
  },
  { name: "missing-marker", status: 403, boundary: "unsafe", marker: null },
  { name: "wrong-marker", status: 403, boundary: "unsafe", marker: "true" },
  {
    name: "missing-content-type",
    status: 403,
    boundary: "unsafe",
    contentType: null,
  },
  {
    name: "text-content-type",
    status: 403,
    boundary: "unsafe",
    contentType: "text/plain",
  },
  {
    name: "unauthenticated",
    status: 401,
    boundary: "auth",
    behavior: "auth-denial",
  },
  {
    name: "analyst-role-denial",
    status: 403,
    boundary: "service",
    behavior: "role-denial",
  },
  {
    name: "missing-expected-settings",
    status: 400,
    boundary: "validation",
    modify: a => {
      delete a.expectedSettings;
    },
  },
  {
    name: "null-expected-settings",
    status: 400,
    boundary: "validation",
    modify: a => {
      a.expectedSettings = null;
    },
  },
  {
    name: "array-expected-settings",
    status: 400,
    boundary: "validation",
    modify: a => {
      a.expectedSettings = [];
    },
  },
  {
    name: "string-expected-settings",
    status: 400,
    boundary: "validation",
    modify: a => {
      a.expectedSettings = "invalid";
    },
  },
  {
    name: "extra-expected-field",
    status: 400,
    boundary: "validation",
    modify: a => {
      a.expectedSettings = { ...BASELINE, extra: true };
    },
  },
  {
    name: "wrong-expected-boolean",
    status: 400,
    boundary: "validation",
    modify: a => {
      a.expectedSettings = { ...BASELINE, maintenanceMode: "false" };
    },
  },
  {
    name: "fractional-expected-upload",
    status: 400,
    boundary: "validation",
    modify: a => {
      a.expectedSettings = { ...BASELINE, maxUploadMb: 1.5 };
    },
  },
  {
    name: "out-of-range-expected-threshold",
    status: 400,
    boundary: "validation",
    modify: a => {
      a.expectedSettings = { ...BASELINE, reportThreshold: 101 };
    },
  },
  {
    name: "missing-request-id",
    status: 400,
    boundary: "validation",
    requestId: null,
  },
  {
    name: "invalid-header-request-id",
    status: 400,
    boundary: "validation",
    requestId: "invalid",
  },
  {
    name: "invalid-body-request-id",
    status: 400,
    boundary: "validation",
    bodyId: "invalid",
  },
  {
    name: "conflicting-request-ids",
    status: 400,
    boundary: "validation",
    bodyId: "00000000-0000-4000-8000-000000999999",
  },
  {
    name: "nil-request-id",
    status: 400,
    boundary: "validation",
    requestId: "00000000-0000-0000-0000-000000000000",
  },
  {
    name: "version-seven-request-id",
    status: 400,
    boundary: "validation",
    requestId: "00000000-0000-7000-8000-000000000000",
  },
  {
    name: "service-conflict",
    status: 409,
    boundary: "service",
    behavior: "conflict",
  },
  {
    name: "unexpected-service-error",
    status: 503,
    boundary: "service",
    behavior: "unexpected",
  },
  {
    name: "missing-desired-settings",
    status: 400,
    boundary: "validation",
    modify: a => {
      delete a.value;
    },
  },
  {
    name: "empty-reason",
    status: 400,
    boundary: "validation",
    modify: a => {
      a.note = "";
    },
  },
  ...Object.keys(BASELINE).map(field => ({
    name: `expected-missing-${field}`,
    status: 400,
    boundary: "validation" as const,
    modify: (a: Record<string, unknown>) => {
      const baseline: Record<string, unknown> = { ...BASELINE };
      delete baseline[field];
      a.expectedSettings = baseline;
    },
  })),
];
function percentile(values: number[], percentileValue: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return Number(
    (
      sorted[Math.max(0, Math.ceil(sorted.length * percentileValue) - 1)] ?? 0
    ).toFixed(3)
  );
}
function shuffle<T>(values: T[], seed: number): T[] {
  let state = seed >>> 0;
  const result = [...values];
  for (let i = result.length - 1; i > 0; i--) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    const j = (state >>> 0) % (i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}
function uuid(index: number): string {
  return `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
}
afterEach(() => vi.unstubAllEnvs());

describe("settings bounded real HTTP security/load (synthetic auth and service, no DB)", () => {
  it("accounts for every request, rejects unsafe/invalid writes, forwards conflicts, and cleans up", async () => {
    vi.stubEnv("CIRCLES_ADMIN_FRONTEND_ORIGIN", ORIGIN);
    vi.stubEnv("CIRCLES_ADMIN_FRONTEND_ORIGINS", "");
    expect(process.env.CIRCLES_ADMIN_DATABASE_URL).toBeFalsy();
    expect(process.env.DATABASE_URL).toBeFalsy();
    await mkdir(OUTPUT, { recursive: true });
    const counts = new Map<number, Counts>();
    const specs = new Map<number, Scenario>();
    const samples: Sample[] = [];
    const errors: string[] = [];
    const requestContext = new AsyncLocalStorage<number>();
    const batches: Record<string, unknown>[] = [];
    const unhandled: string[] = [];
    const onUnhandled = () => {
      unhandled.push("Unexpected unhandled rejection");
    };
    process.on("unhandledRejection", onUnhandled);
    let nextIndex = 1;
    let started = 0;
    let settled = 0;
    let inFlight = 0;
    let peakInFlight = 0;
    let activeService = 0;
    let peakService = 0;
    let activeGate:
      | {
          target: number;
          entered: number;
          enteredPromise: Promise<void>;
          enteredResolve: () => void;
          released: Promise<void>;
          release: () => void;
        }
      | undefined;
    const getCounts = (index: number) => {
      const item = counts.get(index);
      if (!item) throw new Error("Unregistered fixture request");
      return item;
    };
    seams.authenticate.mockImplementation(
      async (req: Request): Promise<AdminIdentity> => {
        const index = Number(req.get("x-fixture-index"));
        getCounts(index).auth++;
        const spec = specs.get(index)!;
        if (spec.behavior === "auth-denial")
          throw new AdminAuthenticationError();
        return {
          id: String(index),
          name: "Synthetic actor",
          role: spec.behavior === "role-denial" ? "analyst" : "admin",
          openId: "fixture-only",
          operatorId: uuid(index),
          email: "fixture@example.test",
          isPlatformAdmin: false,
          sessionFingerprint: "fixture-only-not-a-token",
          expiresAt: new Date("2099-01-01T00:00:00Z"),
        };
      }
    );
    const fakePool = { query: seams.query, connect: seams.connect };
    seams.pool.mockImplementation(() => {
      getCounts(requestContext.getStore()!).pool++;
      return fakePool;
    });
    seams.execute.mockImplementation(
      async (
        pool: unknown,
        actor: AdminIdentity,
        action: AdminAction,
        requestId: string
      ): Promise<AdminActionResult> => {
        const index = Number(actor.id);
        getCounts(index).service++;
        expect(pool).toBe(fakePool);
        expect(requestId).toBe(uuid(index));
        expect(action.type).toBe("settings.update");
        if (action.type !== "settings.update")
          throw new Error("Unexpected action");
        expect(action.expectedSettings).toEqual(BASELINE);
        expect(action.value).toEqual({
          ...DESIRED,
          appName: "Desired fixture",
          supportEmail: "support@example.test",
          description: "New fixture description",
        });
        if (!canAct(actor.role, action.type))
          throw new AdminServiceError(
            403,
            "Role does not permit settings updates"
          );
        activeService++;
        peakService = Math.max(peakService, activeService);
        try {
          const spec = specs.get(index)!;
          if (spec.behavior === "gated") {
            if (!activeGate) throw new Error("Missing fixture gate");
            activeGate.entered++;
            if (activeGate.entered === activeGate.target)
              activeGate.enteredResolve();
            await activeGate.released;
          } else {
            await new Promise<void>(resolve => setTimeout(resolve, index % 3));
          }
          if (spec.behavior === "conflict")
            throw new AdminServiceError(
              409,
              "Settings changed; refresh and review"
            );
          if (spec.behavior === "unexpected")
            throw new Error("INTERNAL_FIXTURE_DETAIL_MUST_NOT_ESCAPE");
          if (spec.behavior !== "idempotent") getCounts(index).mutations++;
          return {
            action: "settings.update",
            targetId: "platform",
            idempotent: spec.behavior === "idempotent",
            enforcement: "not-applicable",
          };
        } finally {
          activeService--;
        }
      }
    );
    const app = express();
    app.use(express.json({ limit: "32kb" }));
    app.use((req, _res, next) =>
      requestContext.run(Number(req.get("x-fixture-index")), next)
    );
    registerAdminRoutes(app);
    const server = app.listen(0, "127.0.0.1");
    const sockets = new Set<import("node:net").Socket>();
    server.on("connection", socket => {
      sockets.add(socket);
      socket.once("close", () => sockets.delete(socket));
    });
    const agent = new Agent({
      keepAlive: true,
      maxSockets: 64,
      maxFreeSockets: 64,
    });
    const cleanup = {
      serverClosed: false,
      agentDestroyed: false,
      socketsRemaining: -1,
      serviceInFlight: -1,
      requestInFlight: -1,
      databaseConnections: 0,
    };
    const start = performance.now();
    let testPassed = false;
    try {
      await new Promise<void>((resolve, reject) => {
        server.once("listening", resolve);
        server.once("error", reject);
      });
      const address = server.address();
      if (!address || typeof address === "string")
        throw new Error("Missing loopback listener");
      const send = async (spec: Scenario): Promise<void> => {
        const index = nextIndex++;
        counts.set(index, { auth: 0, pool: 0, service: 0, mutations: 0 });
        specs.set(index, spec);
        const action: Record<string, unknown> = {
          type: "settings.update",
          value: { ...DESIRED },
          expectedSettings: { ...BASELINE },
          note: `Fixture reason ${index}`,
        };
        spec.modify?.(action);
        const body: Record<string, unknown> = spec.wrap
          ? { action, requestId: uuid(index) }
          : action;
        if (spec.bodyId) body.requestId = spec.bodyId;
        const headers: Record<string, string> = {
          "x-fixture-index": String(index),
        };
        if (spec.origin !== null) headers.origin = spec.origin ?? ORIGIN;
        if (spec.marker !== null)
          headers["x-circles-admin"] = spec.marker ?? "1";
        if (spec.contentType !== null)
          headers["content-type"] = spec.contentType ?? "application/json";
        if (spec.requestId !== null)
          headers["x-request-id"] = spec.requestId ?? uuid(index);
        const payload = JSON.stringify(body);
        headers["content-length"] = String(Buffer.byteLength(payload));
        started++;
        inFlight++;
        peakInFlight = Math.max(peakInFlight, inFlight);
        const requestStart = performance.now();
        let responseStatus = 0;
        let okay = false;
        try {
          const response = await new Promise<{
            status: number;
            headers: import("node:http").IncomingHttpHeaders;
            body: string;
          }>((resolve, reject) => {
            const req = httpRequest(
              {
                hostname: "127.0.0.1",
                port: address.port,
                path: "/api/admin/action",
                method: "POST",
                headers,
                agent,
              },
              res => {
                responseStatus = res.statusCode ?? 0;
                let responseBody = "";
                res.setEncoding("utf8");
                res.on("data", chunk => {
                  responseBody += chunk;
                });
                res.once("error", reject);
                res.once("aborted", () =>
                  reject(new Error("HTTP response aborted"))
                );
                res.once("end", () =>
                  resolve({
                    status: responseStatus,
                    headers: res.headers,
                    body: responseBody,
                  })
                );
              }
            );
            req.setTimeout(10_000, () =>
              req.destroy(new Error("Bounded fixture HTTP timeout"))
            );
            req.once("error", reject);
            req.end(payload);
          });
          expect(response.status, spec.name).toBe(spec.status);
          expect(response.headers["cache-control"], spec.name).toBe("no-store");
          expect(response.headers["set-cookie"]).toBeUndefined();
          const allowedOrigin =
            (spec.origin ?? ORIGIN) === ORIGIN && spec.origin !== null;
          expect(response.headers["access-control-allow-origin"]).toBe(
            allowedOrigin ? ORIGIN : undefined
          );
          expect(response.headers["access-control-allow-credentials"]).toBe(
            allowedOrigin ? "true" : undefined
          );
          if (allowedOrigin) expect(response.headers.vary).toBe("Origin");
          const decoded = JSON.parse(response.body);
          expect(response.body).not.toContain(
            "INTERNAL_FIXTURE_DETAIL_MUST_NOT_ESCAPE"
          );
          if (spec.status === 503)
            expect(decoded).toEqual({
              error: "Administrative service is temporarily unavailable",
            });
          if (spec.status === 401)
            expect(decoded).toEqual({
              error: "Administrative authentication is required",
            });
          if (spec.status === 409)
            expect(decoded).toEqual({
              error: "Settings changed; refresh and review",
            });
          if (spec.status < 400)
            expect(decoded).toMatchObject({
              requestId: uuid(index),
              result: {
                action: "settings.update",
                idempotent: spec.behavior === "idempotent",
              },
            });
          const expected = {
            auth: spec.boundary === "unsafe" ? 0 : 1,
            pool: spec.boundary === "service" ? 1 : 0,
            service: spec.boundary === "service" ? 1 : 0,
            mutations: spec.status === 201 ? 1 : 0,
          };
          expect(getCounts(index), spec.name).toEqual(expected);
          okay = true;
        } finally {
          samples.push({
            scenario: spec.name,
            status: responseStatus,
            latencyMs: performance.now() - requestStart,
            okay,
          });
          inFlight--;
          settled++;
          if (settled % 256 === 0)
            console.log(
              `[http-load] settled=${settled} started=${started} peak-in-flight=${peakInFlight} current=${inFlight}`
            );
        }
      };
      const runBatch = async (
        name: string,
        items: Scenario[],
        workers: number,
        gated = false
      ) => {
        let cursor = 0;
        const before = samples.length;
        const batchStart = performance.now();
        const promises = Array.from({ length: workers }, async () => {
          const workerFailures: string[] = [];
          while (cursor < items.length) {
            const item = items[cursor++];
            try {
              await send(item);
            } catch (error) {
              workerFailures.push(
                `${item.name}: ${error instanceof Error ? error.message : "Unknown failure"}`
              );
            }
          }
          return workerFailures;
        });
        if (gated) {
          const gate = activeGate!;
          let timer: ReturnType<typeof setTimeout> | undefined;
          try {
            await Promise.race([
              gate.enteredPromise,
              new Promise<never>((_resolve, reject) => {
                timer = setTimeout(
                  () =>
                    reject(
                      new Error("Gate failed to fill within five seconds")
                    ),
                  5000
                );
              }),
            ]);
            expect(gate.entered).toBe(workers);
            expect(activeService).toBe(workers);
            console.log(
              `[http-load] actual HTTP/service gate filled ${gate.entered}/${workers}`
            );
          } catch (error) {
            errors.push(
              error instanceof Error ? error.message : "Gate failure"
            );
          } finally {
            if (timer) clearTimeout(timer);
            gate.release();
          }
        }
        const outcomes = await Promise.allSettled(promises);
        for (const result of outcomes) {
          if (result.status === "fulfilled") errors.push(...result.value);
          else errors.push("Unexpected rejected worker");
        }
        const measured = samples.slice(before);
        const elapsedMs = performance.now() - batchStart;
        batches.push({
          name,
          workers,
          fulfilledWorkers: outcomes.filter(o => o.status === "fulfilled")
            .length,
          rejectedWorkers: outcomes.filter(o => o.status === "rejected").length,
          requested: items.length,
          settled: measured.length,
          passed: measured.filter(s => s.okay).length,
          elapsedMs: Number(elapsedMs.toFixed(3)),
          requestsPerSecond: Number(
            ((measured.length * 1000) / elapsedMs).toFixed(3)
          ),
          p50Ms: percentile(
            measured.map(s => s.latencyMs),
            0.5
          ),
          p95Ms: percentile(
            measured.map(s => s.latencyMs),
            0.95
          ),
          p99Ms: percentile(
            measured.map(s => s.latencyMs),
            0.99
          ),
          gated,
        });
        console.log(
          `[http-load] ${name}: settled=${measured.length}/${items.length} workers=${workers} elapsedMs=${elapsedMs.toFixed(3)} p95Ms=${percentile(
            measured.map(s => s.latencyMs),
            0.95
          )}`
        );
      };
      for (const workers of [32, 64]) {
        await runBatch(
          `mixed-security-${workers}`,
          shuffle(
            Array.from(
              { length: 1024 },
              (_, i) => scenarios[i % scenarios.length]
            ),
            SEED + workers
          ),
          workers
        );
        let enteredResolve!: () => void;
        let release!: () => void;
        activeGate = {
          target: workers,
          entered: 0,
          enteredPromise: new Promise<void>(resolve => {
            enteredResolve = resolve;
          }),
          enteredResolve: () => enteredResolve(),
          released: new Promise<void>(resolve => {
            release = resolve;
          }),
          release: () => release(),
        };
        await runBatch(
          `gated-service-${workers}`,
          Array.from({ length: workers }, () => ({
            name: "gated-success",
            status: 201,
            boundary: "service" as const,
            behavior: "gated" as const,
          })),
          workers,
          true
        );
        activeGate = undefined;
      }
      expect(started).toBe(2144);
      expect(settled).toBe(started);
      expect(peakInFlight).toBe(64);
      expect(peakService).toBe(64);
      expect(seams.pool).toHaveBeenCalledTimes(
        [...counts.values()].reduce((sum, c) => sum + c.pool, 0)
      );
      expect(seams.query).not.toHaveBeenCalled();
      expect(seams.connect).not.toHaveBeenCalled();
      expect(errors).toEqual([]);
      expect(unhandled).toEqual([]);
      testPassed = true;
    } catch (error) {
      errors.push(
        error instanceof Error ? error.message : "Unexpected suite failure"
      );
      throw error;
    } finally {
      activeGate?.release();
      agent.destroy();
      cleanup.agentDestroyed = true;
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close(error => (error ? reject(error) : resolve()))
      );
      await new Promise<void>(resolve => setImmediate(resolve));
      for (const socket of sockets) socket.destroy();
      await new Promise<void>(resolve => setImmediate(resolve));
      cleanup.serverClosed = !server.listening;
      cleanup.socketsRemaining = sockets.size;
      cleanup.serviceInFlight = activeService;
      cleanup.requestInFlight = inFlight;
      process.off("unhandledRejection", onUnhandled);
      const elapsedMs = performance.now() - start;
      const statuses: Record<string, number> = {};
      const byScenario: Record<
        string,
        { requests: number; passed: number; statuses: Record<string, number> }
      > = {};
      for (const sample of samples) {
        statuses[String(sample.status)] =
          (statuses[String(sample.status)] ?? 0) + 1;
        const entry = (byScenario[sample.scenario] ??= {
          requests: 0,
          passed: 0,
          statuses: {},
        });
        entry.requests++;
        entry.passed += Number(sample.okay);
        entry.statuses[String(sample.status)] =
          (entry.statuses[String(sample.status)] ?? 0) + 1;
      }
      const totals = [...counts.values()].reduce(
        (sum, c) => ({
          auth: sum.auth + c.auth,
          pool: sum.pool + c.pool,
          service: sum.service + c.service,
          mutations: sum.mutations + c.mutations,
        }),
        { auth: 0, pool: 0, service: 0, mutations: 0 }
      );
      const clean =
        cleanup.serverClosed &&
        cleanup.agentDestroyed &&
        cleanup.socketsRemaining === 0 &&
        activeService === 0 &&
        inFlight === 0;
      const result = {
        id: "http",
        passed:
          testPassed && clean && errors.length === 0 && unhandled.length === 0,
        seed: SEED,
        transport:
          "real node:http to loopback ephemeral Express registerAdminRoutes",
        authentication:
          "synthetic vi mock; no provider or session verification",
        service:
          "synthetic gated mutation/error/role service using shared canAct; not real executeAdminAction",
        database: "sentinel mock only; zero real DB connections/queries",
        started,
        settled,
        passedRequests: samples.filter(s => s.okay).length,
        peakInFlight,
        peakServiceInFlight: peakService,
        elapsedMs: Number(elapsedMs.toFixed(3)),
        requestsPerSecond: Number(((settled * 1000) / elapsedMs).toFixed(3)),
        latencyMs: {
          min: percentile(
            samples.map(s => s.latencyMs),
            0
          ),
          p50: percentile(
            samples.map(s => s.latencyMs),
            0.5
          ),
          p95: percentile(
            samples.map(s => s.latencyMs),
            0.95
          ),
          p99: percentile(
            samples.map(s => s.latencyMs),
            0.99
          ),
          max: percentile(
            samples.map(s => s.latencyMs),
            1
          ),
        },
        statuses,
        seamCounts: totals,
        batches,
        scenarios: byScenario,
        cleanup,
        unhandledRejections: unhandled.length,
        errors,
      };
      await writeFile(
        `${OUTPUT}/results.json`,
        JSON.stringify(result, null, 2) + "\n"
      );
      await writeFile(
        `${OUTPUT}/report.md`,
        `# Settings real HTTP load/security verification\n\nResult: **${result.passed ? "PASS" : "FAIL"}**. Fixed seed: ${SEED}. ${started} requests started, ${settled} settled, ${result.passedRequests} met all assertions. Peak HTTP in-flight: ${peakInFlight}; peak synthetic service in-flight: ${peakService}. Elapsed: ${result.elapsedMs} ms (includes server start/cleanup); observed local request rate: ${result.requestsPerSecond}/s. End-to-end p50/p95/p99: ${result.latencyMs.p50}/${result.latencyMs.p95}/${result.latencyMs.p99} ms.\n\n## Evidence and assertions\n\nActual Express registerAdminRoutes and JSON parsing received real TCP HTTP requests on a finite 127.0.0.1 ephemeral listener. Two 1,024-request mixed batches used 32 and 64 workers. Separate 32/64-request gated batches reached all workers inside the synthetic service before explicit release. Every worker and request was settled and accounted for; all unexpected statuses, bodies, seam invocations or transport errors fail the suite. Per-scenario counts and latency metrics are in results.json.\n\nThe suite checks origin allowlisting, missing/disallowed/null/lookalike origins, exact custom marker, JSON content type including charset, unauthenticated and synthetic role denial, malformed/non-object/missing/extra expectedSettings including each of its nine missing fields, invalid/missing/conflicting IDs, wrapped actions and body IDs, baseline whitespace preservation and desired normalization, HTTP 400/401/403/409, idempotent 200 versus fresh 201, 503 sanitization, no-store, allowed-origin CORS/Vary/credentials, and absence of response cookies. Unsafe requests never enter authentication, pool acquisition or service. Authentication/validation rejections never invoke the service or fake mutations. Role/conflict errors invoke the service seam but never fake mutation.\n\n## Boundaries and limitations\n\nAuthentication, Supabase and mutation service are vi mocks; role enforcement uses shared canAct inside the synthetic service, not real SDK/service authorization. Pool is a sentinel whose query/connect throw, and neither was called. This is real HTTP and real route/parser load, **not real database/service concurrency or production capacity**. No production/Supabase connection, ambient credential, provider, browser, staging, commit, push or deployment was used. HTTP keep-alive client maxSockets was 64; observed timings include assertions, artificial 0–2ms service delays and shared sandbox contention. No TLS, reverse proxy, browser CORS enforcement, MFA/session issuance, native runtime or production grants were verified. Malformed expectedSettings values were tested, not syntactically invalid JSON middleware behavior.\n\n## Cleanup\n\n${JSON.stringify(cleanup, null, 2)}\n\nUnexpected errors: ${errors.length}. Unhandled rejections: ${unhandled.length}.\n`
      );
      console.log(
        `[http-load] evidence saved; pass=${result.passed} requests=${settled} peak=${peakInFlight} cleanup=${clean}`
      );
      expect(cleanup).toMatchObject({
        serverClosed: true,
        agentDestroyed: true,
        socketsRemaining: 0,
        serviceInFlight: 0,
        requestInFlight: 0,
        databaseConnections: 0,
      });
    }
  }, 120_000);
});
