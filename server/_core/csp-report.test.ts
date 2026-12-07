// Author: Grok
import { createServer, request } from "node:http";
import express from "express";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CSP_REPORT_LIMITS, registerCspReportRoute } from "./csp-report";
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

function reportApp(options: { now?: () => number } = {}): express.Express {
  const app = express();
  app.disable("x-powered-by");
  registerCspReportRoute(app, options);
  registerRequestBodyMiddleware(app);
  return app;
}
const batch = (
  count: number,
  body: Record<string, unknown> = { effectiveDirective: "script-src" }
) => Array.from({ length: count }, () => ({ type: "csp-violation", body }));
const post = (base: string, body: unknown, type = "application/csp-report") =>
  fetch(`${base}/api/csp-report`, {
    method: "POST",
    headers: { "content-type": type },
    body: JSON.stringify(body),
  });
const warnings = (spy: { mock: { calls: unknown[][] } }): string[] =>
  spy.mock.calls.map(args => String(args[0]));
const reportsIn = (line: string): Record<string, unknown>[] =>
  JSON.parse(line.slice("CSP-REPORT ".length)).reports;
afterEach(() => vi.restoreAllMocks());

async function postFrom(
  base: string,
  localAddress: string,
  body: unknown
): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const payload = JSON.stringify(body);
    const client = request(
      new URL(`${base}/api/csp-report`),
      {
        method: "POST",
        localAddress,
        headers: {
          "content-type": "application/reports+json",
          "content-length": Buffer.byteLength(payload),
        },
      },
      res => {
        res.resume();
        res.on("end", () => resolve(res.statusCode!));
      }
    );
    client.on("error", reject);
    client.end(payload);
  });
}

describe("CSP violation reporting endpoint", () => {
  it("logs classic report-uri fields as one allowlisted structured record", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await withServer(reportApp(), async base => {
      expect(
        (
          await post(base, {
            "csp-report": {
              "document-uri": "https://admin.example.test/",
              "violated-directive": "img-src",
              "blocked-uri": "https://attacker.example/pixel.gif",
              extraUntrusted: { deep: "payload" },
              "original-policy": { nested: "never serialize" },
            },
          })
        ).status
      ).toBe(204);
    });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(reportsIn(warnings(warn)[0]!)).toEqual([
      {
        "document-uri": "https://admin.example.test/",
        "violated-directive": "img-src",
        "blocked-uri": "https://attacker.example/pixel.gif",
      },
    ]);
  });

  it.each([false, true])(
    "preserves normal browser report-to batches (wrapped=%s)",
    async wrapped => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const reports = batch(2, {
        effectiveDirective: "script-src",
        statusCode: 200,
        blockedURL: "inline",
      });
      await withServer(reportApp(), async base => {
        expect(
          (
            await post(
              base,
              wrapped ? { body: reports } : reports,
              "application/reports+json"
            )
          ).status
        ).toBe(204);
      });
      expect(warn).toHaveBeenCalledTimes(1);
      expect(reportsIn(warnings(warn)[0]!)).toEqual(
        reports.map(item => item.body)
      );
    }
  );

  it("escapes CR/LF, C0/C1 controls and Unicode line separators without extra log lines", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const sample =
      "attempt\r\nCSP-REPORT forged\u0000\u001b\u007f\u0085\u2028\u2029";
    await withServer(reportApp(), async base => {
      expect((await post(base, { "csp-report": { sample } })).status).toBe(204);
    });
    expect(warn).toHaveBeenCalledTimes(1);
    const line = warnings(warn)[0]!;
    expect(line).not.toMatch(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/);
    expect(reportsIn(line)).toEqual([{ sample }]);
  });

  it("rejects oversized batches without logging any records, even below the parser limit", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await withServer(reportApp(), async base => {
      const payload = batch(CSP_REPORT_LIMITS.batchRecords + 1);
      expect(Buffer.byteLength(JSON.stringify(payload))).toBeLessThan(
        CSP_REPORT_LIMITS.bodyBytes
      );
      expect(
        (await post(base, payload, "application/reports+json")).status
      ).toBe(413);
      expect(
        (await post(base, batch(2_000), "application/reports+json")).status
      ).toBe(413);
      expect((await post(base, batch(1))).status).toBe(204);
    });
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it.each([
    "not json at all",
    JSON.stringify({ "csp-report": "not an object" }),
    JSON.stringify([null]),
    JSON.stringify({}),
  ])("rejects malformed reports safely: %s", async body => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await withServer(reportApp(), async base => {
      const response = await fetch(`${base}/api/csp-report`, {
        method: "POST",
        headers: { "content-type": "application/csp-report" },
        body,
      });
      expect(response.status).toBe(400);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.json()).toEqual({ error: "Invalid request body" });
    });
    expect(warn).not.toHaveBeenCalled();
  });

  it("bounds parser bytes for chunked bodies too, not only content-length", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await withServer(reportApp(), async base => {
      const url = new URL(`${base}/api/csp-report`);
      const result = await new Promise<{ status: number; body: string }>(
        (resolve, reject) => {
          const client = request(
            url,
            { method: "POST", headers: { "content-type": "application/json" } },
            res => {
              let body = "";
              res.setEncoding("utf8");
              res.on("data", chunk => {
                body += chunk;
              });
              res.on("end", () => resolve({ status: res.statusCode!, body }));
            }
          );
          client.on("error", reject);
          client.write('{"csp-report":{"sample":"');
          client.end("x".repeat(CSP_REPORT_LIMITS.bodyBytes) + '"}}');
        }
      );
      expect(result.status).toBe(413);
      expect(JSON.parse(result.body)).toEqual({
        error: "Request body is too large",
      });
    });
    expect(warn).not.toHaveBeenCalled();
  });

  it("rejects compressed reports without inflating or logging", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await withServer(reportApp(), async base => {
      const response = await fetch(`${base}/api/csp-report`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-encoding": "gzip",
        },
        body: "not compressed",
      });
      expect(response.status).toBe(415);
      expect(await response.json()).toEqual({
        error: "Unsupported request encoding",
      });
    });
    expect(warn).not.toHaveBeenCalled();
  });

  it("bounds total logged records per peer, not just requests, and reclaims expired budgets", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    let clock = 1_000;
    await withServer(reportApp({ now: () => clock }), async base => {
      for (let i = 0; i < 6; i++)
        expect((await post(base, batch(10))).status).toBe(204);
      expect((await post(base, batch(1))).status).toBe(429);
      expect(warnings(warn).flatMap(reportsIn)).toHaveLength(
        CSP_REPORT_LIMITS.peerRecords
      );
      clock += CSP_REPORT_LIMITS.windowMs;
      expect((await post(base, batch(1))).status).toBe(204);
    });
  });

  it("bounds total logged records across multiple real socket peers", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await withServer(reportApp(), async base => {
      for (let peer = 2; peer < 12; peer++) {
        for (let delivery = 0; delivery < 6; delivery++)
          expect(await postFrom(base, `127.0.0.${peer}`, batch(10))).toBe(204);
      }
      expect(await postFrom(base, "127.0.0.12", batch(1))).toBe(429);
    });
    expect(warnings(warn).flatMap(reportsIn)).toHaveLength(
      CSP_REPORT_LIMITS.processRecords
    );
  });

  it("bounds aggregate encoded log bytes before peer or process record quotas are reached", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fields = [
      "document-uri",
      "referrer",
      "violated-directive",
      "effective-directive",
      "original-policy",
      "disposition",
      "blocked-uri",
      "source-file",
      "sample",
      "url",
      "user_agent",
      "documentURL",
      "blockedURL",
      "effectiveDirective",
      "sourceFile",
    ];
    const report = Object.fromEntries(
      fields.map(field => [field, "a".repeat(200)])
    );
    await withServer(reportApp(), async base => {
      const statuses: number[] = [];
      for (let peer = 2; peer <= 15; peer++) {
        for (let delivery = 0; delivery < 5; delivery++)
          statuses.push(
            await postFrom(base, `127.0.0.${peer}`, batch(2, report))
          );
      }
      expect(statuses).toContain(429);
      // A fresh socket's same-size batch also fails: it is the process byte bound,
      // not an individual peer's exhausted budget or record quota.
      expect(await postFrom(base, "127.0.0.16", batch(2, report))).toBe(429);
    });
    const lines = warnings(warn);
    expect(lines.flatMap(reportsIn).length).toBeLessThan(
      CSP_REPORT_LIMITS.processRecords
    );
    expect(
      lines.reduce((sum, line) => sum + Buffer.byteLength(line + "\n"), 0)
    ).toBeLessThanOrEqual(CSP_REPORT_LIMITS.processLogBytes);
  });

  it("bounds encoded per-request and per-peer bytes including framing and newline", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fields = [
      "document-uri",
      "referrer",
      "violated-directive",
      "effective-directive",
      "original-policy",
      "disposition",
      "blocked-uri",
      "source-file",
      "sample",
      "url",
      "user_agent",
      "documentURL",
      "blockedURL",
      "effectiveDirective",
      "sourceFile",
    ];
    const report = Object.fromEntries(
      fields.map(field => [field, "a".repeat(200)])
    );
    await withServer(reportApp(), async base => {
      // Three richly populated records fit the body parser but not log bytes.
      expect(Buffer.byteLength(JSON.stringify(batch(3, report)))).toBeLessThan(
        CSP_REPORT_LIMITS.bodyBytes
      );
      expect((await post(base, batch(3, report))).status).toBe(413);
      expect(warn).not.toHaveBeenCalled();
      const statuses: number[] = [];
      for (let i = 0; i < 8; i++)
        statuses.push((await post(base, batch(2, report))).status);
      expect(statuses).toContain(204);
      expect(statuses).toContain(429);
    });
    const lines = warnings(warn);
    expect(
      lines.every(
        line =>
          Buffer.byteLength(line + "\n") <= CSP_REPORT_LIMITS.requestLogBytes
      )
    ).toBe(true);
    expect(
      lines.reduce((sum, line) => sum + Buffer.byteLength(line + "\n"), 0)
    ).toBeLessThanOrEqual(CSP_REPORT_LIMITS.peerLogBytes);
  });

  it("charges malformed bodies before parsing, so flooded errors become 429 not parser work", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await withServer(reportApp(), async base => {
      for (let i = 0; i < CSP_REPORT_LIMITS.peerRequests; i++) {
        const response = await fetch(`${base}/api/csp-report`, {
          method: "POST",
          headers: { "content-type": "application/csp-report" },
          body: "not-json",
        });
        expect(response.status).toBe(400);
      }
      const response = await post(base, batch(1));
      expect(response.status).toBe(429);
      expect(response.headers.get("cache-control")).toBe("no-store");
    });
    expect(warn).not.toHaveBeenCalled();
  });

  it("bounds incomplete parsing work and recovers capacity after disconnect", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    let seen = 0;
    const app = express();
    app.use((_req, _res, next) => {
      seen++;
      next();
    });
    registerCspReportRoute(app);
    await withServer(app, async base => {
      const clients = Array.from(
        { length: CSP_REPORT_LIMITS.concurrent },
        () => {
          const client = request(new URL(`${base}/api/csp-report`), {
            method: "POST",
            headers: { "content-type": "application/csp-report" },
          });
          client.on("error", () => undefined);
          client.flushHeaders();
          return client;
        }
      );
      try {
        await vi.waitFor(() => expect(seen).toBe(CSP_REPORT_LIMITS.concurrent));
        expect((await post(base, batch(1))).status).toBe(429);
      } finally {
        clients.forEach(client => client.destroy());
      }
      await vi.waitFor(async () =>
        expect((await post(base, batch(1))).status).toBe(204)
      );
    });
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("charges a delayed body's output to the current logging window", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    let clock = 1_000;
    let seen = 0;
    const app = express();
    app.use((_req, _res, next) => {
      seen++;
      next();
    });
    registerCspReportRoute(app, { now: () => clock });
    await withServer(app, async base => {
      let client: ReturnType<typeof request> | undefined;
      const delayed = new Promise<number>((resolve, reject) => {
        client = request(
          new URL(`${base}/api/csp-report`),
          {
            method: "POST",
            headers: { "content-type": "application/csp-report" },
          },
          res => {
            res.resume();
            res.on("end", () => resolve(res.statusCode!));
          }
        );
        client.on("error", reject);
        client.write('{"csp-report":');
      });
      try {
        await vi.waitFor(() => expect(seen).toBe(1));
        clock += CSP_REPORT_LIMITS.windowMs;
        for (let i = 0; i < 6; i++)
          expect((await post(base, batch(10))).status).toBe(204);
        client?.end('{"sample":"delayed"}}');
        expect(await delayed).toBe(429);
      } finally {
        client?.destroy();
      }
    });
    expect(warnings(warn).flatMap(reportsIn)).toHaveLength(
      CSP_REPORT_LIMITS.peerRecords
    );
  });

  it("uses the small parser in the actual configured application", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { createConfiguredApp } = await import("./app");
    await withServer(createConfiguredApp(), async base => {
      const response = await post(base, {
        "csp-report": { sample: "x".repeat(CSP_REPORT_LIMITS.bodyBytes) },
      });
      expect(response.status).toBe(413);
      expect(
        (await post(base, { "csp-report": { sample: "normal" } })).status
      ).toBe(204);
    });
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
