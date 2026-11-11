import { afterEach, describe, expect, it, vi } from "vitest";
import type { Request } from "express";
import {
  COOKIE_NAME,
  LEGACY_SESSION_COOKIE,
  LOCAL_SESSION_COOKIE,
} from "@shared/const";
import { AUTH_INTENTS_HEADER } from "@shared/auth-intent";
import { sdk } from "./sdk";
import * as store from "../admin/store";
import {
  authIntentReadiness,
  beginAuthIntent,
  claimAuthIntent,
} from "./auth-intent";
import {
  cookieValues,
  getSessionCookieOptions,
  sessionCookieName,
} from "./cookies";

const id = "52c7c3e4-1b50-4b15-9cc7-9d55b1db4b7b";
const req = (headers: Record<string, string>, protocol = "https") =>
  ({ headers, protocol }) as Request;
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
function configure() {
  vi.stubEnv("MANUS_PROJECT_ID", "unit-auth-app");
  vi.stubEnv(
    "MANUS_JWT_SECRET",
    "unit-only-never-provider-or-deployed-signing-secret"
  );
}
describe("app-bound durable auth intent and cookie security", () => {
  it("preserves all duplicate cookies instead of first-value shadowing", () => {
    expect(
      cookieValues(
        `${COOKIE_NAME}=bad; ${COOKIE_NAME}=good; other=value`,
        COOKIE_NAME
      )
    ).toEqual(["bad", "good"]);
    expect(cookieValues(`${COOKIE_NAME}=%ZZ`, COOKIE_NAME)).toEqual(["%ZZ"]);
  });
  it("rejects duplicate identical and different session cookies and canonical+legacy ambiguity", async () => {
    for (const cookie of [
      `${COOKIE_NAME}=bad; ${COOKIE_NAME}=good`,
      `${COOKIE_NAME}=good; ${COOKIE_NAME}=good`,
      `${COOKIE_NAME}=good; ${LEGACY_SESSION_COOKIE}=bad`,
    ]) {
      await expect(
        sdk.authenticateAdminRequest(req({ cookie }))
      ).rejects.toThrow("Ambiguous");
    }
  });
  it("keeps bearer authoritative even with ambiguous cookies and rejects malformed bearer without fallback", async () => {
    const auth = vi
      .spyOn(sdk, "authenticateAdminToken")
      .mockResolvedValue({ id: "synthetic" } as Awaited<
        ReturnType<typeof sdk.authenticateAdminToken>
      >);
    await sdk.authenticateAdminRequest(
      req({
        authorization: "Bearer authoritative",
        cookie: `${COOKIE_NAME}=bad; ${COOKIE_NAME}=good`,
      })
    );
    expect(auth).toHaveBeenCalledWith("authoritative");
    auth.mockClear();
    await expect(
      sdk.authenticateAdminRequest(
        req({
          authorization: "Bearer malformed with-space",
          cookie: `${COOKIE_NAME}=good`,
        })
      )
    ).rejects.toThrow("Invalid");
    expect(auth).not.toHaveBeenCalled();
  });
  it("revokes all valid presented same-app cookies and bearer atomically despite invalid duplicate shadowing", async () => {
    configure();
    const first = await sdk.signSession({
      openId: "unit",
      appId: "unit-auth-app",
      name: "Unit",
    });
    const second = await sdk.signSession({
      openId: "unit",
      appId: "unit-auth-app",
      name: "Unit",
    });
    const third = await sdk.signSession({
      openId: "unit",
      appId: "unit-auth-app",
      name: "Unit",
    });
    const foreign = await sdk.signSession({
      openId: "unit",
      appId: "foreign",
      name: "Unit",
    });
    const query = vi.fn().mockResolvedValue({ rows: [{ accepted: true }] });
    vi.spyOn(store, "requireAdminPool").mockReturnValue({
      query,
    } as unknown as ReturnType<typeof store.requireAdminPool>);
    await sdk.revokeRequestSessions(
      req({
        authorization: `Bearer ${first}`,
        cookie: `${COOKIE_NAME}=invalid; ${COOKIE_NAME}=${second}; ${LEGACY_SESSION_COOKIE}=${third}; ${COOKIE_NAME}=${foreign}`,
        [AUTH_INTENTS_HEADER]: id,
      })
    );
    expect(query).toHaveBeenCalledOnce();
    const [sql, values] = query.mock.calls[0];
    expect(sql).toContain("cancel_intents");
    expect(values[0]).toBe("unit-auth-app");
    expect(values[1]).toEqual([store.fingerprintSessionId(id)]);
    expect(values[2]).toHaveLength(3);
    expect(new Set(values[2]).size).toBe(3);
  });
  it("missing storage and false claim cannot fall back to stateless issuance", async () => {
    configure();
    const operator = {
      id,
      openId: "unit",
      name: "Unit",
      email: "unit@example.invalid",
      role: "admin" as const,
      status: "active" as const,
      lastActiveAt: null,
    };
    vi.spyOn(store, "findActiveOperator").mockResolvedValue(operator);
    for (const missing of [true, false]) {
      const query = vi.fn(async (sql: string) => {
        if (sql.includes("claim_intent")) {
          if (missing) throw new Error("synthetic missing schema");
          return { rows: [{ accepted: false }] };
        }
        return { rows: [] };
      });
      const release = vi.fn();
      vi.spyOn(store, "requireAdminPool").mockReturnValue({
        connect: async () => ({ query, release }),
      } as unknown as ReturnType<typeof store.requireAdminPool>);
      await expect(
        sdk.createSessionToken("unit", { authIntent: id })
      ).rejects.toThrow();
      expect(query.mock.calls.map(([sql]) => sql)).toContain("ROLLBACK");
      expect(
        query.mock.calls.some(([sql]) =>
          sql.includes("INSERT INTO circles_admin.sessions")
        )
      ).toBe(false);
      expect(release).toHaveBeenCalledOnce();
    }
  });
  it("rejects missing/malformed intention before it can claim a session", async () => {
    configure();
    const query = vi.fn();
    await expect(
      claimAuthIntent({ query }, undefined, "a".repeat(64))
    ).rejects.toThrow();
    expect(query).not.toHaveBeenCalled();
  });
  it("auth readiness is declared separately and remains unready on schema errors or false health", async () => {
    const query = vi
      .fn()
      .mockRejectedValue(new Error("synthetic missing schema"));
    expect(await authIntentReadiness({ query })).toEqual({
      schema: "circles_auth_intent",
      version: 1,
      ready: false,
    });
    query.mockResolvedValue({ rows: [{ ready: false }] });
    expect((await authIntentReadiness({ query })).ready).toBe(false);
    query.mockResolvedValue({ rows: [{ ready: true }] });
    expect((await authIntentReadiness({ query })).ready).toBe(true);
    expect(query.mock.calls[0][0]).toContain("LIMIT 1");
  });
  it("begin does not accept an unavailable ledger", async () => {
    configure();
    const query = vi.fn().mockResolvedValue({ rows: [{ accepted: false }] });
    await expect(beginAuthIntent({ query }, id)).rejects.toThrow();
  });
  it("uses __Host Secure Path=/ noDomain on HTTPS, and a separate exact configured HTTP local cookie", () => {
    vi.stubEnv("CIRCLES_ADMIN_FRONTEND_ORIGIN", "http://localhost:3000");
    const https = req(
      {
        host: "admin.example.invalid",
        origin: "https://admin.example.invalid",
      },
      "http"
    );
    expect(sessionCookieName(https)).toBe(COOKIE_NAME);
    expect(getSessionCookieOptions(https)).toEqual({
      httpOnly: true,
      path: "/",
      sameSite: "none",
      secure: true,
    });
    const local = req(
      { host: "localhost:3000", origin: "http://localhost:3000" },
      "http"
    );
    expect(sessionCookieName(local)).toBe(LOCAL_SESSION_COOKIE);
    expect(getSessionCookieOptions(local)).toEqual({
      httpOnly: true,
      path: "/",
      sameSite: "lax",
      secure: false,
    });
    const wrong = req(
      { host: "localhost:3001", origin: "http://localhost:3000" },
      "http"
    );
    expect(sessionCookieName(wrong)).toBe(COOKIE_NAME);
    expect(getSessionCookieOptions(https)).not.toHaveProperty("domain");
  });
});
