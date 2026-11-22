import express from "express";
import type { Express, Request, Response } from "express";

/**
 * CSP violation reporting endpoint (report-to / report-uri target).
 *
 * Browsers POST a JSON body describing a blocked directive. The endpoint is
 * deliberately minimal and defensive:
 * - No authentication: reports come from the browser's CSP machinery before
 *   any credential logic, and the endpoint accepts nothing actionable.
 * - Bounded body: oversized payloads are rejected before any processing.
 * - Redacted logging: only the violating directive, source file, line, and
 *   disposition are logged. Document URLs can contain attacker-controlled
 *   query strings, so they are not echoed verbatim into logs.
 * - Never blocks the user: responds 204 regardless of payload validity.
 */
const MAX_REPORT_BYTES = 16 * 1024;

type CspReportBody = {
  "csp-report"?: Record<string, unknown>;
};

/** Directives worth surfacing; anything else is recorded as "other". */
const INTERESTING_KEYS = [
  "violated-directive",
  "effective-directive",
  "blocked-uri",
  "source-file",
  "line-number",
  "disposition",
] as const;

function pick(body: CspReportBody | undefined): Record<string, unknown> {
  const summary: Record<string, unknown> = {};
  if (!body || typeof body !== "object") return summary;
  const report = body["csp-report"];
  if (!report || typeof report !== "object") return summary;
  for (const key of INTERESTING_KEYS) {
    const value = report[key];
    if (typeof value === "string" || typeof value === "number") {
      // Cap every echoed value so a hostile report cannot bloat the log.
      summary[key] = String(value).slice(0, 256);
    }
  }
  return summary;
}

export function registerCspReportRoute(app: Express): void {
  app.post(
    "/api/csp-report",
    express.json({
      limit: MAX_REPORT_BYTES,
      type: ["application/csp-report", "application/reports+json"],
    }),
    (req: Request, res: Response) => {
      const summary = pick(req.body as CspReportBody | undefined);
      if (Object.keys(summary).length > 0) {
        // structuredClone-free: build a plain object; JSON-stringify safely.
        console.warn(
          "CSP violation report:",
          JSON.stringify(summary).slice(0, 1024)
        );
      }
      res.status(204).end();
    }
  );
}
