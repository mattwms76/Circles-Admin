// Author: Grok
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { AuditEntry, AdminRole } from "@shared/admin";
import {
  AUDIT_EXPORT_CHUNK_SIZE,
  AUDIT_EXPORT_MAX_ACTION_LENGTH,
  AUDIT_EXPORT_MAX_DAYS,
  AUDIT_EXPORT_MAX_ROWS,
  type AuditExportRequest,
  type AuditExportResponse,
} from "@shared/enhancements/audit-export";
import {
  enhancementTransaction,
  requireEnhancementActor,
} from "./enhancement-auth";
import { AdminServiceError } from "./service";
import { deriveCursorKey } from "./cursor-key";
import type {
  AdminIdentity,
  AdminQueryClient,
  AdminTransactionalPool,
} from "./types";

const UTC_MILLISECONDS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const UTC_MICROSECONDS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const UTC_CURSOR_TIMESTAMP =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.(?:\d{3}|\d{6})Z$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_CURSOR_LENGTH = 1_024;

type AuditExportCursor = {
  version: 1;
  start: string;
  end: string;
  action: string | null;
  cap: number;
  asOf: string;
  createdAt: string;
  id: string;
  remaining: number;
};

type ParsedAuditExportInput = Omit<AuditExportRequest, "cursor"> & {
  cursor?: string;
};

type AuditRow = Record<string, unknown>;

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function isCanonicalUtc(value: string, pattern: RegExp): boolean {
  if (!pattern.test(value)) return false;
  const millisecondText = value.replace(/(\.\d{3})\d{3}Z$/, "$1Z");
  const parsed = new Date(millisecondText);
  return (
    !Number.isNaN(parsed.getTime()) && parsed.toISOString() === millisecondText
  );
}

function invalid(message: string): never {
  throw new AdminServiceError(400, message);
}

function canonicalUtc(value: unknown, field: "start" | "end"): string {
  if (typeof value !== "string" || !UTC_MILLISECONDS.test(value))
    return invalid(`${field} must be a UTC ISO timestamp`);
  if (!isCanonicalUtc(value, UTC_MILLISECONDS))
    return invalid(`${field} must be a valid UTC ISO timestamp`);
  return value;
}

/**
 * PostgreSQL emits this six-digit text for transaction bounds and audit rows.
 * Validate its calendar portion with a millisecond prefix, but return the
 * original string so no JavaScript Date conversion can round the microseconds.
 */
function canonicalDatabaseUtc(value: unknown, label: string): string {
  if (typeof value !== "string" || !isCanonicalUtc(value, UTC_MICROSECONDS)) {
    throw new AdminServiceError(503, `Audit export ${label} was unavailable`);
  }
  return value;
}

/** Accept already-issued three-digit cursors without changing their bound. */
function canonicalCursorUtc(value: unknown): string {
  if (typeof value !== "string" || !isCanonicalUtc(value, UTC_CURSOR_TIMESTAMP))
    return invalidCursor();
  return value;
}

function actionFilter(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string")
    return invalid("action must be plain text when provided");
  const normalized = value.trim();
  if (!normalized) return undefined;
  if (Array.from(normalized).length > AUDIT_EXPORT_MAX_ACTION_LENGTH)
    return invalid(
      `action must be at most ${AUDIT_EXPORT_MAX_ACTION_LENGTH} characters`
    );
  return normalized;
}

function explicitCap(value: unknown): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 1 ||
    value > AUDIT_EXPORT_MAX_ROWS
  ) {
    return invalid(`cap must be an integer from 1 to ${AUDIT_EXPORT_MAX_ROWS}`);
  }
  return value;
}

/** Validates only data that may be supplied in the JSON body. */
export function parseAuditExportInput(raw: unknown): ParsedAuditExportInput {
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    return invalid("Audit export request must be a JSON object");
  const body = raw as Record<string, unknown>;
  const allowed = new Set(["start", "end", "action", "cap", "cursor"]);
  if (Object.keys(body).some(key => !allowed.has(key)))
    return invalid("Audit export request contains an unsupported field");

  const start = canonicalUtc(body.start, "start");
  const end = canonicalUtc(body.end, "end");
  const span = new Date(end).getTime() - new Date(start).getTime();
  if (span <= 0) return invalid("end must be after start");
  if (span > AUDIT_EXPORT_MAX_DAYS * 86_400_000)
    return invalid(
      `Review periods may not exceed ${AUDIT_EXPORT_MAX_DAYS} days`
    );

  let cursor: string | undefined;
  if (body.cursor !== undefined) {
    if (
      typeof body.cursor !== "string" ||
      body.cursor.length < 1 ||
      body.cursor.length > MAX_CURSOR_LENGTH
    ) {
      return invalid("cursor is invalid");
    }
    cursor = body.cursor;
  }

  return {
    start,
    end,
    action: actionFilter(body.action),
    cap: explicitCap(body.cap),
    cursor,
  };
}

function cursorSignature(payload: string, actor: AdminIdentity): string {
  // The fingerprint alone is sha256(jti), which the holder can read from their
  // own JWT and use to forge a cursor carrying `remaining` past the row cap.
  return createHmac(
    "sha256",
    deriveCursorKey("audit-export", actor.sessionFingerprint)
  )
    .update(`circles-admin:audit-export:${payload}`)
    .digest("base64url");
}

function encodeCursor(cursor: AuditExportCursor, actor: AdminIdentity): string {
  const payload = Buffer.from(JSON.stringify(cursor), "utf8").toString(
    "base64url"
  );
  return `${payload}.${cursorSignature(payload, actor)}`;
}

function signatureMatches(
  payload: string,
  provided: string,
  actor: AdminIdentity
): boolean {
  const expected = Buffer.from(cursorSignature(payload, actor));
  const actual = Buffer.from(provided);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

function invalidCursor(): never {
  return invalid("cursor is invalid or does not match this audit export");
}

function decodeCursor(
  encoded: string,
  actor: AdminIdentity,
  input: ParsedAuditExportInput
): AuditExportCursor {
  const pieces = encoded.split(".");
  if (
    pieces.length !== 2 ||
    !/^[A-Za-z0-9_-]+$/.test(pieces[0]) ||
    !/^[A-Za-z0-9_-]+$/.test(pieces[1]) ||
    !signatureMatches(pieces[0], pieces[1], actor)
  ) {
    return invalidCursor();
  }

  let cursor: unknown;
  try {
    cursor = JSON.parse(Buffer.from(pieces[0], "base64url").toString("utf8"));
  } catch {
    return invalidCursor();
  }
  if (!cursor || typeof cursor !== "object" || Array.isArray(cursor))
    return invalidCursor();
  const value = cursor as Partial<AuditExportCursor>;
  const action = value.action === null ? null : actionFilter(value.action);
  if (action === undefined) return invalidCursor();
  if (
    value.version !== 1 ||
    typeof value.start !== "string" ||
    typeof value.end !== "string" ||
    typeof value.asOf !== "string" ||
    typeof value.createdAt !== "string" ||
    typeof value.id !== "string" ||
    typeof value.cap !== "number" ||
    typeof value.remaining !== "number" ||
    !Number.isSafeInteger(value.remaining) ||
    value.remaining < 1 ||
    value.remaining > value.cap ||
    !UUID.test(value.id)
  ) {
    return invalidCursor();
  }
  try {
    canonicalUtc(value.start, "start");
    canonicalUtc(value.end, "end");
    canonicalCursorUtc(value.asOf);
    canonicalCursorUtc(value.createdAt);
  } catch {
    return invalidCursor();
  }
  if (
    value.start !== input.start ||
    value.end !== input.end ||
    action !== (input.action ?? null) ||
    value.cap !== input.cap
  ) {
    return invalidCursor();
  }
  return {
    version: 1,
    start: value.start,
    end: value.end,
    action,
    cap: value.cap,
    asOf: value.asOf,
    createdAt: value.createdAt,
    id: value.id,
    remaining: value.remaining,
  };
}

function auditEntry(row: AuditRow): AuditEntry {
  return {
    id: text(row.id),
    actor: text(row.actor_name),
    actorRole: text(row.actor_role) as AdminRole,
    action: text(row.action),
    target: text(row.target_kind),
    targetId: text(row.target_id),
    note: text(row.note),
    createdAt: canonicalDatabaseUtc(row.created_at_utc, "timestamp"),
  };
}

function outcomeNote(count: number, cap: number, truncated: boolean): string {
  return `Review-period audit export returned ${count} entries (cap ${cap}; ${
    truncated ? "truncated" : "complete"
  }).`;
}

async function transactionAsOf(client: AdminQueryClient): Promise<string> {
  const result = await client.query<{ as_of: unknown }>(
    `SELECT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS as_of`
  );
  return canonicalDatabaseUtc(result.rows[0]?.as_of, "clock");
}

/**
 * Loads one fixed-size bounded export chunk and appends the immutable outcome
 * audit row before committing. The durable actor/session/role recheck and the
 * source read are in the same serializable transaction, so an audit failure
 * rolls the read transaction back instead of returning a successful export.
 */
export async function loadAuditExport(
  pool: AdminTransactionalPool,
  actor: AdminIdentity,
  rawInput: unknown
): Promise<AuditExportResponse> {
  const input = parseAuditExportInput(rawInput);
  return enhancementTransaction(pool, async client => {
    const current = await requireEnhancementActor(client, actor, true);
    if (current.role !== "owner" && current.role !== "admin") {
      throw new AdminServiceError(
        403,
        "Audit exports are restricted to owners and admins"
      );
    }

    const prior = input.cursor
      ? decodeCursor(input.cursor, actor, input)
      : null;
    const asOf = prior?.asOf ?? (await transactionAsOf(client));
    const remaining = prior?.remaining ?? input.cap;
    const pageSize = Math.min(AUDIT_EXPORT_CHUNK_SIZE, remaining);
    const auditRows = await client.query<AuditRow>(
      `SELECT a.id::text, a.actor_name, a.actor_role, a.action, a.target_kind,
          a.target_id, a.note,
          to_char(a.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at_utc,
          to_char(a.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_created_at
         FROM circles_admin.audit a
        WHERE a.created_at >= $1::timestamptz
          AND a.created_at < $2::timestamptz
          AND a.created_at < $3::timestamptz
          AND ($4::text IS NULL OR a.action = $4::text)
          AND (
            $5::timestamptz IS NULL
            OR a.created_at < $5::timestamptz
            OR (a.created_at = $5::timestamptz AND a.id < $6::uuid)
          )
        ORDER BY a.created_at DESC, a.id DESC
        LIMIT $7`,
      [
        input.start,
        input.end,
        asOf,
        input.action ?? null,
        prior?.createdAt ?? null,
        prior?.id ?? null,
        pageSize + 1,
      ]
    );
    const hasMore = auditRows.rows.length > pageSize;
    const entries = auditRows.rows.slice(0, pageSize).map(auditEntry);
    const remainingAfter = remaining - entries.length;
    const truncated = hasMore && remainingAfter === 0;
    const last = entries.at(-1);
    const nextCursor =
      hasMore && remainingAfter > 0 && last
        ? encodeCursor(
            {
              version: 1,
              start: input.start,
              end: input.end,
              action: input.action ?? null,
              cap: input.cap,
              asOf,
              createdAt: canonicalDatabaseUtc(
                auditRows.rows[entries.length - 1]?.cursor_created_at,
                "cursor timestamp"
              ),
              id: last.id,
              remaining: remainingAfter,
            },
            actor
          )
        : null;

    const outcomeId = randomUUID();
    await client.query(
      `INSERT INTO circles_admin.audit (
          id, actor_operator_id, actor_name, actor_role, request_id,
          action, target_kind, target_id, note
        ) VALUES ($1::uuid, $2::uuid, $3, $4, $5::uuid, $6, $7, $8, $9)`,
      [
        outcomeId,
        current.operatorId,
        current.name,
        current.role,
        outcomeId,
        "audit.export",
        "audit",
        "review-period",
        outcomeNote(entries.length, input.cap, truncated),
      ]
    );

    return { entries, nextCursor, cap: input.cap, truncated, asOf };
  });
}

function escapeCsvCell(value: string): string {
  // Neutralize spreadsheet formula triggers before quoting.
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

/**
 * Formats an audit export chunk as RFC 4180 CSV with formula-injection protection.
 */
export function formatAuditExportCsv(entries: readonly AuditEntry[]): string {
  const header = "id,createdAt,actor,actorRole,action,target,targetId,note";
  const lines = entries.map(entry =>
    [
      entry.id,
      entry.createdAt,
      entry.actor,
      entry.actorRole,
      entry.action,
      entry.target,
      entry.targetId,
      entry.note,
    ]
      .map(cell => escapeCsvCell(String(cell ?? "")))
      .join(",")
  );
  return [header, ...lines].join("\r\n") + "\r\n";
}

/**
 * Formats an audit export chunk as newline-delimited JSON (NDJSON) for streaming ingestion.
 */
export function formatAuditExportNdjson(response: AuditExportResponse): string {
  const lines = response.entries.map(entry => JSON.stringify(entry));
  lines.push(
    JSON.stringify({
      type: "meta",
      asOf: response.asOf,
      cap: response.cap,
      truncated: response.truncated,
      nextCursor: response.nextCursor,
    })
  );
  return lines.join("\n") + "\n";
}
