import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import { STEP_UP_HEADER, STEP_UP_REQUIRED_ERROR } from "../../shared/const";
import type { AdminIdentity } from "./types";
import {
  SUPABASE_ADMIN_PROJECT_URL,
  SupabaseAdminAuthenticationError,
  verifySupabaseStepUpToken,
} from "./supabase-auth";
import * as supabaseAuth from "./supabase-auth";

const spies = vi.hoisted(() => ({ authenticate: vi.fn(), pool: vi.fn() }));
vi.mock("../_core/sdk", () => ({
  AdminAuthenticationError: class AdminAuthenticationError extends Error {},
  sdk: {
    authenticateAdminRequest: spies.authenticate,
    revokeRequestSessions: vi.fn(),
  },
}));
vi.mock("../db", async importOriginal => ({
  ...(await importOriginal<typeof import("../db")>()),
  getAdminPool: spies.pool,
}));
import { registerAdminRoutes } from "./routes";

const actorOpenId = "52c7c3e4-1b50-4b15-9cc7-9d55b1db4b7b";
const otherOpenId = "8f0e0f5a-3b1c-4a2d-9a5f-6c7b8d9e0f1a";
const providerSessionId = "24e8c7a2-3ee5-4a24-9672-7d6b17a2bba7";
const publicKey = "sb_publishable_unit_test_public_key";
const browserOrigin = "https://admin.example.test";
const requestId = "7f5c944b-4681-4ec5-b6d2-2b30f5c7c260";

function actor(operatorId: string): AdminIdentity {
  return {
    id: "17",
    operatorId,
    name: "Admin",
    email: "admin@example.test",
    role: "owner",
    openId: actorOpenId,
    isPlatformAdmin: true,
    sessionFingerprint: "a".repeat(64),
    expiresAt: new Date(Date.now() + 60_000),
  };
}

function base64Url(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function stepUpToken(claims: Record<string, unknown> = {}): string {
  const now = Math.floor(Date.now() / 1_000);
  return [
    base64Url({ alg: "HS256", typ: "JWT" }),
    base64Url({
      iss: `${SUPABASE_ADMIN_PROJECT_URL}/auth/v1`,
      aud: "authenticated",
      sub: actorOpenId,
      session_id: providerSessionId,
      exp: now + 300,
      iat: now - 10,
      role: "authenticated",
      aal: "aal2",
      ...claims,
    }),
    "provider-validated-signature",
  ].join(".");
}

function providerEnvironment(): NodeJS.ProcessEnv {
  return {
    CIRCLES_ADMIN_SUPABASE_URL: SUPABASE_ADMIN_PROJECT_URL,
    CIRCLES_ADMIN_SUPABASE_PUBLISHABLE_KEY: publicKey,
  };
}

function providerUser(id: string, isAnonymous?: unknown): Response {
  return new Response(
    JSON.stringify({
      id,
      ...(isAnonymous === undefined ? {} : { is_anonymous: isAnonymous }),
    }),
    { status: 200, headers: { "content-type": "application/json" } }
  );
}

function providerFetch(user = providerUser(actorOpenId)): typeof fetch {
  return vi.fn(async () => user) as unknown as typeof fetch;
}

// The mocked pool answers the service's transaction with no live operator row,
// so a request that reaches executeAdminAction deterministically fails there.
// Reaching that specific 401 proves the request passed the gate, parsing, the
// rate limit and the step-up requirement.
function stubPool(): void {
  spies.pool.mockImplementation(() => ({
    connect: async () => ({
      query: async () => ({ rows: [] }),
      release: () => {},
    }),
    query: async () => ({ rows: [] }),
  }));
}

function actionHeaders(token?: string): Record<string, string> {
  return {
    "content-type": "application/json",
    origin: browserOrigin,
    "x-circles-admin": "1",
    "x-request-id": requestId,
    ...(token ? { [STEP_UP_HEADER]: token } : {}),
  };
}

const revokeAction = {
  type: "operator.revoke",
  id: "c9a6b0d4-1111-4222-8333-444455556666",
  note: "Offboarding",
};

async function withServer(run: (base: string) => Promise<void>): Promise<void> {
  const app = express();
  app.use(express.json());
  registerAdminRoutes(app);
  const server = await new Promise<ReturnType<typeof app.listen>>(resolve => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Test server did not bind");
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close(error => (error ? reject(error) : resolve()))
    );
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("CIRCLES_ADMIN_FRONTEND_ORIGIN", browserOrigin);
  stubPool();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("Supabase step-up token verification", () => {
  it("accepts a fresh aal2 bearer through the same provider validation as sign-in", async () => {
    const verified = await verifySupabaseStepUpToken(stepUpToken(), {
      env: providerEnvironment(),
      fetchImplementation: providerFetch(),
    });
    expect(verified.authUserId).toBe(actorOpenId);
    expect(verified.providerSessionId).toBe(providerSessionId);
    expect(verified.issuedAt.getTime()).toBeLessThanOrEqual(Date.now());
  });

  it.each([
    [
      "a bearer issued before the freshness window",
      { iat: Math.floor(Date.now() / 1_000) - 400 },
    ],
    ["a non-string bearer", undefined],
    ["an aal1 bearer", { aal: "aal1" }],
  ])("rejects %s", async (_label, claims) => {
    await expect(
      verifySupabaseStepUpToken(
        claims === undefined ? undefined : stepUpToken(claims),
        {
          env: providerEnvironment(),
          fetchImplementation: providerFetch(),
        }
      )
    ).rejects.toBeInstanceOf(SupabaseAdminAuthenticationError);
  });
});

describe("step-up requirement on sensitive admin actions", () => {
  it("requires a fresh re-verification bearer for operator.revoke and says so", async () => {
    vi.spyOn(supabaseAuth, "verifySupabaseStepUpToken").mockRejectedValue(
      new SupabaseAdminAuthenticationError()
    );
    spies.authenticate.mockResolvedValue(actor("op-a"));
    await withServer(async base => {
      const missing = await fetch(`${base}/api/admin/action`, {
        method: "POST",
        headers: actionHeaders(),
        body: JSON.stringify(revokeAction),
      });
      console.log("DBG", missing.status, await missing.clone().text());
      expect(missing.status).toBe(401);
      expect(missing.headers.get("cache-control")).toBe("no-store");
      await expect(missing.json()).resolves.toEqual({
        error: STEP_UP_REQUIRED_ERROR,
      });

      const stale = await fetch(`${base}/api/admin/action`, {
        method: "POST",
        headers: actionHeaders(
          stepUpToken({ iat: Math.floor(Date.now() / 1_000) - 400 })
        ),
        body: JSON.stringify(revokeAction),
      });
      expect(stale.status).toBe(401);
      await expect(stale.json()).resolves.toEqual({
        error: STEP_UP_REQUIRED_ERROR,
      });
      expect(spies.pool).not.toHaveBeenCalled();
    });
  });

  it("rejects a fresh bearer belonging to a different provider identity", async () => {
    vi.spyOn(supabaseAuth, "verifySupabaseStepUpToken").mockResolvedValue({
      authUserId: otherOpenId,
      providerSessionId,
      issuedAt: new Date(),
    });
    spies.authenticate.mockResolvedValue(actor("op-a"));
    await withServer(async base => {
      const response = await fetch(`${base}/api/admin/action`, {
        method: "POST",
        headers: actionHeaders(stepUpToken({ sub: otherOpenId })),
        body: JSON.stringify(revokeAction),
      });
      expect(response.status).toBe(401);
      await expect(response.json()).resolves.toEqual({
        error: STEP_UP_REQUIRED_ERROR,
      });
    });
  });

  it("admits a sensitive action that presents a valid fresh matching bearer", async () => {
    vi.spyOn(supabaseAuth, "verifySupabaseStepUpToken").mockResolvedValue({
      authUserId: actorOpenId,
      providerSessionId,
      issuedAt: new Date(),
    });
    spies.authenticate.mockResolvedValue(actor("op-a"));
    await withServer(async base => {
      const response = await fetch(`${base}/api/admin/action`, {
        method: "POST",
        headers: actionHeaders(stepUpToken()),
        body: JSON.stringify(revokeAction),
      });
      // The mocked service rejects with its own session error; reaching it
      // proves step-up and the admission gate both passed.
      expect(response.status).toBe(401);
      await expect(response.json()).resolves.toMatchObject({
        error: expect.stringContaining("no longer authorized"),
      });
      expect(spies.pool).toHaveBeenCalledOnce();
    });
  });

  it("does not require a bearer for retired actions checked before authentication", async () => {
    spies.authenticate.mockResolvedValue(actor("op-a"));
    await withServer(async base => {
      const response = await fetch(`${base}/api/admin/action`, {
        method: "POST",
        headers: actionHeaders(),
        body: JSON.stringify({ type: "stream.end", id: "5", note: "Stop" }),
      });
      expect(response.status).toBe(410);
      expect(spies.authenticate).not.toHaveBeenCalled();
    });
  });
});

describe("per-operator action rate limit", () => {
  it("returns the shaped 429 past the window budget and keeps other operators unaffected", async () => {
    vi.spyOn(supabaseAuth, "verifySupabaseStepUpToken").mockRejectedValue(
      new SupabaseAdminAuthenticationError()
    );
    spies.authenticate.mockImplementation(() =>
      Promise.resolve(actor("op-rl"))
    );
    await withServer(async base => {
      for (let index = 0; index < 30; index += 1) {
        const response = await fetch(`${base}/api/admin/action`, {
          method: "POST",
          headers: actionHeaders(),
          body: JSON.stringify(revokeAction),
        });
        expect(response.status).toBe(401);
      }
      const limited = await fetch(`${base}/api/admin/action`, {
        method: "POST",
        headers: actionHeaders(),
        body: JSON.stringify(revokeAction),
      });
      expect(limited.status).toBe(429);
      expect(limited.headers.get("cache-control")).toBe("no-store");
      expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
      await expect(limited.json()).resolves.toEqual({
        error: "Administrative action limit reached",
      });

      spies.authenticate.mockImplementation(() =>
        Promise.resolve(actor("op-rl-b"))
      );
      const otherOperator = await fetch(`${base}/api/admin/action`, {
        method: "POST",
        headers: actionHeaders(),
        body: JSON.stringify(revokeAction),
      });
      expect(otherOperator.status).toBe(401);
    });
  });

  it("resets the operator window after it expires", async () => {
    // Fake only the clock: real sockets keep the test server responsive.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.spyOn(supabaseAuth, "verifySupabaseStepUpToken").mockRejectedValue(
      new SupabaseAdminAuthenticationError()
    );
    spies.authenticate.mockResolvedValue(actor("op-reset"));
    await withServer(async base => {
      const send = () =>
        fetch(`${base}/api/admin/action`, {
          method: "POST",
          headers: actionHeaders(),
          body: JSON.stringify(revokeAction),
        });
      for (let index = 0; index < 30; index += 1)
        expect((await send()).status).toBe(401);
      expect((await send()).status).toBe(429);
      vi.advanceTimersByTime(61_000);
      expect((await send()).status).toBe(401);
    });
  });
});
