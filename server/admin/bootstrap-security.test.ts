// Author: Grok
import { afterEach, describe, expect, it, vi } from "vitest";
import express from "express";
import { SignJWT } from "jose";
import { ADMIN_SESSION_TTL_MS } from "./config";
import { COOKIE_NAME } from "../../shared/const";

const fixture = vi.hoisted(() => {
  const sessions = new Map<
    string,
    {
      appId: string;
      expiresAt: Date;
      provider: "email" | "supabase";
      revoked: boolean;
    }
  >();
  const durableInserts: Array<{
    fingerprint: string;
    operatorId: string;
    appId: string;
    expiresAt: Date;
  }> = [];
  const durableLookups: Array<{
    fingerprint: string;
    openId: string;
    appId: string;
  }> = [];
  const transactionQueries: string[] = [];
  const activeMarks: string[] = [];
  const operator = {
    id: "11111111-1111-4111-8111-111111111111",
    name: "Synthetic Active Operator",
    email: "operator@example.test",
    openId: "synthetic-active-operator",
    role: "admin" as const,
    status: "active" as const,
    lastActiveAt: null,
  };

  return {
    sessions,
    durableInserts,
    durableLookups,
    transactionQueries,
    activeMarks,
    operator,
    fingerprint: (sessionId: string) => `fixture-fingerprint:${sessionId}`,
    reset() {
      sessions.clear();
      durableInserts.splice(0);
      durableLookups.splice(0);
      transactionQueries.splice(0);
      activeMarks.splice(0);
    },
  };
});

vi.mock("./store", () => {
  const client = {
    query: async (sql: string) => {
      fixture.transactionQueries.push(sql);
      return { rows: [] };
    },
    release: () => undefined,
  };
  const pool = {
    connect: async () => client,
    query: async (sql: string) => {
      fixture.transactionQueries.push(sql);
      return { rows: [] };
    },
  };

  return {
    fingerprintSessionId: fixture.fingerprint,
    requireAdminPool: () => pool,
    findActiveOperator: async (_client: unknown, openId: string) =>
      openId === fixture.operator.openId ? fixture.operator : null,
    createDurableAdminSession: async (
      _client: unknown,
      input: {
        fingerprint: string;
        operatorId: string;
        appId: string;
        expiresAt: Date;
      }
    ) => {
      fixture.durableInserts.push(input);
      fixture.sessions.set(input.fingerprint, {
        appId: input.appId,
        expiresAt: input.expiresAt,
        provider: "email",
        revoked: false,
      });
    },
    findDurableAdminSession: async (
      _pool: unknown,
      input: {
        fingerprint: string;
        openId: string;
        appId: string;
        now: Date;
      }
    ) => {
      fixture.durableLookups.push(input);
      const session = fixture.sessions.get(input.fingerprint);
      if (
        !session ||
        session.revoked ||
        session.appId !== input.appId ||
        input.openId !== fixture.operator.openId ||
        session.expiresAt <= input.now
      ) {
        return null;
      }
      return {
        ...fixture.operator,
        expiresAt: session.expiresAt,
        sourceUserId: "42",
        sourceIsPlatformAdmin: true,
      };
    },
    markOperatorActive: async (_pool: unknown, operatorId: string) => {
      fixture.activeMarks.push(operatorId);
    },
    revokeDurableAdminSessions: async () => undefined,
  };
});

import { AdminAuthenticationError, sdk } from "../_core/sdk";
import { registerOAuthRoutes } from "../_core/oauth";

const appId = "circles-admin-bootstrap-unit-test";
const syntheticSigningSecret = "unit-test-signing-secret-not-a-credential";
const origin = "https://admin.example.test";

function sessionId(character: string): string {
  return character.repeat(32);
}

async function applicationToken(
  id: string,
  expiresInMs = 10 * 60_000,
  claims: Record<string, unknown> = {}
): Promise<string> {
  return new SignJWT({
    openId: fixture.operator.openId,
    appId,
    name: fixture.operator.name,
    ...claims,
  })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuedAt()
    .setJti(id)
    .setExpirationTime(Math.floor((Date.now() + expiresInMs) / 1_000))
    .sign(new TextEncoder().encode(syntheticSigningSecret));
}

function addDurableSession(
  id: string,
  options: {
    expiresInMs?: number;
    provider?: "email" | "supabase";
    revoked?: boolean;
  } = {}
): Date {
  const expiresAt = new Date(Date.now() + (options.expiresInMs ?? 10 * 60_000));
  fixture.sessions.set(fixture.fingerprint(id), {
    appId,
    expiresAt,
    provider: options.provider ?? "email",
    revoked: options.revoked ?? false,
  });
  return expiresAt;
}

async function withServer(run: (base: string) => Promise<void>): Promise<void> {
  const app = express();
  app.use(express.json());
  registerOAuthRoutes(app);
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

function acceptedRestoreHeaders(token: string): HeadersInit {
  return {
    Origin: origin,
    Authorization: `Bearer ${token}`,
    "x-circles-admin": "1",
  };
}

function cookieMaxAgeMs(setCookie: string): number {
  const seconds = Number(/(?:^|;)\s*Max-Age=(\d+)/i.exec(setCookie)?.[1]);
  if (!Number.isFinite(seconds)) throw new Error("Cookie max-age was missing");
  return seconds * 1_000;
}

function expectNoIssuance(): void {
  expect(fixture.durableInserts).toHaveLength(0);
  expect(
    fixture.transactionQueries.some(query =>
      /insert\s+into\s+circles_admin\.sessions|bind_supabase_session/i.test(
        query
      )
    )
  ).toBe(false);
}

afterEach(() => {
  fixture.reset();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("durable-only administrative session restore", () => {
  it("requires the exact allowed origin and existing client header before a restore lookup", async () => {
    vi.stubEnv("CIRCLES_ADMIN_APP_ID", appId);
    vi.stubEnv("CIRCLES_ADMIN_SESSION_SECRET", syntheticSigningSecret);
    vi.stubEnv("CIRCLES_ADMIN_FRONTEND_ORIGIN", origin);
    const token = await applicationToken(sessionId("a"));
    addDurableSession(sessionId("a"));

    await withServer(async base => {
      const rejectedHeaders: Array<Record<string, string>> = [
        { Origin: origin, Authorization: `Bearer ${token}` },
        {
          Origin: "https://attacker.example.test",
          Authorization: `Bearer ${token}`,
          "x-circles-admin": "1",
        },
      ];
      for (const headers of rejectedHeaders) {
        const response = await fetch(`${base}/api/auth/session`, {
          method: "POST",
          headers,
        });
        expect(response.status).toBe(403);
        expect(await response.json()).toEqual({
          error: "Administrative request was not accepted",
        });
        expect(response.headers.get("set-cookie")).toBeNull();
      }
    });

    expect(fixture.durableLookups).toHaveLength(0);
    expectNoIssuance();
  });

  it("keeps a separate valid cookie untouched when the historical revoked provider-bound bearer is rejected", async () => {
    vi.stubEnv("CIRCLES_ADMIN_APP_ID", appId);
    vi.stubEnv("CIRCLES_ADMIN_SESSION_SECRET", syntheticSigningSecret);
    vi.stubEnv("CIRCLES_ADMIN_FRONTEND_ORIGIN", origin);
    const revokedSessionId = sessionId("b");
    const revokedBearer = await applicationToken(revokedSessionId);
    addDurableSession(revokedSessionId, {
      provider: "supabase",
      revoked: true,
    });

    const otherSessionId = sessionId("c");
    const otherValidCookie = await applicationToken(otherSessionId);
    addDurableSession(otherSessionId);

    await expect(
      sdk.authenticateAdminToken(revokedBearer)
    ).rejects.toBeInstanceOf(AdminAuthenticationError);

    await withServer(async base => {
      const response = await fetch(`${base}/api/auth/session`, {
        method: "POST",
        headers: {
          ...acceptedRestoreHeaders(revokedBearer),
          Cookie: `${COOKIE_NAME}=${otherValidCookie}`,
        },
      });
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({
        error: "Administrative session was not accepted",
      });
      expect(response.headers.get("set-cookie")).toBeNull();
    });

    expect(fixture.durableLookups).toContainEqual(
      expect.objectContaining({
        fingerprint: fixture.fingerprint(revokedSessionId),
        openId: fixture.operator.openId,
        appId,
      })
    );
    expect(
      fixture.sessions.get(fixture.fingerprint(otherSessionId))
    ).toMatchObject({
      revoked: false,
    });
    expectNoIssuance();
  });

  it("fails closed for a syntactically valid Preview-style assertion without a durable application session", async () => {
    vi.stubEnv("CIRCLES_ADMIN_APP_ID", appId);
    vi.stubEnv("CIRCLES_ADMIN_SESSION_SECRET", syntheticSigningSecret);
    vi.stubEnv("CIRCLES_ADMIN_FRONTEND_ORIGIN", origin);
    const previewLikeToken = await applicationToken(
      sessionId("d"),
      10 * 60_000,
      {
        iss: "https://preview.example.test",
        aud: "preview",
        purpose: "preview-bootstrap",
      }
    );

    await withServer(async base => {
      const response = await fetch(`${base}/api/auth/session`, {
        method: "POST",
        headers: acceptedRestoreHeaders(previewLikeToken),
      });
      expect(response.status).toBe(401);
      expect(response.headers.get("set-cookie")).toBeNull();
    });

    expect(fixture.durableLookups).toContainEqual(
      expect.objectContaining({
        fingerprint: fixture.fingerprint(sessionId("d")),
      })
    );
    expectNoIssuance();
  });

  it("rejects expired durable sessions without issuing or clearing a cookie", async () => {
    vi.stubEnv("CIRCLES_ADMIN_APP_ID", appId);
    vi.stubEnv("CIRCLES_ADMIN_SESSION_SECRET", syntheticSigningSecret);
    vi.stubEnv("CIRCLES_ADMIN_FRONTEND_ORIGIN", origin);
    const expiredSessionId = sessionId("e");
    const stillSignedBearer = await applicationToken(expiredSessionId);
    addDurableSession(expiredSessionId, { expiresInMs: -1 });

    await withServer(async base => {
      const response = await fetch(`${base}/api/auth/session`, {
        method: "POST",
        headers: {
          ...acceptedRestoreHeaders(stillSignedBearer),
          Cookie: `${COOKIE_NAME}=other-valid-cookie`,
        },
      });
      expect(response.status).toBe(401);
      expect(response.headers.get("set-cookie")).toBeNull();
    });

    expectNoIssuance();
  });

  it("returns the original active operator token and fingerprint without issuing a replacement", async () => {
    vi.stubEnv("CIRCLES_ADMIN_APP_ID", appId);
    vi.stubEnv("CIRCLES_ADMIN_SESSION_SECRET", syntheticSigningSecret);
    vi.stubEnv("CIRCLES_ADMIN_FRONTEND_ORIGIN", origin);
    const activeSessionId = sessionId("f");
    const token = await applicationToken(activeSessionId, 13 * 60 * 60_000);
    const expiresAt = addDurableSession(activeSessionId, {
      expiresInMs: 13 * 60 * 60_000,
      provider: "email",
    });

    const restored = await sdk.bootstrapAdminSession(token);
    expect(restored.token).toBe(token);
    expect(restored.actor.sessionFingerprint).toBe(
      fixture.fingerprint(activeSessionId)
    );
    expect(restored.actor.expiresAt.getTime()).toBe(expiresAt.getTime());

    await withServer(async base => {
      const response = await fetch(`${base}/api/auth/session`, {
        method: "POST",
        headers: acceptedRestoreHeaders(token),
      });
      expect(response.status).toBe(200);
      const setCookie = response.headers.get("set-cookie");
      expect(setCookie).toContain(`${COOKIE_NAME}=${token}`);
      expect(cookieMaxAgeMs(setCookie!)).toBe(ADMIN_SESSION_TTL_MS);
      expect(await response.json()).toMatchObject({
        success: true,
        user: { openId: fixture.operator.openId },
      });
    });

    expectNoIssuance();
  });

  it("returns the original active provider-bound token with its durable expiry unchanged", async () => {
    vi.stubEnv("CIRCLES_ADMIN_APP_ID", appId);
    vi.stubEnv("CIRCLES_ADMIN_SESSION_SECRET", syntheticSigningSecret);
    vi.stubEnv("CIRCLES_ADMIN_FRONTEND_ORIGIN", origin);
    const activeSessionId = sessionId("g");
    const token = await applicationToken(activeSessionId);
    const expiresAt = addDurableSession(activeSessionId, {
      expiresInMs: 5 * 60_000,
      provider: "supabase",
    });

    const restored = await sdk.bootstrapAdminSession(token);
    expect(restored.token).toBe(token);
    expect(restored.actor.sessionFingerprint).toBe(
      fixture.fingerprint(activeSessionId)
    );
    expect(restored.actor.expiresAt.getTime()).toBe(expiresAt.getTime());

    await withServer(async base => {
      const response = await fetch(`${base}/api/auth/session`, {
        method: "POST",
        headers: acceptedRestoreHeaders(token),
      });
      expect(response.status).toBe(200);
      const setCookie = response.headers.get("set-cookie");
      expect(setCookie).toContain(`${COOKIE_NAME}=${token}`);
      expect(cookieMaxAgeMs(setCookie!)).toBeGreaterThan(0);
      expect(cookieMaxAgeMs(setCookie!)).toBeLessThanOrEqual(5 * 60_000);
    });

    expect(
      fixture.transactionQueries.some(query =>
        query.includes("bind_supabase_session")
      )
    ).toBe(false);
    expectNoIssuance();
  });
});
