import type { AuditEntry } from "@shared/admin";

/** A review interval is always UTC, start-inclusive and end-exclusive. */
export const AUDIT_EXPORT_MAX_DAYS = 366;
export const AUDIT_EXPORT_MAX_ROWS = 1_000;
export const AUDIT_EXPORT_CHUNK_SIZE = 100;
export const AUDIT_EXPORT_MAX_CHUNKS = Math.ceil(
  AUDIT_EXPORT_MAX_ROWS / AUDIT_EXPORT_CHUNK_SIZE
);
export const AUDIT_EXPORT_MAX_ACTION_LENGTH = 64;

/**
 * POST body for `/api/admin/audit/export`.
 *
 * `start` and `end` must be canonical UTC ISO timestamps. The interval is
 * `[start, end)`, keeping a review period explicit and avoiding local-time
 * ambiguity. `cap` is mandatory and bounds all cursor-linked chunks together.
 */
export interface AuditExportRequest {
  start: string;
  end: string;
  action?: string;
  cap: number;
  cursor?: string;
}

/**
 * A bounded export chunk. `nextCursor` is opaque, scope-bound continuation
 * state; it is absent once the requested cap is reached or the interval ends.
 */
export interface AuditExportResponse {
  entries: AuditEntry[];
  nextCursor: string | null;
  cap: number;
  /** True only when the explicit cap omitted additional matching entries. */
  truncated: boolean;
  /** UTC database transaction time used to hold every cursor chunk stable. */
  asOf: string;
}
