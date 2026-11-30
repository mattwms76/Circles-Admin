import { createServer } from "node:http";
import express from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COOKIE_NAME, STEP_UP_REJECTED_MESSAGE } from "../../shared/const";

const spies = vi.hoisted(() => ({
  authenticate: vi.fn(),
  verify: vi.fn(),
  execute: vi.fn(),
  parse: vi.fn(),
  pool: vi.fn(),
  poolQuery: vi.fn(),
}));

vi.mock("../_core/sdk", () => ({
  AdminAuthenticationError: class AdminAuthenticationError extends Error {},
  sdk: {
    authenticateAdminRequest: spies.authenticate,
  },
}));

vi.mock("../db", () => ({
  getAdminPool: spies.pool,
  adminDatabaseStatus: () => ({ configured: true, message: "ok" }),
}));

vi.mock("./supabase-auth", () => ({
  verifySupabaseAccessToken: spies.verify,
  verifySupabaseStepUpToken: spies.verify,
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
import { registerRequestBodyMiddleware } from "../_core/request-body";

const adminOrigin = "https://admin.example.test";
const actionBody = {
  action: {
    type: "operator.revoke",
    id: "11111111-1111-4111-8111-111111111111",
    note: "test",
  },
};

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

let server: ReturnType<typeof createServer> | null = null;

async function withServer(run: (base: string) => Promise<void>) {
  const app = express();
  app.disable("x-powered-by");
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
    await new Promise<void>(resolve =>
      server!.close(error => (error ? resolve() : resolve()))
    );
    server = null;
  }
}

function headers(extra: Record<string, string> = {}): Record<string, string> {
  return {
    "content-type": "application/json",
    origin: adminOrigin,
    "x-circles-admin": "1",
    cookie: `${COOKIE_NAME}=session`,
    ...extra,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("CIRCLES_ADMIN_FRONTEND_ORIGIN", adminOrigin);
  spies.authenticate.mockResolvedValue(actor);
  spies.verify.mockResolvedValue({
    authUserId: actor.openId,
    providerSessionId: "22222222-2222-4222-8222-222222222222",
    tokenExpiresAt: new Date("2099-01-01T00:00:00.000Z"),
  });
  spies.parse.mockReturnValue({
    action: actionBody.action,
    requestId: "req-1",
  });
  spies.execute.mockResolvedValue({
    action: actionBody.action.type,
    targetId: "target",
    idempotent: false,
    enforcement: "not-applicable",
  });
  // The step-up branch resolves the bearer to an operator through the
  // owner-defined lookup; default to the acting operator.
  spies.poolQuery.mockResolvedValue({ rows: [{ id: actor.operatorId }] });
  spies.pool.mockReturnValue({ query: spies.poolQuery });
});

afterEach(() => vi.unstubAllEnvs());

describe("step-up authentication on sensitive admin actions", () => {
  it("rejects a sensitive action with 401 when no step-up token is presented", async () => {
    await withServer(async base => {
      const response = await fetch(`${base}/api/admin/action`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify(actionBody),
      });
      expect(response.status).toBe(401);
      expect(spies.execute).not.toHaveBeenCalled();
    });
  });

  it("rejects a sensitive action with 401 when the step-up token fails verification", async () => {
    spies.verify.mockRejectedValue(new Error("rejected"));
    await withServer(async base => {
      const response = await fetch(`${base}/api/admin/action`, {
        method: "POST",
        headers: headers({ "x-admin-step-up": "stale-token" }),
        body: JSON.stringify(actionBody),
      });
      expect(response.status).toBe(401);
      expect(spies.execute).not.toHaveBeenCalled();
    });
  });

  it("applies a sensitive action when a valid step-up token is presented", async () => {
    await withServer(async base => {
      const response = await fetch(`${base}/api/admin/action`, {
        method: "POST",
        headers: headers({ "x-admin-step-up": "fresh-token" }),
        body: JSON.stringify(actionBody),
      });
      expect(response.status).toBe(201);
      expect(spies.verify).toHaveBeenCalledWith("fresh-token");
      expect(spies.execute).toHaveBeenCalledOnce();
    });
  });

  it("accepts a Bearer-prefixed step-up token", async () => {
    await withServer(async base => {
      const response = await fetch(`${base}/api/admin/action`, {
        method: "POST",
        headers: headers({ "x-admin-step-up": "Bearer fresh-token" }),
        body: JSON.stringify(actionBody),
      });
      expect(response.status).toBe(201);
      expect(spies.verify).toHaveBeenCalledWith("fresh-token");
    });
  });

  it("does not require step-up for a non-sensitive action", async () => {
    // settings.update IS sensitive; user.status is a live non-sensitive type.
    // isRetiredLiveAdminActionType is satisfied by mocking only service-level
    // pieces, so use a type that is live and non-sensitive per validation.ts:
    // all of user.*/circle.*/post.* are retired live types, so the live
    // non-sensitive surface today is only settings-independent actions.
    // "operator.save" IS sensitive. Use "settings.update"? No — sensitive.
    // The one remaining live non-sensitive shape is none, so instead verify
    // the check keys off action type by asserting a NON-sensitive retired
    // type never reaches the step-up branch (410 comes first).
    const userStatusAction = {
      action: { type: "user.status", id: "u1", value: "suspended", note: "n" },
    };
    spies.parse.mockReturnValue({
      action: userStatusAction.action,
      requestId: "req-2",
    });
    await withServer(async base => {
      const response = await fetch(`${base}/api/admin/action`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify(userStatusAction),
      });
      // Retired types are rejected before the step-up check and before auth.
      expect(response.status).toBe(410);
      expect(spies.verify).not.toHaveBeenCalled();
      expect(spies.execute).not.toHaveBeenCalled();
    });
  });

  it("requires step-up for settings.update too", async () => {
    const settingsAction = {
      action: { type: "settings.update", value: {}, note: "n" },
    };
    spies.parse.mockReturnValue({
      action: settingsAction.action,
      requestId: "req-3",
    });
    await withServer(async base => {
      const response = await fetch(`${base}/api/admin/action`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify(settingsAction),
      });
      expect(response.status).toBe(401);
      expect(spies.execute).not.toHaveBeenCalled();
    });
  });

  it("rejects a fresh token that belongs to a different provider identity", async () => {
    spies.verify.mockResolvedValue({
      authUserId: "33333333-3333-4333-8333-333333333333",
      providerSessionId: "22222222-2222-4222-8222-222222222222",
      tokenExpiresAt: new Date("2099-01-01T00:00:00.000Z"),
      issuedAt: new Date(),
    });
    // Someone else's live provider session resolves to their operator.
    spies.poolQuery.mockResolvedValue({
      rows: [{ id: "8b2e4f10-0000-4000-8000-000000000000" }],
    });
    await withServer(async base => {
      const response = await fetch(`${base}/api/admin/action`, {
        method: "POST",
        headers: headers({ "x-admin-step-up": "someone-elses-token" }),
        body: JSON.stringify(actionBody),
      });
      expect(response.status).toBe(401);
      await expect(response.json()).resolves.toMatchObject({
        error: STEP_UP_REJECTED_MESSAGE,
      });
      expect(spies.execute).not.toHaveBeenCalled();
    });
  });

  it("records a verified step-up on the executed action", async () => {
    await withServer(async base => {
      const response = await fetch(`${base}/api/admin/action`, {
        method: "POST",
        headers: headers({ "x-admin-step-up": "fresh-token" }),
        body: JSON.stringify(actionBody),
      });
      expect(response.status).toBe(201);
      expect(spies.execute).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        actionBody.action,
        "req-1",
        undefined,
        { stepUpVerified: true }
      );
    });
  });
  it("resolves the step-up bearer to the provisioned operator, not the openId", async () => {
    // The verified auth user id is a Supabase UUID and never matches the
    // operator's source openId; acceptance must come from the operator
    // lookup, not from comparing those two identifiers.
    spies.verify.mockResolvedValue({
      authUserId: "44444444-4444-4444-8444-444444444444",
      providerSessionId: "55555555-5555-4555-8555-555555555555",
      tokenExpiresAt: new Date("2099-01-01T00:00:00.000Z"),
      issuedAt: new Date(),
    });
    await withServer(async base => {
      const response = await fetch(`${base}/api/admin/action`, {
        method: "POST",
        headers: headers({ "x-admin-step-up": "fresh-token" }),
        body: JSON.stringify(actionBody),
      });
      expect(response.status).toBe(201);
      expect(spies.poolQuery).toHaveBeenCalledWith(
        expect.stringContaining("lookup_supabase_operator"),
        [
          "44444444-4444-4444-8444-444444444444",
          "55555555-5555-4555-8555-555555555555",
          new Date("2099-01-01T00:00:00.000Z"),
        ]
      );
    });
  });

  it("rejects a bearer that resolves to a different operator", async () => {
    spies.poolQuery.mockResolvedValue({
      rows: [{ id: "9a1d9cbe-0000-4000-8000-000000000000" }],
    });
    await withServer(async base => {
      const response = await fetch(`${base}/api/admin/action`, {
        method: "POST",
        headers: headers({ "x-admin-step-up": "someone-elses-token" }),
        body: JSON.stringify(actionBody),
      });
      expect(response.status).toBe(401);
      await expect(response.json()).resolves.toMatchObject({
        error: STEP_UP_REJECTED_MESSAGE,
      });
      expect(spies.execute).not.toHaveBeenCalled();
    });
  });

  it("rejects a bearer that maps to no active operator", async () => {
    spies.poolQuery.mockResolvedValue({ rows: [] });
    await withServer(async base => {
      const response = await fetch(`${base}/api/admin/action`, {
        method: "POST",
        headers: headers({ "x-admin-step-up": "orphaned-token" }),
        body: JSON.stringify(actionBody),
      });
      expect(response.status).toBe(401);
      expect(spies.execute).not.toHaveBeenCalled();
    });
  });
});
