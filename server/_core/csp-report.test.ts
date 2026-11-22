import { createServer } from "node:http";
import express from "express";
import { describe, expect, it, vi } from "vitest";
import { registerCspReportRoute } from "./csp-report";
import { registerRequestBodyMiddleware } from "./request-body";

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

function reportApp(): express.Express {
  const app = express();
  app.disable("x-powered-by");
  registerRequestBodyMiddleware(app);
  registerCspReportRoute(app);
  return app;
}

describe("CSP violation reporting endpoint", () => {
  it("logs a classic report-uri payload with allowlisted fields only", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await withServer(reportApp(), async base => {
        const response = await fetch(`${base}/api/csp-report`, {
          method: "POST",
          headers: { "content-type": "application/csp-report" },
          body: JSON.stringify({
            "csp-report": {
              "document-uri": "https://admin.example.test/",
              "violated-directive": "img-src",
              "blocked-uri": "https://attacker.example/pixel.gif",
              extraUntrusted: { deep: "payload" },
            },
          }),
        });
        expect(response.status).toBe(204);
        const line = warn.mock.calls.find(args =>
          String(args[0]).startsWith("CSP-REPORT")
        );
        expect(line).toBeDefined();
        const text = String(line?.[0]);
        expect(text).toContain("violated-directive=img-src");
        expect(text).toContain("document-uri=https://admin.example.test/");
        // The untrusted field outside the allowlist never reaches the log.
        expect(text).not.toContain("extraUntrusted");
      });
    } finally {
      warn.mockRestore();
    }
  });

  it("logs a report-to payload array", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await withServer(reportApp(), async base => {
        const response = await fetch(`${base}/api/csp-report`, {
          method: "POST",
          headers: { "content-type": "application/reports+json" },
          body: JSON.stringify([
            {
              type: "csp-violation",
              body: { "effective-directive": "script-src", "status-code": 200 },
            },
          ]),
        });
        expect(response.status).toBe(204);
        const text = warn.mock.calls
          .map(args => String(args[0]))
          .find(text => text.startsWith("CSP-REPORT"));
        expect(text).toContain("effective-directive=script-src");
      });
    } finally {
      warn.mockRestore();
    }
  });

  it("rejects a malformed body without leaking anything useful", async () => {
    await withServer(reportApp(), async base => {
      const response = await fetch(`${base}/api/csp-report`, {
        method: "POST",
        headers: { "content-type": "application/csp-report" },
        body: "not json at all",
      });
      // The shared body-parser error handler returns 400; the browser discards
      // the delivery either way and nothing about the failure is actionable.
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "Invalid request body" });
    });
  });

  it("rate limits flooding addresses", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await withServer(reportApp(), async base => {
        const statuses: number[] = [];
        for (let index = 0; index < 65; index += 1) {
          const response = await fetch(`${base}/api/csp-report`, {
            method: "POST",
            headers: { "content-type": "application/csp-report" },
            body: JSON.stringify({
              "csp-report": { "violated-directive": "img-src" },
            }),
          });
          statuses.push(response.status);
        }
        expect(
          statuses.filter(status => status === 429).length
        ).toBeGreaterThan(0);
        expect(statuses.filter(status => status === 204).length).toBe(60);
      });
    } finally {
      warn.mockRestore();
    }
  });
});
