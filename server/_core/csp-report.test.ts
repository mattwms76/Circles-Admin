import { createServer, request } from "node:http";
import express, { type Express, type Request, type Response } from "express";
import { afterEach, describe, expect, it, vi } from "vitest";
import { contentSecurityPolicy } from "./http-security";
import { registerCspReportRoute } from "./csp-report";

let server: ReturnType<typeof createServer> | null = null;

function listen(app: Express): Promise<string> {
  return new Promise(resolve => {
    server = createServer(app);
    server.listen(0, "127.0.0.1", () => {
      const address = server!.address();
      resolve(`http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`);
    });
  });
}

afterEach(() => {
  server?.close();
  server = null;
  vi.restoreAllMocks();
});

function post(url: string, path: string, body: string, type: string) {
  return new Promise<{ status: number }>(resolve => {
    const parsed = new URL(url);
    const req = request(
      {
        host: parsed.hostname,
        port: parsed.port,
        path,
        method: "POST",
        headers: { "content-type": type, "content-length": Buffer.byteLength(body) },
      },
      res => {
        res.resume();
        res.on("end", () => resolve({ status: res.statusCode ?? 0 }));
      }
    );
    req.end(body);
  });
}

describe("CSP violation report endpoint", () => {
  it("accepts a well-formed csp-report and responds 204", async () => {
    const app = express();
    registerCspReportRoute(app);
    const url = await listen(app);
    const result = await post(
      url,
      "/api/csp-report",
      JSON.stringify({
        "csp-report": {
          "violated-directive": "img-src",
          "blocked-uri": "https://evil.example/px.gif",
          disposition: "block",
        },
      }),
      "application/csp-report"
    );
    expect(result.status).toBe(204);
  });

  it("never exposes parse failures to the caller (4xx, not 5xx)", async () => {
    const app = express();
    registerCspReportRoute(app);
    const url = await listen(app);
    const result = await post(url, "/api/csp-report", "not-json", "application/csp-report");
    expect(result.status).toBeLessThan(500);
  });

  it("rejects oversized report bodies", async () => {
    const app = express();
    registerCspReportRoute(app);
    const url = await listen(app);
    const result = await post(
      url,
      "/api/csp-report",
      JSON.stringify({ "csp-report": { filler: "x".repeat(20 * 1024) } }),
      "application/csp-report"
    );
    expect([413, 400]).toContain(result.status);
  });

  it("warns with a redacted summary for a valid report", async () => {
    const app = express();
    registerCspReportRoute(app);
    const url = await listen(app);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await post(
      url,
      "/api/csp-report",
      JSON.stringify({
        "csp-report": {
          "violated-directive": "img-src",
          "document-uri": "https://admin.example/?secret=leakme",
          "blocked-uri": "https://evil.example/px.gif",
        },
      }),
      "application/csp-report"
    );
    expect(warn).toHaveBeenCalledTimes(1);
    const line = String(warn.mock.calls[0]?.join(" "));
    expect(line).toContain("img-src");
    expect(line).not.toContain("leakme");
  });

  it("includes report-uri in the CSP policy", () => {
    expect(contentSecurityPolicy("nonce")).toContain("report-uri /api/csp-report");
  });
});
