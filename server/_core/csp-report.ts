import { type Express, type Request, type Response } from "express";

/**
 * CSP violation reporting endpoint.
 *
 * Browsers POST violation reports here when a directive in the content
 * security policy blocks something. The policy is strict, so a report means
 * one of two things: someone attempted a bypass, or the data contract drifted
 * from the policy. Both deserve a durable log line; neither is silently
 * absorbable. The endpoint never mutates anything and requires no session:
 * browser report delivery is unauthenticated by design, so the only defense
 * needed is a bound on log volume.
 */
const MAX_REPORTS_PER_MINUTE_PER_ADDRESS = 60;

type CspReportBody = {
  "csp-report"?: Record<string, unknown>;
  // Report-TO delivery wraps violations in an array of report objects.
  body?: Array<{ type?: string; body?: Record<string, unknown> }>;
};

export function registerCspReportRoute(app: Express): void {
  const recentCounts = new Map<
    string,
    { windowStart: number; count: number }
  >();

  const allowedByRateLimit = (address: string, now: number): boolean => {
    const entry = recentCounts.get(address);
    if (!entry || now - entry.windowStart >= 60_000) {
      recentCounts.set(address, { windowStart: now, count: 1 });
      return true;
    }
    entry.count += 1;
    return entry.count <= MAX_REPORTS_PER_MINUTE_PER_ADDRESS;
  };

  // Bounded state: entries older than the window are dropped on each sweep.
  setInterval(() => {
    const now = Date.now();
    for (const [address, entry] of recentCounts) {
      if (now - entry.windowStart >= 120_000) recentCounts.delete(address);
    }
  }, 120_000).unref();

  app.post("/api/csp-report", (req: Request, res: Response) => {
    const address =
      typeof req.socket.remoteAddress === "string"
        ? req.socket.remoteAddress
        : "unknown";
    if (!allowedByRateLimit(address, Date.now())) {
      res.status(429).set("Cache-Control", "no-store").end();
      return;
    }

    const payload = req.body as
      | CspReportBody
      | CspReportBody["body"]
      | undefined;
    const violations: string[] = [];
    // Report-TO delivers a top-level array of report objects; report-uri
    // delivers a single object keyed by "csp-report".
    const reportToBatch = Array.isArray(payload) ? payload : payload?.body;
    if (payload && !Array.isArray(payload) && payload["csp-report"]) {
      violations.push(sanitizeReport(payload["csp-report"]));
    }
    for (const report of Array.isArray(reportToBatch) ? reportToBatch : []) {
      if (report?.body) violations.push(sanitizeReport(report.body));
    }

    for (const violation of violations) {
      console.warn(`CSP-REPORT ${violation}`);
    }
    // 204 regardless of parse outcome: a malformed report must not teach an
    // attacker anything, and the browser retries nothing on 204.
    res.status(204).set("Cache-Control", "no-store").end();
  });
}

const REPORT_FIELDS_ALLOWLIST = [
  "document-uri",
  "referrer",
  "violated-directive",
  "effective-directive",
  "original-policy",
  "disposition",
  "blocked-uri",
  "status-code",
  "source-file",
  "line-number",
  "column-number",
  "sample",
  "type",
  "url",
  "user_agent",
] as const;

/**
 * Logs only a fixed set of stringifiable fields with bounded length. Report
 * bodies are attacker-influenceable (the blocked URI can be arbitrary), so
 * free-form content never reaches the log line unbounded.
 */
function sanitizeReport(report: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const field of REPORT_FIELDS_ALLOWLIST) {
    const value = report[field];
    if (value === undefined || value === null) continue;
    const text = typeof value === "string" ? value : JSON.stringify(value);
    if (!text) continue;
    parts.push(`${field}=${text.slice(0, 256)}`);
  }
  return parts.join(" ") || "unparseable-report";
}
