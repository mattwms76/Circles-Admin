// Author: Grok
import { createHash } from "node:crypto";
import type { AdminAction } from "@shared/admin";
import {
  AdminServiceError,
  executeAdminAction,
  actionFingerprint,
} from "./service";
import { updateReviewHandoff } from "./review-handoffs";
import type { AdminIdentity, AdminTransactionalPool } from "./types";

/**
 * Bulk actions, deliberately narrow.
 *
 * Only reversible moderation decisions are eligible: dismissing a report or
 * returning it to review changes a queue status, and both can be undone. Content
 * removal is not offered here at all: it cascades a source deletion with no
 * restore, and a single mis-click across fifty rows cannot be reasoned about.
 * One item at a time is the right ergonomics for an irreversible act.
 *
 * The batch is also honest about partial application. Every item gets its own
 * outcome, and the caller must show which rows were skipped and why, so an
 * operator never walks away believing fifty reports were handled when twelve
 * were.
 */

/** Upper bound on rows one request may touch. */
export const BULK_REPORT_LIMIT = 50;

/**
 * The reason shown for one failed item. Only our own service errors carry a numeric status and an
 * authored message. Anything else (a driver error, for instance) may hold SQL text or hostnames,
 * so it gets a fixed reason.
 */
export function itemFailureReason(error: unknown): string {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" && error instanceof Error
    ? error.message
    : "The item could not be updated.";
}

/**
 * Report states a bulk request may set. Only reversible moves: returning a report to review, or
 * dismissing it. Resolving a report with an action stays single-item, like content removal,
 * because a resolution closes the case and can take the matching action.
 */
export const BULK_REPORT_VALUES = ["reviewing", "dismissed"] as const;
export type BulkReportValue = (typeof BULK_REPORT_VALUES)[number];

export type BulkItemOutcome =
  | { id: string; status: "applied" }
  | { id: string; status: "skipped"; reason: string }
  | { id: string; status: "failed"; reason: string };

export type BulkResult = {
  results: BulkItemOutcome[];
  applied: number;
  skipped: number;
  failed: number;
};

function parseIds(raw: unknown, entity: string): string[] {
  if (!Array.isArray(raw) || raw.length === 0)
    throw new AdminServiceError(400, `Select at least one ${entity}`);
  if (raw.length > BULK_REPORT_LIMIT)
    throw new AdminServiceError(
      400,
      `A bulk action may touch at most ${BULK_REPORT_LIMIT} ${entity}s`
    );
  const ids: string[] = [];
  for (const value of raw) {
    if (typeof value !== "string" || !/^\d{1,10}$/.test(value))
      throw new AdminServiceError(
        400,
        `Invalid ${entity} identifier in the selection`
      );
    ids.push(value);
  }
  // A duplicated id would be applied twice under two different audit rows.
  return [...new Set(ids)];
}

/**
 * Derives a stable request id per item from the batch id and the item's exact
 * action fingerprint, so replaying the same batch is idempotent per row while
 * two different batches - or a reused batch id carrying different values -
 * never collide with the recorded outcomes of another request.
 */
function itemRequestId(
  batchId: string,
  itemId: string,
  fingerprint: string
): string {
  const hex = createHash("sha256")
    .update(`${batchId}:${itemId}:${fingerprint}`)
    .digest("hex")
    .slice(0, 32);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `4${hex.slice(13, 16)}`,
    // Force the RFC 4122 variant nibble: the audit column is a uuid.
    `${"89ab"[parseInt(hex[16]!, 16) & 0x3]}${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join("-");
}

export function parseBulkRequest(raw: unknown): {
  ids: string[];
  value: BulkReportValue;
  note: string;
  batchId: string;
} {
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw new AdminServiceError(400, "Invalid bulk request");
  const body = raw as Record<string, unknown>;
  const ids = parseIds(body.ids, "report");
  if (
    typeof body.value !== "string" ||
    !(BULK_REPORT_VALUES as readonly string[]).includes(body.value)
  )
    throw new AdminServiceError(
      400,
      "Bulk reports may only be returned to review or dismissed"
    );
  const note = typeof body.note === "string" ? body.note.trim() : "";
  if (note.length > 500)
    throw new AdminServiceError(400, "The note is too long");
  if (
    typeof body.batchId !== "string" ||
    !/^[A-Za-z0-9_-]{8,80}$/.test(body.batchId)
  )
    throw new AdminServiceError(400, "A bulk request needs a batch identifier");
  return {
    ids,
    value: body.value as BulkReportValue,
    note,
    batchId: body.batchId,
  };
}

/**
 * Applies one moderation status to each selected report, one transaction at a
 * time. A failure on one row never rolls back the rows that succeeded, because
 * the operator needs the outcome per row, not an all-or-nothing surprise.
 */
export async function bulkResolveReports(
  pool: AdminTransactionalPool,
  actor: AdminIdentity,
  raw: unknown,
  enforcementReady: boolean,
  /** Injectable for tests; production always uses the real control-plane writer. */
  execute: typeof executeAdminAction = executeAdminAction
): Promise<BulkResult> {
  const { ids, value, note, batchId } = parseBulkRequest(raw);
  const results: BulkItemOutcome[] = [];

  for (const id of ids) {
    const action: AdminAction = { type: "report.resolve", id, value, note };
    try {
      await execute(
        pool,
        actor,
        action,
        itemRequestId(batchId, id, actionFingerprint(action)),
        enforcementReady
      );
      results.push({ id, status: "applied" });
    } catch (error) {
      const status = (error as { status?: unknown }).status;
      const message = itemFailureReason(error);
      if (status === 403 || status === 404) {
        // Not this operator's to change, or no longer open: a skip, not a fault.
        results.push({ id, status: "skipped", reason: message });
      } else {
        results.push({ id, status: "failed", reason: message });
      }
    }
  }

  return {
    results,
    applied: results.filter(row => row.status === "applied").length,
    skipped: results.filter(row => row.status === "skipped").length,
    failed: results.filter(row => row.status === "failed").length,
  };
}

/**
 * Bulk claim of review handoffs.
 *
 * Claims are advisory and reversible, so this is the one bulk write beyond
 * report status that carries no blast radius: releasing a claim costs nothing,
 * and every claim is re-authorized per case through the same
 * updateReviewHandoff path a single click uses. It exists because assigning a
 * workset by hand, case by case, is the slowest part of picking up a shift.
 */
export type BulkHandoffResult = {
  results: BulkItemOutcome[];
  applied: number;
  skipped: number;
  failed: number;
};

export function parseBulkHandoffRequest(raw: unknown): {
  circleId: string;
  caseIds: string[];
  batchId: string;
  assigneeOperatorId?: string;
} {
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw new AdminServiceError(400, "Invalid bulk claim request");
  const body = raw as Record<string, unknown>;
  if (
    Object.keys(body).some(
      key =>
        key !== "circleId" &&
        key !== "caseIds" &&
        key !== "batchId" &&
        key !== "assigneeOperatorId"
    )
  )
    throw new AdminServiceError(400, "Invalid bulk claim request");
  if (typeof body.circleId !== "string" || !/^\d{1,10}$/.test(body.circleId))
    throw new AdminServiceError(400, "Invalid circle identifier");
  const caseIds = parseIds(body.caseIds, "case");
  if (
    typeof body.batchId !== "string" ||
    !/^[A-Za-z0-9_-]{8,80}$/.test(body.batchId)
  )
    throw new AdminServiceError(400, "A bulk request needs a batch identifier");
  if (body.assigneeOperatorId === undefined)
    return { circleId: body.circleId, caseIds, batchId: body.batchId };
  if (
    typeof body.assigneeOperatorId !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      body.assigneeOperatorId
    )
  )
    throw new AdminServiceError(
      400,
      "Choose a reviewer to assign the cases to"
    );
  return {
    circleId: body.circleId,
    caseIds,
    batchId: body.batchId,
    assigneeOperatorId: body.assigneeOperatorId.toLowerCase(),
  };
}

export async function bulkClaimHandoffs(
  pool: AdminTransactionalPool,
  actor: AdminIdentity,
  raw: unknown,
  /** Injectable for tests; production uses the real handoff writer. */
  claim: typeof updateReviewHandoff = updateReviewHandoff
): Promise<BulkHandoffResult> {
  const { circleId, caseIds, assigneeOperatorId } =
    parseBulkHandoffRequest(raw);
  const results: BulkItemOutcome[] = [];

  for (const caseId of caseIds) {
    try {
      // Each case goes through the single-item path, so the server re-checks
      // the actor and, for an assignment, the named reviewer on every case.
      await claim(
        pool,
        actor,
        assigneeOperatorId
          ? {
              circleId,
              caseId,
              action: "assign",
              assigneeOperatorId,
            }
          : { circleId, caseId, action: "claim" }
      );
      results.push({ id: caseId, status: "applied" });
    } catch (error) {
      const status = (error as { status?: unknown }).status;
      const message =
        error instanceof Error
          ? error.message
          : "The case could not be claimed.";
      // Already claimed by someone else, or no longer open: a skip.
      if (status === 403 || status === 404 || status === 409)
        results.push({ id: caseId, status: "skipped", reason: message });
      else results.push({ id: caseId, status: "failed", reason: message });
    }
  }

  return {
    results,
    applied: results.filter(row => row.status === "applied").length,
    skipped: results.filter(row => row.status === "skipped").length,
    failed: results.filter(row => row.status === "failed").length,
  };
}

/**
 * Bulk user account status.
 *
 * Suspending or restoring an account is reversible in exactly the way content
 * removal is not: the inverse status restores access with no lost data. The
 * per-item outcomes, self and owner protections, and audit records all come
 * from the same single-action path a one-row click uses, so a fifty-row
 * suspend is fifty ordinary governed decisions rather than a new privilege.
 *
 * Like bulk reports this is a demo-workspace convenience: in live mode the
 * legacy account-state actions are retired in favor of named source
 * operations, and each item surfaces that same retirement message as a skip
 * or failure rather than inventing a parallel live write path.
 */
export const BULK_USER_LIMIT = 50;

/** Account states a bulk request may set. */
export const BULK_USER_VALUES = ["active", "suspended"] as const;
export type BulkUserValue = (typeof BULK_USER_VALUES)[number];

export type BulkUserResult = {
  results: BulkItemOutcome[];
  applied: number;
  skipped: number;
  failed: number;
};

export function parseBulkUserRequest(raw: unknown): {
  ids: string[];
  value: BulkUserValue;
  note: string;
  batchId: string;
} {
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw new AdminServiceError(400, "Invalid bulk request");
  const body = raw as Record<string, unknown>;
  const ids = parseIds(body.ids, "user");
  if (
    typeof body.value !== "string" ||
    !(BULK_USER_VALUES as readonly string[]).includes(body.value)
  )
    throw new AdminServiceError(
      400,
      "Bulk users may only be moved to active or suspended"
    );
  const note = typeof body.note === "string" ? body.note.trim() : "";
  if (note.length > 500)
    throw new AdminServiceError(400, "The note is too long");
  if (
    typeof body.batchId !== "string" ||
    !/^[A-Za-z0-9_-]{8,80}$/.test(body.batchId)
  )
    throw new AdminServiceError(400, "A bulk request needs a batch identifier");
  return {
    ids,
    value: body.value as BulkUserValue,
    note,
    batchId: body.batchId,
  };
}

export async function bulkSetUserStatus(
  pool: AdminTransactionalPool,
  actor: AdminIdentity,
  raw: unknown,
  enforcementReady: boolean,
  /** Injectable for tests; production always uses the real control-plane writer. */
  execute: typeof executeAdminAction = executeAdminAction
): Promise<BulkUserResult> {
  const { ids, value, note, batchId } = parseBulkUserRequest(raw);
  const results: BulkItemOutcome[] = [];

  for (const id of ids) {
    const action: AdminAction = { type: "user.status", id, value, note };
    try {
      await execute(
        pool,
        actor,
        action,
        itemRequestId(batchId, id, actionFingerprint(action)),
        enforcementReady
      );
      results.push({ id, status: "applied" });
    } catch (error) {
      const status = (error as { status?: unknown }).status;
      const message = itemFailureReason(error);
      if (status === 403 || status === 404) {
        // Protected account, not this operator's to change, or not found: a
        // skip, not a fault.
        results.push({ id, status: "skipped", reason: message });
      } else {
        results.push({ id, status: "failed", reason: message });
      }
    }
  }

  return {
    results,
    applied: results.filter(row => row.status === "applied").length,
    skipped: results.filter(row => row.status === "skipped").length,
    failed: results.filter(row => row.status === "failed").length,
  };
}
