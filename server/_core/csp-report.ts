// Author: Grok
import express, {
  type Express,
  type Request,
  type RequestHandler,
  type Response,
} from "express";
import { canonicalIPAddress } from "./rate-limit";
import { rejectInvalidBody } from "./request-body";

/** All budgets are process-local; public edge/fleet controls remain required. */
export const CSP_REPORT_LIMITS = {
  bodyBytes: 16 * 1_024,
  batchRecords: 10,
  requestLogBytes: 8 * 1_024,
  peerRequests: 60,
  peerRecords: 60,
  peerLogBytes: 32 * 1_024,
  processRequests: 600,
  processRecords: 600,
  processLogBytes: 256 * 1_024,
  trackedPeers: 1_024,
  concurrent: 4,
  windowMs: 60_000,
} as const;

type WindowBudget = {
  expiresAt: number;
  requests: number;
  records: number;
  bytes: number;
};

/**
 * Unauthenticated browser diagnostics, not the administrative audit trail.
 * Register BEFORE the generic parser. Admission, parser, record and encoded
 * byte budgets independently bound public work. No periodic timers are needed.
 */
export function registerCspReportRoute(
  app: Express,
  options: { now?: () => number } = {}
): void {
  const now = options.now ?? Date.now;
  const peers = new Map<string, WindowBudget>();
  const admitted = new WeakMap<object, string>();
  let aggregate: WindowBudget | undefined;
  let active = 0;
  const freshWindow = (at: number): WindowBudget => ({
    expiresAt: at + CSP_REPORT_LIMITS.windowMs,
    requests: 0,
    records: 0,
    bytes: 0,
  });
  const admission: RequestHandler = (req, res, next) => {
    res.set("Cache-Control", "no-store");
    const at = now();
    for (const [key, window] of peers) {
      if (window.expiresAt <= at) peers.delete(key);
    }
    if (!aggregate || aggregate.expiresAt <= at) aggregate = freshWindow(at);
    const key = canonicalIPAddress(req.socket.remoteAddress) ?? "unknown";
    let peer = peers.get(key);
    if (
      active >= CSP_REPORT_LIMITS.concurrent ||
      (!peer && peers.size >= CSP_REPORT_LIMITS.trackedPeers) ||
      aggregate.requests >= CSP_REPORT_LIMITS.processRequests ||
      (peer && peer.requests >= CSP_REPORT_LIMITS.peerRequests)
    ) {
      res.set("Retry-After", "60").status(429).end();
      return;
    }
    if (!peer) {
      peer = freshWindow(at);
      peers.set(key, peer);
    }
    peer.requests++;
    aggregate.requests++;
    // Charge malformed/oversized deliveries too, before any decoding work.
    const length = req.get("content-length");
    if (length && Number(length) > CSP_REPORT_LIMITS.bodyBytes) {
      res.status(413).json({ error: "Request body is too large" });
      return;
    }
    admitted.set(req, key);
    active++;
    let released = false;
    const release = () => {
      if (!released) {
        released = true;
        active--;
      }
    };
    res.once("finish", release);
    res.once("close", release);
    res.once("error", release);
    req.once("aborted", release);
    next();
  };

  app.post(
    "/api/csp-report",
    admission,
    express.json({
      limit: CSP_REPORT_LIMITS.bodyBytes,
      inflate: false,
      type: [
        "application/json",
        "application/csp-report",
        "application/reports+json",
      ],
    }),
    (req: Request, res: Response) => {
      const violations = reportBodies(req.body);
      if (violations === "oversized") {
        res.status(413).json({ error: "Request body is too large" });
        return;
      }
      if (!violations) {
        res.status(400).json({ error: "Invalid request body" });
        return;
      }
      if (!violations.length) {
        res.status(204).end();
        return;
      }
      // One JSON-framed warning, not one warning per attacker-controlled record.
      // JSON escapes CR/LF/C0; additionally escape DEL/C1 and Unicode separators.
      const line =
        `CSP-REPORT ${JSON.stringify({ reports: violations.map(sanitizeReport) })}`.replace(
          /[\u007f-\u009f\u2028\u2029]/g,
          value => `\\u${value.charCodeAt(0).toString(16).padStart(4, "0")}`
        );
      const bytes = Buffer.byteLength(line + "\n", "utf8");
      if (bytes > CSP_REPORT_LIMITS.requestLogBytes) {
        res.status(413).json({ error: "Request body is too large" });
        return;
      }
      // A slow body may finish after its admission window expired. Logging
      // must charge the window at emission, not retain a spendable old budget.
      const at = now();
      for (const [key, window] of peers) {
        if (window.expiresAt <= at) peers.delete(key);
      }
      if (!aggregate || aggregate.expiresAt <= at) aggregate = freshWindow(at);
      const key = admitted.get(req)!;
      let peer = peers.get(key);
      if (!peer) {
        if (peers.size >= CSP_REPORT_LIMITS.trackedPeers) {
          res.set("Retry-After", "60").status(429).end();
          return;
        }
        peer = freshWindow(at);
        peers.set(key, peer);
      }
      const budgets = { peer, process: aggregate };
      if (
        budgets.peer.records + violations.length >
          CSP_REPORT_LIMITS.peerRecords ||
        budgets.peer.bytes + bytes > CSP_REPORT_LIMITS.peerLogBytes ||
        budgets.process.records + violations.length >
          CSP_REPORT_LIMITS.processRecords ||
        budgets.process.bytes + bytes > CSP_REPORT_LIMITS.processLogBytes
      ) {
        res.set("Retry-After", "60").status(429).end();
        return;
      }
      for (const budget of [budgets.peer, budgets.process]) {
        budget.records += violations.length;
        budget.bytes += bytes;
      }
      console.warn(line);
      res.status(204).end();
    },
    rejectInvalidBody
  );
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function reportBodies(
  payload: unknown
): Record<string, unknown>[] | "oversized" | undefined {
  if (record(payload) && Object.hasOwn(payload, "csp-report"))
    return record(payload["csp-report"]) ? [payload["csp-report"]] : undefined;
  const batch = Array.isArray(payload)
    ? payload
    : record(payload)
      ? payload.body
      : undefined;
  if (!Array.isArray(batch)) return undefined;
  if (batch.length > CSP_REPORT_LIMITS.batchRecords) return "oversized";
  const reports: Record<string, unknown>[] = [];
  for (const item of batch) {
    if (!record(item)) return undefined;
    // Reporting API may batch other report types to a shared endpoint.
    if (item.type !== undefined && item.type !== "csp-violation") continue;
    if (!record(item.body)) return undefined;
    reports.push(item.body);
  }
  return reports;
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
  // Reporting API CSPViolationReportBody uses camelCase field names.
  "documentURL",
  "blockedURL",
  "effectiveDirective",
  "originalPolicy",
  "sourceFile",
  "statusCode",
  "lineNumber",
  "columnNumber",
] as const;

/** Never recursively stringify nested untrusted objects or echo unknown keys. */
function sanitizeReport(
  report: Record<string, unknown>
): Record<string, string | number | boolean> {
  const fields: Record<string, string | number | boolean> = {};
  for (const field of REPORT_FIELDS_ALLOWLIST) {
    const value = report[field];
    if (typeof value === "string") fields[field] = value.slice(0, 256);
    else if (
      typeof value === "boolean" ||
      (typeof value === "number" && Number.isFinite(value))
    )
      fields[field] = value;
  }
  return fields;
}
