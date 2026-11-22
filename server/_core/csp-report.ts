import express, {
  type Express,
  type Request,
  type RequestHandler,
} from "express";

/**
 * In-memory violation reporting budget. The endpoint is unauthenticated by
 * nature (browsers post reports cross-origin), so the handler both caps the
 * volume of log output an attacker can force and redacts URL detail: only
 * origins are recorded because document and blocked URLs can carry session
 * or user identifiers in their paths and query strings.
 */

const MAX_LOGGED_REPORTS_PER_WINDOW = 20;
const WINDOW_MS = 60 * 60 * 1000;
const MAX_ORIGIN_LENGTH = 256;

export type CspReportEvent = {
  directive: string;
  blockedOrigin: string | null;
  documentOrigin: string | null;
  disposition: string;
};

export type CspReportLogger = (event: CspReportEvent) => void;

export type CspReportBudget = {
  accept(): boolean;
};

export function createCspReportBudget(
  now: () => number = Date.now
): CspReportBudget {
  let windowStart = now();
  let logged = 0;
  return {
    accept() {
      const at = now();
      if (at - windowStart >= WINDOW_MS) {
        windowStart = at;
        logged = 0;
      }
      if (logged >= MAX_LOGGED_REPORTS_PER_WINDOW) return false;
      logged += 1;
      return true;
    },
  };
}

/** Redacts a report URL down to its origin; anything unparseable becomes null. */
function originOf(value: unknown): string | null {
  if (typeof value !== "string" || value === "") return null;
  if (value === "self") return "self";
  try {
    const origin = new URL(value).origin;
    return origin.slice(0, MAX_ORIGIN_LENGTH);
  } catch {
    return null;
  }
}

function truncated(value: unknown, max: number): string | null {
  if (typeof value !== "string" || value === "") return null;
  return value.length <= max ? value : value.slice(0, max);
}

function eventFromReport(report: unknown): CspReportEvent | null {
  if (!report || typeof report !== "object") return null;
  const record = report as Record<string, unknown>;
  // Legacy application/json shape nests under "csp-report"; the newer
  // Reporting API (application/reports+json) nests under "body".
  const body =
    typeof record["csp-report"] === "object" && record["csp-report"] !== null
      ? (record["csp-report"] as Record<string, unknown>)
      : typeof record["body"] === "object" && record["body"] !== null
        ? (record["body"] as Record<string, unknown>)
        : record;
  const directive = truncated(
    body["effectiveDirective"] ?? body["directive"],
    128
  );
  const blockedOrigin = originOf(body["blockedURL"] ?? body["blocked-uri"]);
  const documentOrigin = originOf(body["documentURL"] ?? body["document-uri"]);
  const disposition =
    truncated(body["disposition"] ?? "enforce", 32) ?? "enforce";
  if (!directive && !blockedOrigin && !documentOrigin) return null;
  return {
    directive: directive ?? "unknown",
    blockedOrigin,
    documentOrigin,
    disposition,
  };
}

export function createCspReportHandler(options?: {
  budget?: CspReportBudget;
  log?: CspReportLogger;
}): RequestHandler {
  const budget = options?.budget ?? createCspReportBudget();
  const log =
    options?.log ??
    (event =>
      console.warn("Circles admin CSP violation:", JSON.stringify(event)));
  return (req: Request, res, next) => {
    if (req.method !== "POST") {
      next();
      return;
    }
    const reports: unknown[] = Array.isArray(req.body)
      ? req.body
      : req.body
        ? [req.body]
        : [];
    let emitted = 0;
    for (const report of reports) {
      const event = eventFromReport(report);
      if (!event) continue;
      if (budget.accept()) log(event);
      emitted += 1;
    }
    // The Reporting API treats non-2xx as "retry later", so malformed or
    // over-budget input still gets 204 to avoid report storms.
    res.status(204).set("Cache-Control", "no-store").end();
    void emitted;
  };
}

export function registerCspReportRoute(app: Express): void {
  // The global JSON middleware only accepts application/json; the Reporting
  // API posts application/reports+json, so parse both at this route with a
  // tighter limit than the global 1mb budget for unauthenticated input.
  app.post(
    "/api/csp-report",
    express.json({
      type: ["application/json", "application/reports+json"],
      limit: "64kb",
      inflate: false,
    }),
    createCspReportHandler()
  );
  // Anything else on the path 404s via the shared /api fallback.
}
