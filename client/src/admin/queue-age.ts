// Author: Grok
import { ATTENTION_HOURS } from "@shared/workflow/digest";

const HOUR_MS = 60 * 60 * 1_000;
const DAY_MS = 24 * HOUR_MS;

/** A report older than this on the open queue is flagged for attention. */
export const QUEUE_ATTENTION_MS = ATTENTION_HOURS * HOUR_MS;

export const QUEUE_AGE_BUCKETS = [
  { key: "under-day", label: "Under 1 day", maxMs: DAY_MS },
  { key: "one-to-three", label: "1 to 3 days", maxMs: 3 * DAY_MS },
  { key: "three-to-seven", label: "3 to 7 days", maxMs: 7 * DAY_MS },
  { key: "over-week", label: "Over 7 days", maxMs: Infinity },
] as const;

export type QueueAgeSummary = {
  /** Reports whose timestamp could not be read; never counted as fresh. */
  unreadable: number;
  oldestMs: number | null;
  attention: number;
  buckets: Array<{
    key: (typeof QUEUE_AGE_BUCKETS)[number]["key"];
    label: string;
    count: number;
  }>;
};

/** Summarise how long the given reports have waited, relative to `now`. */
export function summariseQueueAge(
  createdAt: readonly string[],
  now: number
): QueueAgeSummary {
  const buckets = QUEUE_AGE_BUCKETS.map(({ key, label }) => ({
    key,
    label,
    count: 0,
  }));
  let unreadable = 0;
  let oldestMs: number | null = null;
  let attention = 0;
  for (const value of createdAt) {
    const created = Date.parse(value);
    if (!Number.isFinite(created)) {
      unreadable += 1;
      continue;
    }
    const age = Math.max(0, now - created);
    if (oldestMs === null || age > oldestMs) oldestMs = age;
    if (age >= QUEUE_ATTENTION_MS) attention += 1;
    const index = QUEUE_AGE_BUCKETS.findIndex(bucket => age < bucket.maxMs);
    buckets[index]!.count += 1;
  }
  return { unreadable, oldestMs, attention, buckets };
}

/** Human wording for an age, rounded down to the largest whole unit. */
export function formatQueueAge(ms: number): string {
  if (ms >= DAY_MS) {
    const days = Math.floor(ms / DAY_MS);
    return `${days} day${days === 1 ? "" : "s"}`;
  }
  const hours = Math.floor(ms / HOUR_MS);
  if (hours >= 1) return `${hours} hour${hours === 1 ? "" : "s"}`;
  return "under 1 hour";
}
