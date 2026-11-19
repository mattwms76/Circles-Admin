import { afterEach, describe, expect, it, vi } from "vitest";
import express from "express";
import { registerOAuthRoutes } from "../_core/oauth";
import { registerAdminRoutes } from "./routes";
import { sdk } from "../_core/sdk";
import { operatorToLegacyUser } from "../db";
import {
  encodeOAuthState,
  OAUTH_STATE_COOKIE,
  COOKIE_NAME,
} from "../../shared/const";

const origin = "https://admin.example.com";
const nonce = "4d6298df-4c4a-4664-b164-ff2c79683bc8";
async function withServer(run: (base: string) => Promise<void>) {
  const app = express();
  app.use(express.json());
  registerOAuthRoutes(app);
  registerAdminRoutes(app);
  const server = await new Promise<ReturnType<typeof app.listen>>(resolve => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("No test listener");
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close(error => (error ? reject(error) : resolve()))
    );
  }
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
describe("OAuth and legacy boundary security", () => {
  it.each([
    ["malformed base64", "not-base64"],
    ["legacy state with no nonce", btoa(`${origin}/api/oauth/callback`)],
    [
      "wrong nonce",
      encodeOAuthState({
        redirectUri: `${origin}/api/oauth/callback`,
        nonce: "wrong",
      }),
    ],
    [
      "unapproved origin",
      encodeOAuthState({
        redirectUri: "https://attacker.example/api/oauth/callback",
        nonce,
      }),
    ],
    [
      "wrong callback path",
      encodeOAuthState({ redirectUri: `${origin}/other`, nonce }),
    ],
    [
      "callback query",
      encodeOAuthState({
        redirectUri: `${origin}/api/oauth/callback?redirect=elsewhere`,
        nonce,
      }),
    ],
  ])("rejects %s before token exchange", async (_label, state) => {
    vi.stubEnv("CIRCLES_ADMIN_FRONTEND_ORIGIN", origin);
    const exchange = vi.spyOn(sdk, "exchangeCodeForToken");
    await withServer(async base => {
      const response = await fetch(
        `${base}/api/oauth/callback?code=fixture&state=${encodeURIComponent(state)}`,
        {
          headers: { Cookie: `${OAUTH_STATE_COOKIE}=${nonce}` },
          redirect: "manual",
        }
      );
      expect(response.status).toBe(403);
      expect(exchange).not.toHaveBeenCalled();
    });
  });
  it("rejects a callback without the initiating cookie", async () => {
    vi.stubEnv("CIRCLES_ADMIN_FRONTEND_ORIGIN", origin);
    const exchange = vi.spyOn(sdk, "exchangeCodeForToken");
    await withServer(async base => {
      const response = await fetch(
        `${base}/api/oauth/callback?code=fixture&state=${encodeURIComponent(encodeOAuthState({ redirectUri: `${origin}/api/oauth/callback`, nonce }))}`
      );
      expect(response.status).toBe(400);
      expect(exchange).not.toHaveBeenCalled();
    });
  });
  it("accepts only a matching nonce and approved callback candidate", async () => {
    vi.stubEnv("CIRCLES_ADMIN_FRONTEND_ORIGIN", origin);
    const exchange = vi
      .spyOn(sdk, "exchangeCodeForToken")
      .mockResolvedValue({ accessToken: "fixture-access" } as Awaited<
        ReturnType<typeof sdk.exchangeCodeForToken>
      >);
    vi.spyOn(sdk, "getUserInfo").mockResolvedValue({
      openId: "fixture-operator",
      name: "Fixture",
    } as Awaited<ReturnType<typeof sdk.getUserInfo>>);
    vi.spyOn(sdk, "createSessionToken").mockResolvedValue("fixture-app-token");
    await withServer(async base => {
      const state = encodeOAuthState({
        redirectUri: `${origin}/api/oauth/callback`,
        nonce,
      });
      const response = await fetch(
        `${base}/api/oauth/callback?code=fixture&state=${encodeURIComponent(state)}`,
        {
          headers: { Cookie: `${OAUTH_STATE_COOKIE}=${nonce}` },
          redirect: "manual",
        }
      );
      expect(response.status).toBe(302);
      expect(response.headers.get("location")).toBe("/");
      expect(response.headers.get("set-cookie")).toContain(COOKIE_NAME);
      expect(exchange).toHaveBeenCalledOnce();
    });
  });
  it.each(["/api/admin/logout", "/api/auth/logout"])(
    "rejects cross-origin multipart %s without clearing or revoking a session",
    async path => {
      vi.stubEnv("CIRCLES_ADMIN_FRONTEND_ORIGIN", origin);
      const revoke = vi.spyOn(sdk, "revokeRequestSessions");
      await withServer(async base => {
        const form = new FormData();
        form.set("anything", "fixture");
        const response = await fetch(base + path, {
          method: "POST",
          headers: {
            Origin: "https://attacker.example",
            Cookie: `${COOKIE_NAME}=fixture-cookie`,
          },
          body: form,
        });
        expect(response.status).toBe(403);
        expect(response.headers.get("set-cookie")).toBeNull();
        expect(revoke).not.toHaveBeenCalled();
      });
    }
  );
  it.each(["moderator", "analyst"] as const)(
    "does not flatten %s into a privileged legacy role",
    role => {
      expect(
        operatorToLegacyUser({
          openId: "fixture",
          name: "Fixture",
          email: "fixture@example.com",
          role,
        }).role
      ).toBe("user");
    }
  );
});

describe("legacy Manus OAuth is disabled in production-like processes", () => {
  const state = () =>
    encodeOAuthState({ redirectUri: `${origin}/api/oauth/callback`, nonce });
  const call = (base: string) =>
    fetch(
      `${base}/api/oauth/callback?code=fixture&state=${encodeURIComponent(state())}`,
      {
        headers: { Cookie: `${OAUTH_STATE_COOKIE}=${nonce}` },
        redirect: "manual",
      }
    );

  it.each(["production", "", "prod"])(
    "refuses the callback before token exchange when NODE_ENV is %j",
    async NODE_ENV => {
      vi.stubEnv("CIRCLES_ADMIN_FRONTEND_ORIGIN", origin);
      vi.stubEnv("NODE_ENV", NODE_ENV);
      const exchange = vi.spyOn(sdk, "exchangeCodeForToken");
      await withServer(async base => {
        const response = await call(base);
        expect(response.status).toBe(403);
        expect(exchange).not.toHaveBeenCalled();
      });
    }
  );

  it("allows the callback in production only with the explicit break-glass flag", async () => {
    vi.stubEnv("CIRCLES_ADMIN_FRONTEND_ORIGIN", origin);
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("CIRCLES_ADMIN_ALLOW_MANUS_OAUTH", "true");
    const exchange = vi
      .spyOn(sdk, "exchangeCodeForToken")
      .mockRejectedValue(new Error("stop after gate"));
    await withServer(async base => {
      await call(base);
      expect(exchange).toHaveBeenCalledTimes(1);
    });
  });
});
