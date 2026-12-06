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
