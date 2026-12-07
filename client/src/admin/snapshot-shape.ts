// Author: Grok
import type { AdminSnapshot } from "@shared/admin";

/** Top-level collections the admin pages read without a guard. */
const COLLECTIONS = [
  "users",
  "circles",
  "posts",
  "reports",
  "streams",
  "team",
  "audit",
  "analytics",
] as const;

/**
 * Checks that a snapshot has the parts every page relies on before any page renders it. A
 * snapshot from the live API and one from browser storage both pass through here, so a malformed
 * value fails in one place with a clear message instead of as a crash deep in a page.
 */
export function isAdminSnapshotShape(value: unknown): value is AdminSnapshot {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  const connection = record.connection as { mode?: unknown } | undefined;
  const actor = record.actor as { id?: unknown; role?: unknown } | undefined;
  return (
    COLLECTIONS.every(key => Array.isArray(record[key])) &&
    !!record.settings &&
    typeof record.settings === "object" &&
    // Live snapshots send totals as null on purpose: source totals are never exported. Demo sends an object.
    "totals" in record &&
    (record.totals === null || typeof record.totals === "object") &&
    !!connection &&
    (connection.mode === "live" || connection.mode === "demo") &&
    !!actor &&
    typeof actor.id === "string" &&
    typeof actor.role === "string"
  );
}

export const SNAPSHOT_SHAPE_MESSAGE =
  "Workspace data did not match the expected shape. Refresh to try again.";
