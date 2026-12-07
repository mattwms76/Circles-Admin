// Author: Grok
import { EventEmitter } from "node:events";
import { createServer, request } from "node:http";
import express from "express";
import type { Request, Response } from "express";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createHttpSecurityHeaders,
  HTTP_SECURITY_POLICY_VERSION,
} from "./http-security";
import { createAuthAdmissionGate, withAuthAdmissionWork } from "./rate-limit";

async function withServer(
  app: express.Express,
  run: (base: string) => Promise<void>
): Promise<void> {
  const server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("No test listener");
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close(error => (error ? reject(error) : resolve()))
    );
  }
}

function testSecurityApp(
  env: NodeJS.ProcessEnv,
  markup = "<!doctype html>"
): express.Express {
  const app = express();
  app.use(createHttpSecurityHeaders({ env, nonce: () => "unit-test-nonce" }));
  app.get("/", (_req, res) => res.type("html").send(markup));
  return app;
}

class SyntheticRequest extends EventEmitter {
  socket: { remoteAddress: string };

  constructor(remoteAddress: string) {
    super();
    this.socket = { remoteAddress };
  }
}

class SyntheticResponse extends EventEmitter {
  statusCode = 200;
  headers = new Map<string, string>();
  body: unknown;

  set(name: string, value: string): this {
    this.headers.set(name.toLowerCase(), value);
    return this;
  }

  status(status: number): this {
    this.statusCode = status;
    return this;
  }

  json(body: unknown): this {
    this.body = body;
    this.emit("finish");
    return this;
  }
}

afterEach(() => vi.restoreAllMocks());

describe("production HTTP response-security contract", () => {
  it("returns a versioned CSP and browser headers without blocking cross-site Preview", async () => {
    const env = {
      NODE_ENV: "production",
      CIRCLES_ADMIN_FRONTEND_ORIGIN: "https://admin.example.test",
      CIRCLES_ADMIN_PUBLIC_HTTPS_ORIGIN: "https://admin.example.test",
    };
    // This is the browser markup React emits for the dynamic color style used
    // by the production UI (including Recharts/Radix-adjacent UI composition).
    const productionMarkup = renderToStaticMarkup(
      createElement(
        "span",
        { "data-ui": "dynamic-swatch", style: { backgroundColor: "#123456" } },
        "swatch"
      )
    );
    await withServer(testSecurityApp(env, productionMarkup), async base => {
      const response = await fetch(`${base}/`, {
        headers: { "x-forwarded-proto": "http" },
      });
      const csp = response.headers.get("content-security-policy");
      expect(response.status).toBe(200);
      expect(response.headers.get("x-circles-security-policy")).toBe(
        HTTP_SECURITY_POLICY_VERSION
      );
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      expect(response.headers.get("referrer-policy")).toBe("no-referrer");
      expect(response.headers.get("permissions-policy")).toContain("camera=()");
      expect(response.headers.get("strict-transport-security")).toBe(
        "max-age=31536000"
      );
      expect(csp).toContain("script-src 'self' 'nonce-unit-test-nonce'");
      expect(csp).toContain("script-src-attr 'none'");
      expect(csp).toContain("style-src 'self' https://fonts.googleapis.com");
      expect(csp).toContain("style-src-attr 'unsafe-inline'");
      expect(csp).not.toContain(
        "style-src 'self' https://fonts.googleapis.com 'unsafe-inline'"
      );
      expect(csp).not.toContain(
        "script-src 'self' 'nonce-unit-test-nonce' 'unsafe-inline'"
      );
      expect(csp).not.toContain("unsafe-eval");
      expect(csp).toContain("font-src 'self' https://fonts.gstatic.com");
      // Only same-origin managed media and in-repo starter images are served.
      expect(csp).toContain("img-src 'self' data:");
      expect(csp).not.toContain("img-src 'self' https: data:");
      // Violation reporting is part of the shipped policy: both delivery
      // channels (Chromium report-to, WebKit report-uri) point at the
      // unauthenticated log-only endpoint.
      expect(csp).toContain("report-uri /api/csp-report");
      expect(csp).toContain("report-to csp-endpoint");
      expect(response.headers.get("reporting-endpoints")).toBe(
        'csp-endpoint="/api/csp-report"'
      );
      expect(csp).toContain(
        "connect-src 'self' https://vvclcsqletcxzoaayqzq.supabase.co"
      );
      // Framing is deny-by-default; no allowlist is configured in this env.
      expect(csp).toContain("frame-ancestors 'self'");
      expect(csp).not.toContain("frame-ancestors *");
      expect(response.headers.get("x-frame-options")).toBeNull();
      expect(await response.text()).toContain(
        'style="background-color:#123456"'
      );
    });
  });

  it("does not infer HSTS from a proxy-facing request or an untrusted public origin", async () => {
    const env = {
      NODE_ENV: "production",
      CIRCLES_ADMIN_FRONTEND_ORIGIN: "https://admin.example.test",
      CIRCLES_ADMIN_PUBLIC_HTTPS_ORIGIN: "https://different.example.test",
    };
    await withServer(testSecurityApp(env), async base => {
      const response = await fetch(`${base}/`, {
        headers: { "x-forwarded-proto": "https" },
      });
      expect(response.headers.get("strict-transport-security")).toBeNull();
      expect(response.headers.get("content-security-policy")).toContain(
        "frame-ancestors 'self'"
      );
    });
  });

  it("allows framing only from explicitly configured ancestor origins", async () => {
    const env = {
      NODE_ENV: "production",
      CIRCLES_ADMIN_FRAME_ANCESTORS: "https://preview.example.test",
    };
    await withServer(testSecurityApp(env), async base => {
      const response = await fetch(`${base}/`);
      expect(response.headers.get("content-security-policy")).toContain(
        "frame-ancestors 'self' https://preview.example.test"
      );
    });
  });

  it("refuses a malformed frame-ancestor entry instead of widening the policy", async () => {
    const app = express();
    app.use(
      createHttpSecurityHeaders({
        env: {
          NODE_ENV: "production",
          CIRCLES_ADMIN_FRAME_ANCESTORS: "*",
        },
        nonce: () => "unit-test-nonce",
      })
    );
    app.get("/", (_req, res) => res.type("html").send("<!doctype html>"));
    // A wildcard or bare host is not an exact origin: the header builder must
    // fail the request rather than fall back to allowing any site to frame the
    // console.
    await withServer(app, async base => {
      const response = await fetch(`${base}/`);
      expect(response.status).toBe(500);
      expect(
        response.headers.get("content-security-policy") ?? ""
      ).not.toContain("frame-ancestors *");
    });
  });

  it("serves the policy as Report-Only while the rollout flag is set", async () => {
    const env = {
      NODE_ENV: "production",
      CIRCLES_ADMIN_CSP_REPORT_ONLY: "1",
    };
    await withServer(testSecurityApp(env), async base => {
      const response = await fetch(`${base}/`);
      expect(
        response.headers.get("content-security-policy-report-only")
      ).toContain("report-uri /api/csp-report");
      expect(response.headers.get("content-security-policy")).toBeNull();
    });
  });

  it("enforces the policy by default without the rollout flag", async () => {
    const env = { NODE_ENV: "production" };
    await withServer(testSecurityApp(env), async base => {
      const response = await fetch(`${base}/`);
      expect(
        response.headers.get("content-security-policy-report-only")
      ).toBeNull();
      expect(response.headers.get("content-security-policy")).toContain(
        "report-to csp-endpoint"
      );
    });
  });

  it("sets HSTS from trusted public HTTPS configuration without consulting NODE_ENV", async () => {
    const env = {
      NODE_ENV: "development",
      CIRCLES_ADMIN_FRONTEND_ORIGIN: "https://admin.example.test",
      CIRCLES_ADMIN_PUBLIC_HTTPS_ORIGIN: "https://admin.example.test",
    };
    await withServer(testSecurityApp(env), async base => {
      const response = await fetch(`${base}/`, {
        headers: { "x-forwarded-proto": "http" },
      });
      expect(response.headers.get("strict-transport-security")).toBe(
        "max-age=31536000"
      );
      expect(response.headers.get("content-security-policy")).toBeNull();
    });
  });
});

describe("authentication admission controls", () => {
  it("uses the accepted socket peer rather than spoofable forwarded headers before the exchange handler", async () => {
    const gate = createAuthAdmissionGate({
      maxConcurrent: 2,
      maxRequestsPerPeer: 2,
      peerWindowMs: 60_000,
      maxTrackedPeers: 4,
      now: () => 1_000,
    });
    const app = express();
    let providerValidationAttempts = 0;
    app.use("/api/admin/supabase/session", gate.middleware);
    app.post("/api/admin/supabase/session", (_req, res) => {
      providerValidationAttempts++;
      res.status(204).end();
    });

    await withServer(app, async base => {
      for (const forwardedFor of ["203.0.113.1", "203.0.113.2"]) {
        const response = await fetch(`${base}/api/admin/supabase/session`, {
          method: "POST",
          headers: { "x-forwarded-for": forwardedFor },
        });
        expect(response.status).toBe(204);
      }
      const rejected = await fetch(`${base}/api/admin/supabase/session`, {
        method: "POST",
        headers: { "x-forwarded-for": "198.51.100.99" },
      });
      expect(rejected.status).toBe(429);
      expect(rejected.headers.get("retry-after")).toBe("60");
      await expect(rejected.json()).resolves.toEqual({
        error: "Authentication request is temporarily unavailable",
      });
    });

    expect(providerValidationAttempts).toBe(2);
    expect(gate.snapshot()).toEqual({ active: 0, trackedPeers: 1 });
  });

  it("releases global concurrency after completed work and a no-work validation rejection", async () => {
    const gate = createAuthAdmissionGate({
      maxConcurrent: 1,
      maxRequestsPerPeer: 5,
      peerWindowMs: 60_000,
      maxTrackedPeers: 4,
    });
    const app = express();
    let releaseFirst: (() => void) | undefined;
    let enteredFirst: (() => void) | undefined;
    const firstEntered = new Promise<void>(resolve => {
      enteredFirst = resolve;
    });
    app.use("/api/admin/supabase/session", gate.middleware);
    app.use("/api/oauth/callback", gate.middleware);
    app.post("/api/admin/supabase/session", async (_req, res) => {
      enteredFirst?.();
      await new Promise<void>(resolve => {
        releaseFirst = resolve;
      });
      res.sendStatus(204);
    });
    app.get("/api/oauth/callback", (_req, res) =>
      res.status(400).json({ error: "Invalid OAuth state" })
    );

    await withServer(app, async base => {
      const first = fetch(`${base}/api/admin/supabase/session`, {
        method: "POST",
      });
      await firstEntered;
      expect(gate.snapshot().active).toBe(1);

      const crowded = await fetch(`${base}/api/oauth/callback`);
      expect(crowded.status).toBe(429);
      expect(crowded.headers.get("retry-after")).toBe("1");
      expect(gate.snapshot().active).toBe(1);

      releaseFirst?.();
      expect((await first).status).toBe(204);
      expect(gate.snapshot().active).toBe(0);

      const rejectedByHandler = await fetch(`${base}/api/oauth/callback`);
      expect(rejectedByHandler.status).toBe(400);
      expect(gate.snapshot().active).toBe(0);
    });
  });

  it.each(["resolve", "reject"] as const)(
    "keeps admission occupied after an HTTP client aborts until deferred provider work %ss",
    async outcome => {
      const gate = createAuthAdmissionGate({
        maxConcurrent: 1,
        maxRequestsPerPeer: 5,
        peerWindowMs: 60_000,
        maxTrackedPeers: 4,
      });
      const app = express();
      let entered: (() => void) | undefined;
      let closed: (() => void) | undefined;
      let settle: (() => void) | undefined;
      let fail: ((error: Error) => void) | undefined;
      const handlerEntered = new Promise<void>(resolve => {
        entered = resolve;
      });
      const responseClosed = new Promise<void>(resolve => {
        closed = resolve;
      });
      app.use("/api/admin/supabase/session", gate.middleware);
      app.post("/api/admin/supabase/session", async (_req, res) => {
        res.once("close", () => closed?.());
        try {
          await withAuthAdmissionWork(
            res,
            () =>
              new Promise<void>((resolve, reject) => {
                settle = resolve;
                fail = reject;
                entered?.();
              })
          );
          if (!res.destroyed) res.sendStatus(204);
        } catch {
          if (!res.destroyed) res.sendStatus(503);
        }
      });

      await withServer(app, async base => {
        const url = new URL(`${base}/api/admin/supabase/session`);
        const client = request({
          hostname: url.hostname,
          port: url.port,
          path: url.pathname,
          method: "POST",
        });
        client.on("error", () => undefined);
        client.end();
        await handlerEntered;
        expect(gate.snapshot().active).toBe(1);

        client.destroy();
        await responseClosed;
        expect(gate.snapshot().active).toBe(1);

        const crowded = await fetch(`${base}/api/admin/supabase/session`, {
          method: "POST",
        });
        expect(crowded.status).toBe(429);

        if (outcome === "resolve") settle?.();
        else fail?.(new Error("deferred provider failure"));
        await vi.waitFor(() => expect(gate.snapshot().active).toBe(0));
      });
    }
  );

  it("caps peer tracking rather than retaining an unbounded identity map", () => {
    const gate = createAuthAdmissionGate({
      maxConcurrent: 2,
      maxRequestsPerPeer: 2,
      peerWindowMs: 60_000,
      maxTrackedPeers: 1,
      now: () => 1_000,
    });
    const firstRequest = new SyntheticRequest("192.0.2.1");
    const firstResponse = new SyntheticResponse();
    gate.middleware(
      firstRequest as unknown as Request,
      firstResponse as unknown as Response,
      () => {
        firstResponse.emit("finish");
      }
    );
    expect(gate.snapshot()).toEqual({ active: 0, trackedPeers: 1 });

    const secondRequest = new SyntheticRequest("192.0.2.2");
    const secondResponse = new SyntheticResponse();
    gate.middleware(
      secondRequest as unknown as Request,
      secondResponse as unknown as Response,
      () => undefined
    );
    expect(secondResponse.statusCode).toBe(429);
    expect(secondResponse.body).toEqual({
      error: "Authentication request is temporarily unavailable",
    });
    expect(gate.snapshot()).toEqual({ active: 0, trackedPeers: 1 });
  });

  it("applies admission controls to all sign-in routes including POST /api/auth/session", async () => {
    const { createConfiguredApp } = await import("./app");
    const routes = [
      { path: "/api/admin/supabase/session", method: "POST" as const },
      { path: "/api/admin/supabase/verify", method: "POST" as const },
      { path: "/api/oauth/callback", method: "GET" as const },
      { path: "/api/auth/session", method: "POST" as const },
    ];

    for (const route of routes) {
      const testGate = createAuthAdmissionGate({
        maxConcurrent: 8,
        maxRequestsPerPeer: 2,
        peerWindowMs: 60_000,
        maxTrackedPeers: 4,
      });
      const app = createConfiguredApp({ authAdmissionGate: testGate });

      await withServer(app, async base => {
        const first = await fetch(`${base}${route.path}`, {
          method: route.method,
          headers: {
            authorization: "Bearer test-token",
            origin: "http://localhost:3000",
            "x-circles-admin": "1",
          },
        });
        expect(first.status).not.toBe(429);

        const second = await fetch(`${base}${route.path}`, {
          method: route.method,
          headers: {
            authorization: "Bearer test-token",
            origin: "http://localhost:3000",
            "x-circles-admin": "1",
          },
        });
        expect(second.status).not.toBe(429);

        const third = await fetch(`${base}${route.path}`, {
          method: route.method,
          headers: {
            authorization: "Bearer test-token",
            origin: "http://localhost:3000",
            "x-circles-admin": "1",
          },
        });
        expect(
          third.status,
          `${route.method} ${route.path} should return 429 when over peer budget`
        ).toBe(429);
        expect(third.headers.get("retry-after")).toBeTruthy();
        await expect(third.json()).resolves.toEqual({
          error: "Authentication request is temporarily unavailable",
        });
      });
    }
  });
});
