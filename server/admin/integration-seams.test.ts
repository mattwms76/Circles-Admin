import express from "express";
import { createServer } from "node:http";
import { connect } from "node:net";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAuthAdmissionGate } from "../_core/rate-limit";
import { registerRequestBodyMiddleware } from "../_core/request-body";
import {
  prevalidateSupabaseSessionRequest,
  registerAdminRoutes,
} from "./routes";
import {
  prevalidateOAuthCallback,
  prevalidateAuthIntentRequest,
  registerOAuthRoutes,
} from "../_core/oauth";
import {
  withAuthIntentReadiness,
  registerDeploymentReadinessRoute,
} from "./deployment-readiness";
import { sdk } from "../_core/sdk";
import * as store from "./store";
import { AUTH_INTENTS_HEADER } from "../../shared/auth-intent";
import {
  COOKIE_NAME,
  OAUTH_STATE_COOKIE,
  encodeOAuthState,
} from "../../shared/const";
const origin = "https://admin.example.com";
const id = "4d6298df-4c4a-4664-b164-ff2c79683bc8";
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});
async function fixture(
  run: (
    port: number,
    gate: ReturnType<typeof createAuthAdmissionGate>
  ) => Promise<void>
) {
  const app = express();
  const gate = createAuthAdmissionGate({ maxRequestsPerPeer: 1 });
  app.use("/api/admin/supabase/session", prevalidateSupabaseSessionRequest);
  app.use("/api/oauth/callback", prevalidateOAuthCallback);
  app.post(
    ["/api/auth/intent", "/api/auth/intent/cancel"],
    prevalidateAuthIntentRequest
  );
  app.use("/api/admin/supabase/session", gate.middleware);
  app.use("/api/oauth/callback", gate.middleware);
  app.post(["/api/auth/intent", "/api/auth/intent/cancel"], gate.middleware);
  registerRequestBodyMiddleware(app);
  registerOAuthRoutes(app);
  registerAdminRoutes(app);
  const server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Fixture unavailable");
  try {
    await run(address.port, gate);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close(error => (error ? reject(error) : resolve()))
    );
  }
}
function partial(port: number, path: string, headers: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = connect(port, "127.0.0.1");
    let text = "";
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error("Partial rejection did not close"));
    }, 1500);
    socket.on("connect", () =>
      socket.write(
        `POST ${path} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nContent-Length: 1000\r\n${headers}\r\n{`
      )
    );
    socket.on("data", chunk => {
      text += chunk.toString();
    });
    socket.on("error", reject);
    socket.on("close", () => {
      clearTimeout(timer);
      resolve(text);
    });
  });
}
describe("exact source integration seams", () => {
  it("startup uses the reviewed prevalidators before shared admission and body parsing", () => {
    const index = readFileSync(
      new URL("../_core/index.ts", import.meta.url),
      "utf8"
    );
    for (const validator of [
      "prevalidateSupabaseSessionRequest);",
      "prevalidateOAuthCallback);",
      "prevalidateAuthIntentRequest\n",
      "prevalidateAuthIntentRequest);",
    ]) {
      if (!index.includes(validator)) continue;
      expect(index.indexOf(validator)).toBeLessThan(
        index.indexOf(
          'app.use("/api/admin/supabase/session", authAdmission.middleware)'
        )
      );
    }
    expect(index).toContain("prevalidateAuthIntentRequest");
    expect(
      index.indexOf('app.use("/api/oauth/callback", authAdmission.middleware)')
    ).toBeLessThan(index.indexOf("registerRequestBodyMiddleware(app)"));
    expect(index).toContain("withAuthIntentReadiness(");
  });
  it("invalid origin/header/type partial POSTs spend neither lease nor peer allowance", async () => {
    vi.stubEnv("CIRCLES_ADMIN_FRONTEND_ORIGIN", origin);
    const exchange = vi.spyOn(sdk, "exchangeCodeForToken");
    await fixture(async (port, gate) => {
      for (const path of [
        "/api/admin/supabase/session",
        "/api/auth/intent",
        "/api/auth/intent/cancel",
      ]) {
        for (const headers of [
          "Content-Type: application/json\r\nX-Circles-Admin: 1\r\nOrigin: https://hostile.example\r\n",
          `Content-Type: application/json\r\nOrigin: ${origin}\r\n`,
          `Content-Type: text/plain\r\nX-Circles-Admin: 1\r\nOrigin: ${origin}\r\n`,
        ]) {
          const response = await partial(port, path, headers);
          expect(response).toContain("403 Forbidden");
          expect(response.toLowerCase()).toContain("cache-control: no-store");
          expect(response).toContain("Administrative request was not accepted");
          expect(gate.snapshot()).toEqual({ active: 0, trackedPeers: 0 });
        }
      }
    });
    expect(exchange).not.toHaveBeenCalled();
  });
  it("invalid OAuth callbacks do not spend peer budgets, call providers or delete pending nonce", async () => {
    vi.stubEnv("CIRCLES_ADMIN_FRONTEND_ORIGIN", origin);
    const exchange = vi.spyOn(sdk, "exchangeCodeForToken");
    await fixture(async (port, gate) => {
      for (const state of [
        "not-base64",
        encodeOAuthState({
          redirectUri: `${origin}/api/oauth/callback`,
          nonce: "wrong",
        }),
        encodeOAuthState({
          redirectUri: "https://hostile.example/api/oauth/callback",
          nonce: id,
        }),
      ]) {
        const response = await fetch(
          `http://127.0.0.1:${port}/api/oauth/callback?code=fixture&state=${encodeURIComponent(state)}`,
          {
            headers: { Cookie: `${OAUTH_STATE_COOKIE}=${id}` },
            redirect: "manual",
          }
        );
        expect(response.status).toBe(403);
        expect(response.headers.get("set-cookie")).toBeNull();
        expect(gate.snapshot()).toEqual({ active: 0, trackedPeers: 0 });
      }
    });
    expect(exchange).not.toHaveBeenCalled();
  });
  it("malformed logout intention metadata revokes valid presented credentials but never confirms fencing", async () => {
    vi.stubEnv("MANUS_PROJECT_ID", "unit-integration-app");
    vi.stubEnv("MANUS_JWT_SECRET", "unit-integration-signing-secret-not-live");
    const token = await sdk.signSession({
      openId: "synthetic",
      appId: "unit-integration-app",
      name: "Synthetic",
    });
    const query = vi.fn(async () => ({ rows: [{ accepted: true }] }));
    vi.spyOn(store, "requireAdminPool").mockReturnValue({
      query,
    } as unknown as ReturnType<typeof store.requireAdminPool>);
    const req = {
      headers: {
        cookie: `${COOKIE_NAME}=${token}`,
        [AUTH_INTENTS_HEADER]: "malformed",
      },
      protocol: "https",
    } as unknown as express.Request;
    await expect(sdk.revokeRequestSessions(req)).rejects.toThrow();
    expect(query).toHaveBeenCalledOnce();
    expect(query.mock.calls[0]).toEqual([
      expect.stringContaining("cancel_intents"),
      ["unit-integration-app", [], [expect.stringMatching(/^[0-9a-f]{64}$/)]],
    ]);
  });
  it("separate operational intention readiness fails closed while preserving coarse probe semantics", async () => {
    const coarse = vi.fn(async () => ({ ready: true }));
    const missing = withAuthIntentReadiness(coarse, async () => ({
      ready: false,
    }));
    expect(await missing()).toEqual({
      ready: false,
      connectivityReady: true,
      authIntent: { schema: "circles_auth_intent", version: 1, ready: false },
    });
    expect(
      await withAuthIntentReadiness(coarse, async () => ({ ready: true }))()
    ).toEqual({
      ready: true,
      connectivityReady: true,
      authIntent: { schema: "circles_auth_intent", version: 1, ready: true },
    });
    const app = express();
    registerDeploymentReadinessRoute(app, missing);
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server.once("listening", resolve));
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Fixture unavailable");
    try {
      const response = await fetch(
        `http://127.0.0.1:${address.port}/api/ready`
      );
      expect(response.status).toBe(503);
      expect((await response.json()).authIntent).toEqual({
        schema: "circles_auth_intent",
        version: 1,
        ready: false,
      });
    } finally {
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });
  it("stalled intention diagnostics are bounded without accepting unknown or late metadata", async () => {
    vi.useFakeTimers();
    let reject!: (error: Error) => void;
    const pending = withAuthIntentReadiness(
      async () => ({ ready: true }),
      () =>
        new Promise((_, failure) => {
          reject = failure;
        })
    )();
    await vi.advanceTimersByTimeAsync(1000);
    expect((await pending).ready).toBe(false);
    reject(new Error("private late database error"));
    await Promise.resolve();
  });
});
