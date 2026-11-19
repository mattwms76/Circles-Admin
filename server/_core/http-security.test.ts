import { EventEmitter } from "node:events";
import { createServer, request } from "node:http";
import express from "express";
import type { Request, Response } from "express";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createHttpSecurityHeaders,
  frameAncestorSources,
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
  it("returns a versioned CSP and browser headers that block framing by default", async () => {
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
      expect(csp).toContain("img-src 'self' https: data: blob:");
      expect(csp).toContain(
        "connect-src 'self' https://vvclcsqletcxzoaayqzq.supabase.co"
      );
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).not.toContain("frame-ancestors *");
      expect(response.headers.get("x-frame-options")).toBe("DENY");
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
        "frame-ancestors 'none'"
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
  it("gives each real client its own budget behind a trusted proxy", async () => {
    const gate = createAuthAdmissionGate({
      maxConcurrent: 8,
      maxRequestsPerPeer: 1,
      peerWindowMs: 60_000,
      maxTrackedPeers: 8,
      now: () => 1_000,
    });
    vi.stubEnv("CIRCLES_ADMIN_TRUSTED_PROXY", "true");
    try {
      const app = express();
      app.use("/auth", gate.middleware);
      app.post("/auth", (_req, res) => res.status(204).end());
      await withServer(app, async base => {
        const post = (forwarded: string) =>
          fetch(`${base}/auth`, {
            method: "POST",
            headers: { "x-forwarded-for": `spoofed, ${forwarded}` },
          });
        expect((await post("198.51.100.1")).status).toBe(204);
        // A different real client behind the same proxy is not locked out...
        expect((await post("198.51.100.2")).status).toBe(204);
        // ...and a repeat from the first one is limited despite a changed spoofed prefix.
        expect((await post("198.51.100.1")).status).toBe(429);
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });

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
});

describe("fail-closed CSP and framing configuration", () => {
  it.each([undefined, "", "prod", "Production", "staging"])(
    "enables the CSP when NODE_ENV is %j",
    async NODE_ENV => {
      const env = { NODE_ENV } as NodeJS.ProcessEnv;
      await withServer(testSecurityApp(env), async base => {
        const response = await fetch(`${base}/`);
        expect(response.headers.get("content-security-policy")).toContain(
          "frame-ancestors 'none'"
        );
      });
    }
  );

  it.each(["development", "test"])(
    "leaves the CSP off only for an explicit NODE_ENV of %s",
    async NODE_ENV => {
      await withServer(testSecurityApp({ NODE_ENV }), async base => {
        const response = await fetch(`${base}/`);
        expect(response.headers.get("content-security-policy")).toBeNull();
      });
    }
  );

  it("allows cross-site framing only through the explicit Preview flag", async () => {
    const env = { NODE_ENV: "production", CIRCLES_ADMIN_PREVIEW_EMBED: "true" };
    await withServer(testSecurityApp(env), async base => {
      const response = await fetch(`${base}/`);
      expect(response.headers.get("content-security-policy")).toContain(
        "frame-ancestors *"
      );
      expect(response.headers.get("x-frame-options")).toBeNull();
    });
  });

  it("honours an explicit frame-ancestors allowlist and collapses invalid values to none", () => {
    expect(
      frameAncestorSources({
        CIRCLES_ADMIN_FRAME_ANCESTORS:
          "'self' https://portal.example.test, https://other.example.test",
      })
    ).toBe("'self' https://portal.example.test https://other.example.test");
    expect(frameAncestorSources({ CIRCLES_ADMIN_FRAME_ANCESTORS: "*" })).toBe(
      "'none'"
    );
    expect(
      frameAncestorSources({
        CIRCLES_ADMIN_FRAME_ANCESTORS: "*",
        CIRCLES_ADMIN_PREVIEW_EMBED: "true",
      })
    ).toBe("*");
    expect(
      frameAncestorSources({
        CIRCLES_ADMIN_FRAME_ANCESTORS: "http://insecure.example.test",
      })
    ).toBe("'none'");
    expect(frameAncestorSources({})).toBe("'none'");
  });
});
