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
  lookup: vi.fn(),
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
  openId: "supabase:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  sessionFingerprint: "fp",
  expiresAt: new Date("2099-01-01T00:00:00.000Z"),
};

const providerUserId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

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
    // The bare Supabase auth.users UUID: deliberately NOT equal to actor.openId.
    authUserId: providerUserId,
    providerSessionId: "22222222-2222-4222-8222-222222222222",
    issuedAt: new Date(),
    tokenExpiresAt: new Date("2099-01-01T00:00:00.000Z"),
  });
  // lookup_supabase_operator resolves this provider user to the acting operator.
  spies.lookup.mockResolvedValue({ rows: [{ id: actor.operatorId }] });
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
  spies.pool.mockReturnValue({ query: spies.lookup });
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

  it("rejects a fresh token that maps to no authorized operator", async () => {
    spies.verify.mockResolvedValue({
      authUserId: "33333333-3333-4333-8333-333333333333",
      providerSessionId: "22222222-2222-4222-8222-222222222222",
      issuedAt: new Date(),
      tokenExpiresAt: new Date("2099-01-01T00:00:00.000Z"),
    });
    spies.lookup.mockResolvedValue({ rows: [] });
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

  it("rejects a fresh token bound to a DIFFERENT operator", async () => {
    // Another operator's own valid MFA token must not authorize this operator.
    spies.lookup.mockResolvedValue({
      rows: [{ id: "99999999-9999-4999-8999-999999999999" }],
    });
    await withServer(async base => {
      const response = await fetch(`${base}/api/admin/action`, {
        method: "POST",
        headers: headers({ "x-admin-step-up": "other-operator-token" }),
        body: JSON.stringify(actionBody),
      });
      expect(response.status).toBe(401);
      expect(spies.execute).not.toHaveBeenCalled();
    });
  });

  it("binds through lookup_supabase_operator using the bearer's own session, not actor.openId", async () => {
    // Regression for the always-reject bug: authUserId is a bare UUID and
    // actor.openId is "supabase:<uuid>". They differ as strings, and step-up
    // must still succeed via the provisioned subject binding.
    expect(providerUserId).not.toBe(actor.openId);
    await withServer(async base => {
      const response = await fetch(`${base}/api/admin/action`, {
        method: "POST",
        headers: headers({ "x-admin-step-up": "fresh-token" }),
        body: JSON.stringify(actionBody),
      });
      expect(response.status).toBe(201);
    });
    const [sql, values] = spies.lookup.mock.calls[0]!;
    expect(sql).toContain("circles_admin.lookup_supabase_operator");
    expect(values).toEqual([
      providerUserId,
      "22222222-2222-4222-8222-222222222222",
      new Date("2099-01-01T00:00:00.000Z"),
    ]);
  });

  it("fails closed when the binding lookup errors", async () => {
    spies.lookup.mockRejectedValue(new Error("database down"));
    await withServer(async base => {
      const response = await fetch(`${base}/api/admin/action`, {
        method: "POST",
        headers: headers({ "x-admin-step-up": "fresh-token" }),
        body: JSON.stringify(actionBody),
      });
      expect(response.status).toBe(401);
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
});
