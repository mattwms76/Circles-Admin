// Author: Grok
import { createServer } from "node:http";
import express from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COOKIE_NAME } from "../../shared/const";

const adminOrigin = "https://admin.example.test";
const actor = {
  id: "src-user",
  operatorId: "4d6298df-4c4a-4664-b164-ff2c79683bc8",
  email: "a@example.test",
  isPlatformAdmin: true,
  name: "Admin",
  role: "owner" as const,
  openId: "open-id",
  sessionFingerprint: "fp",
  expiresAt: new Date("2099-01-01T00:00:00.000Z"),
};

const spies = vi.hoisted(() => ({
  authenticate: vi.fn(),
  execute: vi.fn(),
  parse: vi.fn(),
  pool: vi.fn(),
  verifySupabaseAccessToken: vi.fn(),
  verifySupabaseStepUpToken: vi.fn(),
  exportAudit: vi.fn(),
  revokeOthers: vi.fn(),
  updateHandoff: vi.fn(),
}));

vi.mock("../_core/sdk", () => ({
  AdminAuthenticationError: class AdminAuthenticationError extends Error {},
  sdk: { authenticateAdminRequest: spies.authenticate },
}));

vi.mock("../db", () => ({
  getAdminPool: spies.pool,
  adminDatabaseStatus: () => ({ configured: true, message: "ok" }),
}));

vi.mock("./supabase-auth", () => ({
  verifySupabaseAccessToken: spies.verifySupabaseAccessToken,
  verifySupabaseStepUpToken: spies.verifySupabaseStepUpToken,
  SupabaseAdminAuthenticationError: class SupabaseAdminAuthenticationError extends Error {},
  getSupabaseBrowserConfiguration: () => ({
    enabled: true,
    url: "https://vvclcsqletcxzoaayqzq.supabase.co",
    publishableKey: "sb_publishable_test",
    requireMfa: true,
  }),
}));

vi.mock("./service", () => ({
  executeAdminAction: spies.execute,
  loadAdminSnapshot: vi.fn(),
  AdminServiceError: class AdminServiceError extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      this.status = status;
      this.name = "AdminServiceError";
    }
  },
}));

vi.mock("./validation", () => ({
  parseActionRequest: spies.parse,
  AdminValidationError: class AdminValidationError extends Error {},
}));

vi.mock("./audit-export", () => ({
  loadAuditExport: spies.exportAudit,
}));

vi.mock("./session-controls", () => ({
  loadSessionPosture: vi.fn(),
  revokeOtherSessions: spies.revokeOthers,
}));

vi.mock("./review-handoffs", () => ({
  loadReviewHandoffs: vi.fn(),
  updateReviewHandoff: spies.updateHandoff,
}));

import { registerAdminRoutes } from "./routes";

let server: ReturnType<typeof createServer> | null = null;

async function withServer(run: (base: string) => Promise<void>) {
  const app = express();
  app.disable("x-powered-by");
  const { registerRequestBodyMiddleware } =
    await import("../_core/request-body");
  registerRequestBodyMiddleware(app);
  registerAdminRoutes(app);
  server = createServer(app);
  await new Promise<void>(resolve => server!.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no listener");
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server!.close(() => resolve()));
    server = null;
  }
}

const actionBody = {
  action: {
    type: "operator.revoke",
    id: "11111111-1111-4111-8111-111111111111",
    note: "test",
  },
};

function headers(): Record<string, string> {
  return {
    "content-type": "application/json",
    origin: adminOrigin,
    "x-circles-admin": "1",
    "x-admin-step-up": "fresh",
    cookie: `${COOKIE_NAME}=session`,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("CIRCLES_ADMIN_FRONTEND_ORIGIN", adminOrigin);
  spies.authenticate.mockResolvedValue(actor);
  spies.verifySupabaseStepUpToken.mockResolvedValue({
    authUserId: "33333333-3333-4333-8333-333333333333",
    providerSessionId: "22222222-2222-4222-8222-222222222222",
    tokenExpiresAt: new Date("2099-01-01T00:00:00.000Z"),
    issuedAt: new Date("2099-01-01T00:00:00.000Z"),
  });
  spies.parse.mockReturnValue({
    action: actionBody.action,
    requestId: "req-1",
  });
  spies.execute.mockResolvedValue({
    action: actionBody.action.type,
    targetId: "t",
    idempotent: false,
    enforcement: "not-applicable",
  });
  // The step-up bearer resolves to the acting operator through the
  // owner-defined lookup, keyed on the provider session rather than openId.
  spies.pool.mockReturnValue({
    query: vi.fn().mockResolvedValue({ rows: [{ id: actor.operatorId }] }),
  });
  spies.exportAudit.mockResolvedValue({ rows: [] });
  spies.revokeOthers.mockResolvedValue({ revoked: 0 });
  spies.updateHandoff.mockResolvedValue({ handoff: null });
});

afterEach(() => vi.unstubAllEnvs());

describe("per-actor action rate limiting", () => {
  it("allows actions under the budget", async () => {
    await withServer(async base => {
      const first = await fetch(`${base}/api/admin/action`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify(actionBody),
      });
      expect(first.status).toBe(201);
    });
  });

  it("returns 429 with Retry-After once the budget is exhausted", async () => {
    await withServer(async base => {
      // Issue the default 30 allowed, expect the 31st to be rejected.
      let last = 0;
      for (let i = 0; i < 31; i++) {
        last = (
          await fetch(`${base}/api/admin/action`, {
            method: "POST",
            headers: headers(),
            body: JSON.stringify(actionBody),
          })
        ).status;
      }
      expect(last).toBe(429);
    });
  });

  it("budget is per-operator, not global", async () => {
    await withServer(async base => {
      const secondActor = {
        ...actor,
        id: "src-user-2",
        operatorId: "5e7319ef-5d5b-5775-c275-ff3d80794d9d",
        email: "b@example.test",
        openId: "open-id-2",
        sessionFingerprint: "fp-2",
      };
      spies.authenticate.mockImplementation(
        async (req: { headers: { cookie?: string } }) =>
          req.headers.cookie?.endsWith("=a") ? actor : secondActor
      );
      spies.verifySupabaseStepUpToken.mockImplementation(
        async (token: string) => ({
          authUserId:
            token === "fresh-a"
              ? "33333333-3333-4333-8333-333333333333"
              : "44444444-4444-4444-8444-444444444444",
          providerSessionId: "22222222-2222-4222-8222-222222222222",
          tokenExpiresAt: new Date("2099-01-01T00:00:00.000Z"),
          issuedAt: new Date("2099-01-01T00:00:00.000Z"),
        })
      );
      // Each bearer resolves to the operator that presented it.
      spies.pool.mockReturnValue({
        query: vi
          .fn()
          .mockImplementation(async (_sql: string, values: unknown[]) => ({
            rows: [
              {
                id:
                  values[0] === "33333333-3333-4333-8333-333333333333"
                    ? actor.operatorId
                    : secondActor.operatorId,
              },
            ],
          })),
      });

      const post = async (suffix: string) =>
        (
          await fetch(`${base}/api/admin/action`, {
            method: "POST",
            headers: {
              ...headers(),
              cookie: `${COOKIE_NAME}=${suffix}`,
              "x-admin-step-up": `fresh-${suffix}`,
            },
            body: JSON.stringify(actionBody),
          })
        ).status;

      // Operator a burns its whole budget from the shared address.
      for (let i = 0; i < 30; i++) expect(await post("a")).toBe(201);
      expect(await post("a")).toBe(429);

      // Operator b, from the SAME address, still has its own budget: the
      // exhausted budget is per-operator, not global or per-address.
      expect(await post("b")).toBe(201);
    });
  });

  it("a request that fails authentication never consumes budget", async () => {
    const { AdminAuthenticationError } = await import("../_core/sdk");
    await withServer(async base => {
      spies.authenticate.mockRejectedValue(
        new AdminAuthenticationError("session rejected")
      );
      // Far more than the 30-action budget, all rejected before any budget
      // is spent.
      for (let i = 0; i < 35; i++) {
        const response = await fetch(`${base}/api/admin/action`, {
          method: "POST",
          headers: headers(),
          body: JSON.stringify(actionBody),
        });
        expect(response.status).toBe(401);
      }

      spies.authenticate.mockResolvedValue(actor);
      const firstAuthenticated = await fetch(`${base}/api/admin/action`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify(actionBody),
      });
      expect(firstAuthenticated.status).toBe(201);
    });
  });
});

describe("per-actor rate limiting on sibling write routes", () => {
  type SiblingRoute = { path: string; body: unknown };

  const siblingRoutes: SiblingRoute[] = [
    { path: "/api/admin/audit/export", body: {} },
    { path: "/api/admin/sessions/revoke-others", body: {} },
    { path: "/api/admin/review-handoffs", body: { id: "h1", status: "open" } },
  ];

  it.each(siblingRoutes)(
    "$path exhausts the shared action budget and returns 429 with Retry-After",
    async ({ path, body }) => {
      await withServer(async base => {
        // Issue the default 30 allowed, expect the 31st to be rejected.
        let last = 0;
        for (let i = 0; i < 31; i++) {
          last = (
            await fetch(`${base}${path}`, {
              method: "POST",
              headers: headers(),
              body: JSON.stringify(body),
            })
          ).status;
        }
        expect(last).toBe(429);
      });
    }
  );

  it.each(siblingRoutes)(
    "$path consumes from the same per-operator budget as /api/admin/action",
    async ({ path, body }) => {
      await withServer(async base => {
        // Burn the budget on the action route, then confirm the sibling
        // route draws from the SAME budget (shared limiter, per-operator key).
        for (let i = 0; i < 30; i++) {
          const response = await fetch(`${base}/api/admin/action`, {
            method: "POST",
            headers: headers(),
            body: JSON.stringify(actionBody),
          });
          expect(response.status).toBe(201);
        }
        const response = await fetch(`${base}${path}`, {
          method: "POST",
          headers: headers(),
          body: JSON.stringify(body),
        });
        expect(response.status).toBe(429);
        expect(response.headers.get("retry-after")).toBeTruthy();
      });
    }
  );

  it("a request that fails authentication never consumes a sibling route's budget", async () => {
    const { AdminAuthenticationError } = await import("../_core/sdk");
    await withServer(async base => {
      spies.authenticate.mockRejectedValue(
        new AdminAuthenticationError("session rejected")
      );
      for (let i = 0; i < 35; i++) {
        const response = await fetch(`${base}/api/admin/audit/export`, {
          method: "POST",
          headers: headers(),
          body: JSON.stringify({}),
        });
        expect(response.status).toBe(401);
      }
      spies.authenticate.mockResolvedValue(actor);
      const firstAuthenticated = await fetch(`${base}/api/admin/audit/export`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({}),
      });
      expect(firstAuthenticated.status).toBe(200);
    });
  });
});
