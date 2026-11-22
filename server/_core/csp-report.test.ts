import express from "express";
import { createServer } from "node:http";
import { describe, expect, it, vi } from "vitest";
import { createCspReportBudget, createCspReportHandler } from "./csp-report";
import { registerRequestBodyMiddleware } from "./request-body";

async function withReportingServer(
  run: (base: string) => Promise<void>,
  options: Parameters<typeof createCspReportHandler>[0]
): Promise<void> {
  const app = express();
  registerRequestBodyMiddleware(app);
  app.post(
    "/api/csp-report",
    express.json({
      type: ["application/json", "application/reports+json"],
      limit: "64kb",
      inflate: false,
    }),
    createCspReportHandler(options)
  );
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

describe("CSP violation reporting", () => {
  it("logs a redacted event for a legacy JSON report and returns 204", async () => {
    const events: unknown[] = [];
    await withReportingServer(
      async base => {
        const response = await fetch(`${base}/api/csp-report`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            "csp-report": {
              directive: "img-src",
              "blocked-uri":
                "https://tracker.example/pixel?session=secret-token",
              "document-uri":
                "https://admin.example.test/circles?record=42&token=x",
              disposition: "enforce",
            },
          }),
        });
        expect(response.status).toBe(204);
      },
      { log: event => events.push(event) }
    );
    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({
      directive: "img-src",
      blockedOrigin: "https://tracker.example",
      documentOrigin: "https://admin.example.test",
      disposition: "enforce",
    });
  });

  it("accepts the Reporting API array shape and logs each report", async () => {
    const events: unknown[] = [];
    await withReportingServer(
      async base => {
        const response = await fetch(`${base}/api/csp-report`, {
          method: "POST",
          headers: { "content-type": "application/reports+json" },
          body: JSON.stringify([
            {
              type: "csp-violation",
              body: {
                effectiveDirective: "script-src",
                blockedURL: "https://evil.example/x.js",
                documentURL: "https://admin.example.test/",
                disposition: "enforce",
              },
            },
          ]),
        });
        expect(response.status).toBe(204);
      },
      { log: event => events.push(event) }
    );
    expect(events).toEqual([
      {
        directive: "script-src",
        blockedOrigin: "https://evil.example",
        documentOrigin: "https://admin.example.test",
        disposition: "enforce",
      },
    ]);
  });

  it("still returns 204 for a report with no recognizable fields", async () => {
    const events: unknown[] = [];
    await withReportingServer(
      async base => {
        const response = await fetch(`${base}/api/csp-report`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ unrelated: true }),
        });
        expect(response.status).toBe(204);
      },
      { log: event => events.push(event) }
    );
    expect(events).toHaveLength(0);
  });

  it("caps logged reports per rolling window while always answering 204", async () => {
    const log = vi.fn();
    await withReportingServer(
      async base => {
        const send = () =>
          fetch(`${base}/api/csp-report`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              "csp-report": {
                directive: "img-src",
                "blocked-uri": "https://a.example/i.png",
              },
            }),
          });
        for (let index = 0; index < 25; index += 1) {
          expect((await send()).status).toBe(204);
        }
        expect(log).toHaveBeenCalledTimes(20);
      },
      { log }
    );
  });

  it("resets the budget after the window elapses", async () => {
    let now = 0;
    const budget = createCspReportBudget(() => now);
    for (let index = 0; index < 20; index += 1)
      expect(budget.accept()).toBe(true);
    expect(budget.accept()).toBe(false);
    now = 60 * 60 * 1000 + 1;
    expect(budget.accept()).toBe(true);
  });

  it("does not handle non-POST methods", async () => {
    const app = express();
    registerRequestBodyMiddleware(app);
    let fellThrough = false;
    app.post("/api/csp-report", createCspReportHandler());
    app.use("/api/csp-report", (_req, res) => {
      fellThrough = true;
      res.status(404).end();
    });
    const server = createServer(app);
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("No test listener");
    try {
      const response = await fetch(
        `http://127.0.0.1:${address.port}/api/csp-report`,
        { method: "GET" }
      );
      expect(response.status).toBe(404);
      expect(fellThrough).toBe(true);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close(error => (error ? reject(error) : resolve()))
      );
    }
  });
});
