import { createServer } from "node:http";
import express, { type Request } from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COOKIE_NAME } from "../../shared/const";
import { AUTH_INTENT_HEADER } from "../../shared/auth-intent";

const spies = vi.hoisted(() => ({
  authenticate: vi.fn(),
  exchange: vi.fn(),
  pool: vi.fn(),
  revoke: vi.fn(),
  snapshot: vi.fn(),
}));

vi.mock("../_core/sdk", () => ({
  AdminAuthenticationError: class AdminAuthenticationError extends Error {},
  sdk: {
    authenticateAdminRequest: spies.authenticate,
    revokeRequestSessions: spies.revoke,
  },
}));

vi.mock("../db", async importOriginal => ({
  ...(await importOriginal<typeof import("../db")>()),
  getAdminPool: spies.pool,
}));

vi.mock("./service", async importOriginal => ({
  ...(await importOriginal<typeof import("./service")>()),
  loadAdminSnapshot: spies.snapshot,
}));

vi.mock("./supabase-auth", async importOriginal => ({
  ...(await importOriginal<typeof import("./supabase-auth")>()),
  exchangeSupabaseAccessToken: spies.exchange,
}));

import { registerAdminRoutes } from "./routes";
import { registerOAuthRoutes } from "../_core/oauth";

const adminOrigin = "https://admin.example.test";
const trustedFingerprint = "trusted-sdk-session-fingerprint";
const requestFingerprint = "request-supplied-replacement-fingerprint";

const trustedActor = {
  id: "trusted-source-user",
  operatorId: "4d6298df-4c4a-4664-b164-ff2c79683bc8",
  email: "trusted@example.test",
  isPlatformAdmin: true,
  name: "Trusted administrator",
  role: "admin" as const,
  openId: "trusted-open-id",
  sessionFingerprint: trustedFingerprint,
  expiresAt: new Date("2099-01-01T00:00:00.000Z"),
};

type Deferred<T> = {
  promise: Promise<T>;
  reject: (reason?: unknown) => void;
  resolve: (value: T) => void;
};

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((nextResolve, nextReject) => {
    resolve = nextResolve;
    reject = nextReject;
  });
  return { promise, reject, resolve };
}

/**
 * Node fetch does not maintain browser cookies. This intentionally small model
 * applies each HTTP Set-Cookie response in arrival order, including deletion.
 */
class ResponseCookieJar {
  private readonly values = new Map<string, string>();

  apply(response: Response): void {
    const headers = response.headers as Headers & {
      getSetCookie?: () => string[];
    };
    const setCookies = headers.getSetCookie?.() ?? [headers.get("set-cookie")];
    for (const setCookie of setCookies) {
      if (!setCookie) continue;
      const [pair, ...attributes] = setCookie.split(";");
      const separator = pair.indexOf("=");
      if (separator < 1) continue;
      const name = pair.slice(0, separator).trim();
      const value = pair.slice(separator + 1);
      const maxAge = attributes
        .map(attribute => attribute.trim())
        .find(attribute => /^max-age=/i.test(attribute));
      if (maxAge && Number(maxAge.slice("max-age=".length)) <= 0) {
        this.values.delete(name);
      } else {
        this.values.set(name, value);
      }
    }
  }

  header(): string {
    return [...this.values]
      .map(([name, value]) => `${name}=${value}`)
      .join("; ");
  }

  value(name: string): string | undefined {
    return this.values.get(name);
  }
}

async function withServer(run: (base: string) => Promise<void>): Promise<void> {
  const app = express();
  app.use(express.json());
  registerAdminRoutes(app);
  registerOAuthRoutes(app);
  const server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Test listener is unavailable");
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close(error => (error ? reject(error) : resolve()))
    );
  }
}

function protectedHeaders(): Record<string, string> {
  return {
    "content-type": "application/json",
    origin: adminOrigin,
    "x-circles-admin": "1",
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("CIRCLES_ADMIN_FRONTEND_ORIGIN", adminOrigin);
  spies.authenticate.mockResolvedValue(trustedActor);
  spies.exchange.mockResolvedValue({
    token: "newer-admin-session-cookie",
    actor: trustedActor,
  });
  spies.pool.mockReturnValue({});
  spies.revoke.mockResolvedValue(undefined);
  spies.snapshot.mockResolvedValue({ snapshot: "fixture" });
});

afterEach(() => vi.unstubAllEnvs());

describe("admin route trusted-context and logout response integration", () => {
  it("forwards only the SDK-authenticated fingerprint to snapshot loading", async () => {
    await withServer(async base => {
      const response = await fetch(
        `${base}/api/admin/snapshot?sessionFingerprint=${requestFingerprint}`,
        {
          headers: {
            cookie: `${COOKIE_NAME}=presented-admin-session`,
            "x-session-fingerprint": requestFingerprint,
          },
        }
      );

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ snapshot: "fixture" });
      expect(spies.authenticate).toHaveBeenCalledOnce();
      expect(spies.snapshot).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          id: trustedActor.id,
          operatorId: trustedActor.operatorId,
          openId: trustedActor.openId,
          sessionFingerprint: trustedFingerprint,
        })
      );
      const [, snapshotActor] = spies.snapshot.mock.calls[0]!;
      expect(snapshotActor.sessionFingerprint).not.toBe(requestFingerprint);
    });
  });

  it.each([
    ["/api/admin/logout", "success"],
    ["/api/admin/logout", "failure"],
    ["/api/auth/logout", "success"],
    ["/api/auth/logout", "failure"],
  ] as const)(
    "does not let a delayed old %s %s response clear a newer cookie",
    async (logoutPath, outcome) => {
      const revokeReleased = deferred<void>();
      const revokeStarted = deferred<void>();
      const revokedRequestCookies: string[] = [];
      spies.revoke.mockImplementation(async (req: Request) => {
        revokedRequestCookies.push(req.headers.cookie ?? "");
        revokeStarted.resolve(undefined);
        return revokeReleased.promise;
      });

      await withServer(async base => {
        const cookieJar = new ResponseCookieJar();
        cookieJar.apply(
          new Response(null, {
            headers: { "set-cookie": `${COOKIE_NAME}=old-admin-session` },
          })
        );

        const oldLogout = fetch(`${base}${logoutPath}`, {
          method: "POST",
          headers: { ...protectedHeaders(), cookie: cookieJar.header() },
        });
        await revokeStarted.promise;

        const newerLogin = await fetch(`${base}/api/admin/supabase/session`, {
          method: "POST",
          headers: {
            ...protectedHeaders(),
            [AUTH_INTENT_HEADER]: "32e8ec79-a935-4f97-a257-94d01305f827",
          },
          body: JSON.stringify({ accessToken: "new-provider-access-token" }),
        });
        expect(newerLogin.status).toBe(200);
        expect(newerLogin.headers.get("set-cookie")).toContain(
          `${COOKIE_NAME}=newer-admin-session-cookie`
        );
        cookieJar.apply(newerLogin);
        expect(cookieJar.value(COOKIE_NAME)).toBe("newer-admin-session-cookie");

        if (outcome === "success") revokeReleased.resolve(undefined);
        else revokeReleased.reject(new Error("fixture revocation failure"));

        const completedOldLogout = await oldLogout;
        expect(completedOldLogout.status).toBe(
          outcome === "success" ? 200 : 503
        );
        expect(completedOldLogout.headers.get("set-cookie")).toBeNull();
        if (outcome === "success") {
          await expect(completedOldLogout.json()).resolves.toEqual({
            success: true,
          });
        } else {
          await expect(completedOldLogout.json()).resolves.toEqual({
            error:
              logoutPath === "/api/admin/logout"
                ? "Administrative service is temporarily unavailable"
                : "Logout is temporarily unavailable",
          });
        }

        // The SDK receives the immutable old HTTP request, so its revocation
        // target cannot become the later sibling cookie jar value.
        expect(revokedRequestCookies).toEqual([
          `${COOKIE_NAME}=old-admin-session`,
        ]);
        expect(revokedRequestCookies.join(" ")).not.toContain(
          "newer-admin-session-cookie"
        );
        cookieJar.apply(completedOldLogout);
        expect(cookieJar.value(COOKIE_NAME)).toBe("newer-admin-session-cookie");
      });
    }
  );
});
