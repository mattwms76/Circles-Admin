// Author: Grok
import { codePointLength } from "../../shared/enhancements/saved-views";
import { createHmac, timingSafeEqual } from "node:crypto";
import { AdminServiceError } from "./service";
import { deriveCursorKey } from "./cursor-key";

/**
 * Stable server-side pagination cursors for the heaviest repeated-read source
 * tables (`users` and `posts`). The shape mirrors the audit-export cursor: an
 * opaque base64url JSON payload bound with an HMAC keyed by the requesting
 * actor's session fingerprint, so a cursor cannot be replayed by another
 * session, tampered with, or reused against different filters.
 */
export const DATA_CURSOR_MAX_LIMIT = 100;
export const DATA_CURSOR_TABLES = ["users", "posts"] as const;
export type DataCursorTable = (typeof DATA_CURSOR_TABLES)[number];

const MAX_CURSOR_LENGTH = 1_024;
const MAX_INT_ID = 2_147_483_647;
const MAX_QUERY_LENGTH = 128;
const UTC_MILLISECONDS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
/**
 * Source timestamps are microsecond precision. A three-digit anchor is what
 * `Date.toISOString()` produces; comparing that truncated form against a microsecond
 * column silently drops every row inside the anchor's millisecond. New cursors carry
 * the database's own six-digit rendering. Three-digit anchors already issued to a
 * browser stay valid.
 */
const UTC_MICROSECONDS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const UTC_CURSOR_TIMESTAMP =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}(?:\d{3})?Z$/;

export type DataCursorPayload = {
  version: 1;
  table: DataCursorTable;
  q: string;
  scope: number | null;
  limit: number;
  /** Keyset anchor of the last returned row. */
  anchorId: number;
  /** Posts order by createdAt DESC, id DESC; users anchor on id alone. */
  anchorCreatedAt: string | null;
};

export type DataCursorBinding = {
  table: DataCursorTable;
  q: string;
  scope: number | null;
  limit: number;
};

function invalid(): never {
  throw new AdminServiceError(
    400,
    "cursor is invalid or does not match this data page"
  );
}

function isCanonicalUtcMilliseconds(value: string): boolean {
  if (!UTC_MILLISECONDS.test(value)) return false;
  const parsed = new Date(value);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString() === value;
}

function cursorTable(value: unknown): DataCursorTable {
  if (value !== "users" && value !== "posts") return invalid();
  return value;
}

function cursorQuery(value: unknown): string {
  if (typeof value !== "string" || codePointLength(value) > MAX_QUERY_LENGTH)
    return invalid();
  return value;
}

function cursorScope(value: unknown): number | null {
  if (value === null) return null;
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 1 ||
    value > MAX_INT_ID
  ) {
    return invalid();
  }
  return value;
}

function cursorLimit(value: unknown): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 1 ||
    value > DATA_CURSOR_MAX_LIMIT
  ) {
    return invalid();
  }
  return value;
}

function cursorAnchorId(value: unknown): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 1 ||
    value > MAX_INT_ID
  ) {
    return invalid();
  }
  return value;
}

export function isDataCursorTimestamp(value: unknown): value is string {
  return typeof value === "string" && UTC_CURSOR_TIMESTAMP.test(value);
}

/**
 * Validates an anchor in either admitted rendering. A microsecond anchor cannot be
 * reproduced by Date, so it is checked structurally and its millisecond prefix is
 * verified through Date.
 */
function isCanonicalUtcAnchor(value: string): boolean {
  if (UTC_MILLISECONDS.test(value)) return isCanonicalUtcMilliseconds(value);
  if (!UTC_MICROSECONDS.test(value)) return false;
  const milliseconds = `${value.slice(0, 23)}Z`;
  const parsed = new Date(milliseconds);
  return (
    !Number.isNaN(parsed.getTime()) && parsed.toISOString() === milliseconds
  );
}

function cursorAnchorCreatedAt(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string" || !isCanonicalUtcAnchor(value)) {
    return invalid();
  }
  return value;
}

function cursorSignature(payload: string, sessionFingerprint: string): string {
  // Keyed on a server-only derivation, not the fingerprint itself: the
  // fingerprint is sha256(jti) and the jti travels in the holder's own JWT.
  return createHmac("sha256", deriveCursorKey("data-page", sessionFingerprint))
    .update(`circles-admin:data-page:${payload}`)
    .digest("base64url");
}

export function encodeDataCursor(
  payload: DataCursorPayload,
  sessionFingerprint: string
): string {
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url"
  );
  return `${encoded}.${cursorSignature(encoded, sessionFingerprint)}`;
}

function signatureMatches(
  payload: string,
  provided: string,
  sessionFingerprint: string
): boolean {
  const expected = Buffer.from(cursorSignature(payload, sessionFingerprint));
  const actual = Buffer.from(provided);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function decodeDataCursor(
  encoded: string,
  sessionFingerprint: string
): DataCursorPayload {
  if (
    typeof encoded !== "string" ||
    encoded.length < 1 ||
    encoded.length > MAX_CURSOR_LENGTH
  ) {
    return invalid();
  }
  const pieces = encoded.split(".");
  if (
    pieces.length !== 2 ||
    !/^[A-Za-z0-9_-]+$/.test(pieces[0]!) ||
    !/^[A-Za-z0-9_-]+$/.test(pieces[1]!) ||
    !signatureMatches(pieces[0]!, pieces[1]!, sessionFingerprint)
  ) {
    return invalid();
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(pieces[0]!, "base64url").toString("utf8"));
  } catch {
    return invalid();
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return invalid();
  }
  const value = parsed as Partial<DataCursorPayload>;
  if (value.version !== 1) return invalid();
  return {
    version: 1,
    table: cursorTable(value.table),
    q: cursorQuery(value.q),
    scope: cursorScope(value.scope),
    limit: cursorLimit(value.limit),
    anchorId: cursorAnchorId(value.anchorId),
    anchorCreatedAt: cursorAnchorCreatedAt(value.anchorCreatedAt),
  };
}

/** Rejects a cursor that does not belong to the exact requested page filters. */
export function bindDataCursor(
  payload: DataCursorPayload,
  binding: DataCursorBinding
): DataCursorPayload {
  if (
    payload.table !== binding.table ||
    payload.q !== binding.q ||
    payload.scope !== binding.scope ||
    payload.limit !== binding.limit
  ) {
    return invalid();
  }
  if (
    (binding.table === "posts" && payload.anchorCreatedAt === null) ||
    (binding.table === "users" && payload.anchorCreatedAt !== null)
  ) {
    return invalid();
  }
  return payload;
}
