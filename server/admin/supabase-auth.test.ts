// Author: Grok
import { afterEach, describe, expect, it, vi } from "vitest";
import express from "express";
import { COOKIE_NAME } from "../../shared/const";
import { AdminAuthenticationError, sdk } from "../_core/sdk";
import { registerAdminRoutes } from "./routes";
import * as adminStore from "./store";
import {
  exchangeSupabaseAccessToken,
  getSupabaseBrowserConfiguration,
  isValidSupabasePublishableKey,
  SUPABASE_ADMIN_PROJECT_URL,
  SupabaseAdminAuthenticationError,
  verifySupabaseAccessToken,
  verifySupabaseStepUpToken,
} from "./supabase-auth";
import * as supabaseAuth from "./supabase-auth";

const authUserId = "52c7c3e4-1b50-4b15-9cc7-9d55b1db4b7b";
const providerSessionId = "24e8c7a2-3ee5-4a24-9672-7d6b17a2bba7";
const publicKey = "sb_publishable_unit_test_public_key";
const browserOrigin = "https://admin.example.test";

function base64Url(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function tokenFor(claims: Record<string, unknown> = {}): string {
  const now = Math.floor(Date.now() / 1_000);
  return [
    base64Url({ alg: "HS256", typ: "JWT" }),
    base64Url({
      iss: `${SUPABASE_ADMIN_PROJECT_URL}/auth/v1`,
      aud: "authenticated",
      sub: authUserId,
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

function acceptedUser(id = authUserId, isAnonymous?: boolean): Response {
  return new Response(
    JSON.stringify({
      id,
      ...(isAnonymous === undefined ? {} : { is_anonymous: isAnonymous }),
    }),
    { status: 200, headers: { "content-type": "application/json" } }
  );
}

function providerFetch(response = acceptedUser()): typeof fetch {
  return vi.fn(async () => response) as unknown as typeof fetch;
}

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

function configureEnabledExchange(): void {
  vi.stubEnv("CIRCLES_ADMIN_SUPABASE_URL", SUPABASE_ADMIN_PROJECT_URL);
  vi.stubEnv("CIRCLES_ADMIN_SUPABASE_PUBLISHABLE_KEY", publicKey);
  vi.stubEnv("CIRCLES_ADMIN_FRONTEND_ORIGIN", browserOrigin);
  vi.stubEnv(
    "CIRCLES_ADMIN_DATABASE_URL",
    "postgresql://circles_admin_runtime:unit-only-password@db.example.test:5432/circles"
  );
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Supabase admin provider validation", () => {
  it("exposes only the fixed project and a validated public key, without claiming readiness", () => {
    const env = providerEnvironment();
    expect(getSupabaseBrowserConfiguration(env, false, true)).toEqual({
      enabled: false,
      url: SUPABASE_ADMIN_PROJECT_URL,
      publishableKey: publicKey,
      requireMfa: true,
    });
    expect(getSupabaseBrowserConfiguration(env, true, false).enabled).toBe(
      false
    );
    expect(getSupabaseBrowserConfiguration(env, true, true).enabled).toBe(true);
    expect(
      getSupabaseBrowserConfiguration(
        { ...env, CIRCLES_ADMIN_SUPABASE_URL: "https://other.supabase.co" },
        true,
        true
      )
    ).toEqual({
      enabled: false,
      url: null,
      publishableKey: null,
      requireMfa: true,
    });
  });

  it("allows public modern and legacy anon credentials while rejecting secret/service credentials", () => {
    expect(isValidSupabasePublishableKey(publicKey)).toBe(true);
    expect(isValidSupabasePublishableKey(tokenFor({ role: "anon" }))).toBe(
      true
    );
    expect(isValidSupabasePublishableKey("sb_secret_private_fixture")).toBe(
      false
    );
    expect(
      isValidSupabasePublishableKey(tokenFor({ role: "service_role" }))
    ).toBe(false);
  });

  it("uses only the exact Auth user endpoint before accepting all required claims", async () => {
    const fetchImplementation = providerFetch();
    const token = tokenFor({ aud: ["other", "authenticated"] });
    const verified = await verifySupabaseAccessToken(token, {
      env: providerEnvironment(),
      fetchImplementation,
    });

    expect(verified).toMatchObject({ authUserId, providerSessionId });
    const [url, init] = vi.mocked(fetchImplementation).mock.calls[0]!;
    expect(url).toBe(`${SUPABASE_ADMIN_PROJECT_URL}/auth/v1/user`);
    expect(init).toMatchObject({
      method: "GET",
      redirect: "error",
      headers: { apikey: publicKey, authorization: `Bearer ${token}` },
    });
  });

  it.each([
    [
      "wrong issuer",
      { iss: "https://attacker.example/auth/v1" },
      acceptedUser(),
    ],
    ["wrong audience", { aud: "anon" }, acceptedUser()],
    ["wrong role", { role: "service_role" }, acceptedUser()],
    [
      "future issued-at",
      { iat: Math.floor(Date.now() / 1_000) + 3600 },
      acceptedUser(),
    ],
    ["negative issued-at", { iat: -1 }, acceptedUser()],
    ["missing UUID subject", { sub: "not-a-uuid" }, acceptedUser()],
    ["missing UUID session", { session_id: "not-a-uuid" }, acceptedUser()],
    [
      "expired token",
      { exp: Math.floor(Date.now() / 1_000) - 1 },
      acceptedUser(),
    ],
    ["aal1", { aal: "aal1" }, acceptedUser()],
    ["anonymous user", {}, acceptedUser(authUserId, true)],
  ])(
    "rejects %s after the provider accepts the bearer",
    async (_label, claims, user) => {
      const fetchImplementation = providerFetch(user);
      await expect(
        verifySupabaseAccessToken(tokenFor(claims), {
          env: providerEnvironment(),
          fetchImplementation,
        })
      ).rejects.toBeInstanceOf(SupabaseAdminAuthenticationError);
      expect(fetchImplementation).toHaveBeenCalledOnce();
    }
  );

  it("fails closed for provider errors, timeouts, oversized bearers, and unsafe configured credentials", async () => {
    const apiError = providerFetch(
      new Response(
        JSON.stringify({ message: "internal provider diagnostic" }),
        {
          status: 500,
        }
      )
    );
    await expect(
      verifySupabaseAccessToken(tokenFor(), {
        env: providerEnvironment(),
        fetchImplementation: apiError,
      })
    ).rejects.toThrow("Supabase administrator authentication was not accepted");

    const timeoutFetch = ((_: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        (init?.signal as AbortSignal | undefined)?.addEventListener(
          "abort",
          () => reject(new Error("private provider timeout detail"))
        );
      })) as typeof fetch;
    await expect(
      verifySupabaseAccessToken(tokenFor(), {
        env: providerEnvironment(),
        fetchImplementation: timeoutFetch,
        timeoutMs: 0,
      })
    ).rejects.toThrow("Supabase administrator authentication was not accepted");

    await expect(
      verifySupabaseAccessToken("x".repeat(16 * 1024 + 1), {
        env: providerEnvironment(),
        fetchImplementation: providerFetch(),
      })
    ).rejects.toBeInstanceOf(SupabaseAdminAuthenticationError);

    const secret = ["sb", "secret", "never", "expose", "this", "fixture"].join(
      "_"
    );
    let caught: unknown;
    try {
      await verifySupabaseAccessToken(tokenFor(), {
        env: {
          CIRCLES_ADMIN_SUPABASE_URL: SUPABASE_ADMIN_PROJECT_URL,
          CIRCLES_ADMIN_SUPABASE_PUBLISHABLE_KEY: secret,
        },
        fetchImplementation: providerFetch(),
      });
    } catch (error) {
      caught = error;
    }
    expect(String(caught)).not.toContain(secret);
  });

  it("does not auto-provision an unlinked provider identity", async () => {
    configureEnabledExchange();
    vi.stubGlobal("fetch", providerFetch());
    const create = vi
      .spyOn(sdk, "createSessionToken")
      .mockRejectedValue(
        new AdminAuthenticationError("Administrative access is not provisioned")
      );

    await expect(
      exchangeSupabaseAccessToken(tokenFor())
    ).rejects.toBeInstanceOf(SupabaseAdminAuthenticationError);
    expect(create).toHaveBeenCalledWith(null, {
      supabase: expect.objectContaining({ authUserId, providerSessionId }),
    });
    expect(create).toHaveBeenCalledOnce();
  });

  it("re-looks up and binds a mapped provider session in one mocked transaction", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.stubEnv("CIRCLES_ADMIN_APP_ID", "unit-admin-project");
    vi.stubEnv("CIRCLES_ADMIN_SESSION_SECRET", "unit-only-session-secret");
    const providerExpiry = new Date(Date.now() + 2 * 60 * 60_000);
    const query = vi.fn(async (sql: string, _values?: readonly unknown[]) => {
      if (sql.includes("lookup_supabase_operator")) {
        return {
          rows: [
            {
              id: "8fdd41e4-86ba-4c8b-92f6-e28cec66574d",
              name: "Operator",
              email: "operator@example.test",
              open_id: "existing-admin-operator",
              role: "admin",
              status: "active",
            },
          ],
        };
      }
      return { rows: [] };
    });
    const client = { query, release: vi.fn() };
    const pool = { connect: vi.fn().mockResolvedValue(client), query };
    vi.spyOn(adminStore, "requireAdminPool").mockReturnValue(
      pool as unknown as ReturnType<typeof adminStore.requireAdminPool>
    );

    const before = Date.now();
    await sdk.createSessionToken(null, {
      supabase: {
        authUserId,
        providerSessionId,
        tokenExpiresAt: providerExpiry,
      },
    });

    const sqlCalls = query.mock.calls.map(([sql]) => sql);
    const lookupIndex = sqlCalls.findIndex(sql =>
      sql.includes("lookup_supabase_operator")
    );
    const insertIndex = sqlCalls.findIndex(sql =>
      sql.includes("INSERT INTO circles_admin.sessions")
    );
    const bindIndex = sqlCalls.findIndex(sql =>
      sql.includes("bind_supabase_session")
    );
    expect(sqlCalls[0]).toBe("BEGIN");
    expect(lookupIndex).toBeGreaterThan(0);
    expect(insertIndex).toBeGreaterThan(lookupIndex);
    expect(bindIndex).toBeGreaterThan(insertIndex);
    expect(sqlCalls.at(-1)).toBe("COMMIT");

    const insertValues = query.mock.calls[
      insertIndex
    ]![1] as readonly unknown[];
    const issuedExpiry = insertValues[3] as Date;
    expect(issuedExpiry.getTime()).toBeLessThanOrEqual(before + 30 * 60_000);
    expect(issuedExpiry.getTime()).toBeLessThanOrEqual(
      providerExpiry.getTime()
    );
    const bindValues = query.mock.calls[bindIndex]![1];
    expect(bindValues).toEqual([
      expect.stringMatching(/^[a-f0-9]{64}$/),
      authUserId,
      providerSessionId,
      providerExpiry,
    ]);
    expect(client.release).toHaveBeenCalledOnce();
  });
});

describe("Supabase admin exchange HTTP surface", () => {
  it("returns safe disabled configuration and preserves no-store", async () => {
    await withServer(async base => {
      const response = await fetch(`${base}/api/admin/supabase/config`);
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      await expect(response.json()).resolves.toEqual({
        enabled: false,
        url: null,
        publishableKey: null,
        requireMfa: true,
      });
    });
  });

  it("requires the existing origin/header/JSON gate before an exchange", async () => {
    configureEnabledExchange();
    const exchange = vi.spyOn(supabaseAuth, "exchangeSupabaseAccessToken");
    await withServer(async base => {
      const rejectedRequests: Array<{ headers: Record<string, string> }> = [
        { headers: { "content-type": "application/json" } },
        {
          headers: {
            "content-type": "application/json",
            origin: browserOrigin,
          },
        },
        {
          headers: { origin: browserOrigin, "x-circles-admin": "1" },
        },
      ];
      for (const init of rejectedRequests) {
        const response = await fetch(`${base}/api/admin/supabase/session`, {
          method: "POST",
          ...init,
          body: JSON.stringify({ accessToken: "provider-bearer" }),
        });
        expect(response.status).toBe(403);
        expect(response.headers.get("cache-control")).toBe("no-store");
      }
    });
    expect(exchange).not.toHaveBeenCalled();
  });

  it("sets only the existing application cookie and returns actor expiry, never the provider bearer", async () => {
    configureEnabledExchange();
    const expiresAt = new Date(Date.now() + 10 * 60_000);
    vi.spyOn(supabaseAuth, "exchangeSupabaseAccessToken").mockResolvedValue({
      token: "application-cookie-only",
      actor: {
        id: "17",
        operatorId: "8fdd41e4-86ba-4c8b-92f6-e28cec66574d",
        email: "operator@example.test",
        isPlatformAdmin: true,
        name: "Operator",
        role: "admin",
        openId: "existing-admin-operator",
        sessionFingerprint: "f".repeat(64),
        expiresAt,
      },
    });

    await withServer(async base => {
      const response = await fetch(`${base}/api/admin/supabase/session`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: browserOrigin,
          "x-circles-admin": "1",
        },
        body: JSON.stringify({ accessToken: "provider-bearer-not-returned" }),
      });
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("set-cookie")).toContain(
        `${COOKIE_NAME}=application-cookie-only`
      );
      expect(response.headers.get("set-cookie")).toContain("HttpOnly");
      expect(response.headers.get("set-cookie")).toContain("Secure");
      expect(response.headers.get("set-cookie")).toContain("SameSite=None");
      const body = await response.json();
      expect(body).toEqual({
        actor: {
          id: "17",
          name: "Operator",
          role: "admin",
          openId: "existing-admin-operator",
        },
        expiresAt: expiresAt.toISOString(),
      });
      expect(JSON.stringify(body)).not.toContain(
        "provider-bearer-not-returned"
      );
    });
  });

  describe("step-up verification freshness", () => {
    it("accepts a fresh aal2 TOTP bearer and returns its MFA event time", async () => {
      const timestamp = Math.floor(Date.now() / 1_000) - 30;
      const verified = await verifySupabaseStepUpToken(
        tokenFor({ amr: [{ method: "totp", timestamp }] }),
        { env: providerEnvironment(), fetchImplementation: providerFetch() }
      );
      expect(verified.authUserId).toBe(authUserId);
      expect(verified.issuedAt.getTime()).toBe(timestamp * 1_000);
    });

    // Only documented TOTP AMR events prove MFA freshness. Token issuance and
    // undocumented auth_time semantics cannot substitute for that evidence.
    const freshIat = Math.floor(Date.now() / 1_000) - 5;
    const staleMfaTime = Math.floor(Date.now() / 1_000) - 600;

    it("rejects a freshly-refreshed token with only a recent auth_time", async () => {
      await expect(
        verifySupabaseStepUpToken(
          tokenFor({ iat: freshIat, auth_time: freshIat - 30 }),
          { env: providerEnvironment(), fetchImplementation: providerFetch() }
        )
      ).rejects.toBeInstanceOf(SupabaseAdminAuthenticationError);
    });

    it("accepts a token with a recent amr MFA timestamp and no auth_time", async () => {
      await expect(
        verifySupabaseStepUpToken(
          tokenFor({
            iat: freshIat,
            amr: [
              { method: "password", timestamp: staleMfaTime },
              { method: "totp", timestamp: freshIat - 30 },
            ],
          }),
          { env: providerEnvironment(), fetchImplementation: providerFetch() }
        )
      ).resolves.toMatchObject({ authUserId });
    });

    it("rejects stale MFA despite fresh password and auth_time", async () => {
      await expect(
        verifySupabaseStepUpToken(
          tokenFor({
            iat: freshIat,
            auth_time: freshIat,
            amr: [
              { method: "password", timestamp: freshIat },
              { method: "totp", timestamp: staleMfaTime },
            ],
          }),
          { env: providerEnvironment(), fetchImplementation: providerFetch() }
        )
      ).rejects.toBeInstanceOf(SupabaseAdminAuthenticationError);
    });

    it("rejects a freshly-refreshed token whose latest amr entry predates the window", async () => {
      await expect(
        verifySupabaseStepUpToken(
          tokenFor({
            iat: freshIat,
            amr: [{ method: "totp", timestamp: staleMfaTime }],
          }),
          { env: providerEnvironment(), fetchImplementation: providerFetch() }
        )
      ).rejects.toBeInstanceOf(SupabaseAdminAuthenticationError);
    });

    it("rejects iat-only freshness when MFA evidence is absent", async () => {
      await expect(
        verifySupabaseStepUpToken(tokenFor({ iat: freshIat }), {
          env: providerEnvironment(),
          fetchImplementation: providerFetch(),
        })
      ).rejects.toBeInstanceOf(SupabaseAdminAuthenticationError);
    });

    it.each([
      [
        "a bearer issued before the freshness window",
        { iat: Math.floor(Date.now() / 1_000) - 400 },
      ],
      ["a non-string bearer", undefined],
    ])(
      "rejects %s despite an otherwise valid session",
      async (_label, claims) => {
        await expect(
          verifySupabaseStepUpToken(
            claims === undefined ? undefined : tokenFor(claims),
            {
              env: providerEnvironment(),
              fetchImplementation: providerFetch(),
            }
          )
        ).rejects.toBeInstanceOf(SupabaseAdminAuthenticationError);
      }
    );
  });
});
