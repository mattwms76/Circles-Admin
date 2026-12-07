// Author: Grok
import type { AdminAction } from "@shared/admin";

export type BulkOutcome = {
  applied: number;
  skipped: number;
  failed: number;
  results: {
    id: string;
    status: "applied" | "skipped" | "failed";
    reason?: string;
  }[];
};

export type BulkOutcomeSummary = {
  applied: number;
  skipped: number;
  failed: number;
  detail: string;
};

/** First non-applied reason, for the shared outcome line. */
export function summarizeBulkOutcome(outcome: {
  applied: number;
  skipped: number;
  failed: number;
  results: { status: string; reason?: string }[];
}): BulkOutcomeSummary {
  const firstIssue = outcome.results.find(
    row => row.status !== "applied" && row.reason
  );
  return {
    applied: outcome.applied,
    skipped: outcome.skipped,
    failed: outcome.failed,
    detail: firstIssue?.reason ?? "",
  };
}

export function formatBulkOutcome(
  noun: string,
  outcome: BulkOutcomeSummary
): string {
  return (
    `${outcome.applied} ${noun}${outcome.applied === 1 ? "" : "s"} updated` +
    (outcome.skipped ? `, ${outcome.skipped} skipped` : "") +
    (outcome.failed ? `, ${outcome.failed} failed` : "") +
    "." +
    ((outcome.skipped || outcome.failed) && outcome.detail
      ? ` First issue: ${outcome.detail}`
      : "")
  );
}

/** Demo batches are not atomic: report exactly which local actions completed. */
export async function runDemoBulk(
  ids: string[],
  actionFor: (id: string) => AdminAction | string,
  runAction: (action: AdminAction) => Promise<void>
): Promise<BulkOutcome> {
  const outcome: BulkOutcome = {
    applied: 0,
    skipped: 0,
    failed: 0,
    results: [],
  };
  for (const id of [...new Set(ids)]) {
    const action = actionFor(id);
    if (typeof action === "string") {
      outcome.skipped++;
      outcome.results.push({ id, status: "skipped", reason: action });
      continue;
    }
    try {
      await runAction(action);
      outcome.applied++;
      outcome.results.push({ id, status: "applied" });
    } catch (cause) {
      outcome.failed++;
      outcome.results.push({
        id,
        status: "failed",
        reason:
          cause instanceof Error ? cause.message : "This local action failed.",
      });
    }
  }
  return outcome;
}
