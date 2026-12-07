// Author: Grok
import type { AuditEntry } from "@shared/admin";

/**
 * "What did I change today": the audit entries from the current UTC day, for the operator who
 * asked. Built from the audit already loaded on the page, so it adds no query and cannot show
 * anything the audit log does not show.
 *
 * It filters to the viewing operator's own entries when `actorName` is given, because the question
 * is "what did I do", not what the whole team did.
 */
export type TodayChange = {
  id: string;
  action: string;
  target: string;
  targetId: string;
  note: string;
  createdAt: string;
};

export function utcDayStart(now: number): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

export function changesToday(
  audit: readonly AuditEntry[],
  now: number,
  actorName?: string
): TodayChange[] {
  const start = utcDayStart(now);
  const end = start + 24 * 60 * 60 * 1000;
  return audit
    .filter(entry => {
      const time = Date.parse(entry.createdAt);
      if (Number.isNaN(time) || time < start || time >= end) return false;
      return actorName === undefined || entry.actor === actorName;
    })
    .map(entry => ({
      id: entry.id,
      action: entry.action,
      target: entry.target,
      targetId: entry.targetId,
      note: entry.note,
      createdAt: entry.createdAt,
    }))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

/** Counts per action, most frequent first, for a one-line summary. */
export function summariseChanges(changes: readonly TodayChange[]): string {
  if (changes.length === 0) return "No changes recorded today (UTC).";
  const counts = new Map<string, number>();
  for (const change of changes) {
    counts.set(change.action, (counts.get(change.action) ?? 0) + 1);
  }
  const parts = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([action, count]) => `${count} ${action}`);
  return `${changes.length} recorded today (UTC): ${parts.join(", ")}.`;
}
