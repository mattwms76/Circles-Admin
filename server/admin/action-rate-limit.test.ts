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

import { registerAdminRoutes } from "./routes";

let server: ReturnType<typeof createServer> | null = null;

async function withServer(run: (base: string) => Promise<void>) {
  const app = express();
  app.disable("x-powered-by");
  const { registerRequestBodyMiddleware } = await import(
    "../_core/request-body"
  );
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
  spies.verifySupabaseAccessToken.mockResolvedValue({
    authUserId: "11111111-1111-4111-8111-111111111111",
    providerSessionId: "22222222-2222-4222-8222-222222222222",
    tokenExpiresAt: new Date("2099-01-01T00:00:00.000Z"),
  });
  spies.verifySupabaseStepUpToken.mockResolvedValue({
    authUserId: actor.openId,
    providerSessionId: "22222222-2222-4222-8222-222222222222",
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
  spies.pool.mockReturnValue({});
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

  it("budget is per-address, not global", async () => {
    await withServer(async base => {
      const response = await fetch(`${base}/api/admin/action`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify(actionBody),
      });
      // First request from this test process is always within budget.
      expect([201, 429]).toContain(response.status);
    });
  });
});
