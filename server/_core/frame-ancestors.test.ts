import { createServer } from "node:http";
import express from "express";
import { describe, expect, it } from "vitest";
import { getSessionCookieOptions } from "./cookies";
import { parseFrameAncestorOrigins } from "./frame-ancestors";
import {
  contentSecurityPolicy,
  createHttpSecurityHeaders,
} from "./http-security";

const MALFORMED_LISTS = [
  "*",
  "https:",
  "'self'",
  "'none'",
  "http://parent.example.test",
  "http://localhost:3000",
  "//parent.example.test",
  "HTTPS://parent.example.test",
  "https://Parent.example.test",
  "https://parent.example.test/",
  "https://parent.example.test/path",
  "https://parent.example.test?query=value",
  "https://parent.example.test#fragment",
  "https://user:password@parent.example.test",
  "https://parent.example.test:443",
  "https://parent.example.test:0444",
  "https://parent.example.test:0",
  "https://parent.example.test:65536",
  "https://*.example.test",
  "https://parent.example.test; frame-ancestors *",
  'https://parent.example.test"',
  "https://parent.example.test'",
  "https://parent.example.test\\",
  "https://%70arent.example.test",
  "https://párent.example.test",
  "https://parent.example.test.",
  "https://-parent.example.test",
  "https://parent..example.test",
  "https://parent_example.test",
  "https://parent.example.test,",
  ",https://parent.example.test",
  "https://parent.example.test,,https://other.example.test",
  "https://parent.example.test https://other.example.test",
  "https://parent.example.test,https://parent.example.test",
  "https://parent.example.test,*",
  "https://parent.example.test,http://other.example.test",
  "https://parent.example.test\r\nX-Injected: yes",
];

describe("strict frame ancestor configuration", () => {
  it.each([undefined, "", "   "])("defaults to self for %j", value => {
    expect(parseFrameAncestorOrigins(value)).toEqual([]);
    expect(
      contentSecurityPolicy("test-nonce", {
        CIRCLES_ADMIN_FRAME_ANCESTORS: value,
      })
        .split("; ")
        .at(-1)
    ).toBe("frame-ancestors 'self'");
  });

  it("accepts only distinct canonical HTTPS origins with optional separator spaces", () => {
    expect(
      parseFrameAncestorOrigins(
        " https://preview-parent.example.test, https://other.example.test:8443 "
      )
    ).toEqual([
      "https://preview-parent.example.test",
      "https://other.example.test:8443",
    ]);
    expect(
      parseFrameAncestorOrigins(
        "https://127.0.0.1:8443,https://[::1]:8443,https://xn--bcher-kva.example"
      )
    ).toEqual([
      "https://127.0.0.1:8443",
      "https://[::1]:8443",
      "https://xn--bcher-kva.example",
    ]);
  });

  it.each(MALFORMED_LISTS)(
    "rejects malformed list case %# without echoing it",
    value => {
      expect(() => parseFrameAncestorOrigins(value)).toThrow(
        /^Invalid CIRCLES_ADMIN_FRAME_ANCESTORS: expected a comma-separated list of at most 16 distinct canonical HTTPS origins$/
      );
    }
  );

  it("rejects every ASCII control even in separators or otherwise empty configuration", () => {
    for (const code of [
      ...Array.from({ length: 32 }, (_, index) => index),
      127,
    ]) {
      const control = String.fromCharCode(code);
      for (const value of [
        control,
        `https://parent.example.test${control}`,
        `https://parent.example.test,${control}https://other.example.test`,
      ]) {
        expect(() => parseFrameAncestorOrigins(value)).toThrow();
      }
    }
  });

  it("bounds list size and total configuration length", () => {
    const sixteen = Array.from(
      { length: 16 },
      (_, index) => `https://parent-${index}.example.test`
    );
    expect(parseFrameAncestorOrigins(sixteen.join(","))).toEqual(sixteen);
    expect(() =>
      parseFrameAncestorOrigins(
        [...sixteen, "https://extra.example.test"].join(",")
      )
    ).toThrow();
    expect(() => parseFrameAncestorOrigins(" ".repeat(4_097))).toThrow();
  });

  it.each(["production", "development"])(
    "fails construction for every malformed list in %s",
    NODE_ENV => {
      for (const value of MALFORMED_LISTS) {
        expect(() =>
          createHttpSecurityHeaders({
            env: {
              NODE_ENV,
              CIRCLES_ADMIN_FRAME_ANCESTORS: value,
            },
          })
        ).toThrow(/^Invalid CIRCLES_ADMIN_FRAME_ANCESTORS:/);
      }
    }
  );
});

async function responseFor(
  env: NodeJS.ProcessEnv,
  assertion: (response: globalThis.Response) => Promise<void> | void
): Promise<void> {
  const app = express();
  app.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    res.set("X-Frame-Options", "DENY");
    next();
  });
  app.use(
    createHttpSecurityHeaders({ env, nonce: () => "focused-test-nonce" })
  );
  app.get("/", (req, res) => {
    res.cookie(
      "synthetic-frame-cookie",
      "not-a-session",
      getSessionCookieOptions(req)
    );
    res.json({ nonce: res.locals.cspNonce ?? null });
  });
  const server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("No test listener");
    const response = await fetch(`http://127.0.0.1:${address.port}/`, {
      headers: {
        Origin: "https://attacker.example.test",
        Referer: "https://attacker.example.test/",
        "x-forwarded-host": "attacker.example.test",
        "x-forwarded-proto": "https",
      },
    });
    await assertion(response);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close(error => (error ? reject(error) : resolve()))
    );
  }
}

describe("framing and existing transport/cache policy", () => {
  it.each(["production", "development", undefined])(
    "uses self by default without reflecting request origins in %j",
    async NODE_ENV => {
      await responseFor({ NODE_ENV }, async response => {
        const csp = response.headers.get("content-security-policy");
        expect(csp?.split("; ").at(-1)).toBe("frame-ancestors 'self'");
        expect(csp).not.toContain("attacker.example.test");
        expect(csp).not.toContain("frame-ancestors *");
        expect(response.headers.get("x-frame-options")).toBe("SAMEORIGIN");
        expect(response.headers.get("cache-control")).toBe("no-store");
        expect(response.headers.get("strict-transport-security")).toBeNull();
        expect(response.headers.get("x-content-type-options")).toBe("nosniff");
        expect(response.headers.get("referrer-policy")).toBe("no-referrer");
        expect(response.headers.get("permissions-policy")).toContain(
          "camera=()"
        );
        const body = await response.json();
        expect(body.nonce).toBe(
          NODE_ENV === "production" ? "focused-test-nonce" : null
        );
        if (NODE_ENV !== "production")
          expect(csp).toBe("frame-ancestors 'self'");
      });
    }
  );

  it.each(["production", "development"])(
    "allows explicit public HTTPS Preview parents without contradictory XFO in %s",
    async NODE_ENV => {
      await responseFor(
        {
          NODE_ENV,
          CIRCLES_ADMIN_FRAME_ANCESTORS:
            "https://preview-parent.example.test,https://other.example.test:8443",
          CIRCLES_ADMIN_FRONTEND_ORIGIN: "https://admin.example.test",
          CIRCLES_ADMIN_PUBLIC_HTTPS_ORIGIN: "https://admin.example.test",
        },
        async response => {
          const directive =
            "frame-ancestors 'self' https://preview-parent.example.test https://other.example.test:8443";
          const csp = response.headers.get("content-security-policy");
          expect(csp?.split("; ").at(-1)).toBe(directive);
          expect(csp).not.toContain("attacker.example.test");
          expect(response.headers.get("x-frame-options")).toBeNull();
          expect(response.headers.get("cache-control")).toBe("no-store");
          expect(response.headers.get("strict-transport-security")).toBe(
            "max-age=31536000"
          );
          const cookie = response.headers.get("set-cookie");
          expect(cookie).toContain("HttpOnly");
          expect(cookie).toContain("Secure");
          expect(cookie).toContain("SameSite=None");
          expect(cookie).toContain("Path=/");
          if (NODE_ENV === "development") expect(csp).toBe(directive);
          await response.json();
        }
      );
    }
  );

  it("keeps plain-HTTP local development separate from public HTTPS embedding and HSTS", async () => {
    await responseFor(
      {
        NODE_ENV: "development",
        CIRCLES_ADMIN_FRONTEND_ORIGIN: "http://localhost:3000",
        CIRCLES_ADMIN_PUBLIC_HTTPS_ORIGIN: "http://localhost:3000",
      },
      async response => {
        expect(response.headers.get("content-security-policy")).toBe(
          "frame-ancestors 'self'"
        );
        expect(response.headers.get("x-frame-options")).toBe("SAMEORIGIN");
        expect(response.headers.get("strict-transport-security")).toBeNull();
        // This task never weakens the existing public-HTTPS session-cookie policy
        // as an implicit localhost workaround; local auth belongs to auth scope.
        expect(response.headers.get("set-cookie")).toContain("Secure");
        expect(response.headers.get("set-cookie")).toContain("SameSite=None");
        await response.json();
      }
    );
  });

  it("captures validated ancestor configuration before serving requests", async () => {
    const env: NodeJS.ProcessEnv = {
      NODE_ENV: "development",
      CIRCLES_ADMIN_FRAME_ANCESTORS: "https://preview-parent.example.test",
    };
    const middleware = createHttpSecurityHeaders({ env });
    env.CIRCLES_ADMIN_FRAME_ANCESTORS = "*";
    const headers = new Map<string, string>();
    const response = {
      set(name: string, value: string) {
        headers.set(name, value);
        return this;
      },
      removeHeader(name: string) {
        headers.delete(name);
      },
      locals: {},
    };
    let calls = 0;
    middleware({} as never, response as never, () => {
      calls++;
    });
    expect(calls).toBe(1);
    expect(headers.get("Content-Security-Policy")).toBe(
      "frame-ancestors 'self' https://preview-parent.example.test"
    );
    expect(headers.has("X-Frame-Options")).toBe(false);
  });
});
