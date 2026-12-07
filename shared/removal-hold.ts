// Author: Grok
/**
 * Removed-content hold (product rule decided 3 Dec 2026).
 *
 * A removed post is held, hidden from everyone, for REMOVED_CONTENT_HOLD_DAYS.
 * While held it can be restored (admin restore or an overturned appeal). When
 * the hold ends and no appeal is pending, the mobile purge job deletes the row
 * and its media and stamps the takedown tombstone with `purgedAt`. A pending
 * appeal extends the hold until it is decided.
 *
 * Data contract (shared with the mobile repo): circles_app."contentTakedowns"
 * gains "purgeAfter" (removal time + 90 days) and "purgedAt" (null until the
 * content is permanently deleted).
 */
export const REMOVED_CONTENT_HOLD_DAYS = 90;

const DAY_MS = 86_400_000;

export type RemovalHoldState =
  /** Hidden and restorable; deletes on purgeAfter. */
  | "held"
  /** An appeal is pending; the hold lasts until the appeal is decided. */
  | "appeal-pending"
  /** The hold has ended with no pending appeal; the next purge run deletes it. */
  | "due"
  /** Permanently deleted; only the moderation record remains. */
  | "purged";

export interface RemovalHoldInput {
  purgeAfter: string | Date;
  purgedAt?: string | Date | null;
  appealPending?: boolean;
}

function toTime(value: string | Date): number {
  const time = value instanceof Date ? value.getTime() : Date.parse(value);
  if (Number.isNaN(time)) throw new RangeError("Invalid removal hold date");
  return time;
}

/** The moment a hold that started at `removedAt` ends. */
export function holdEndsAt(removedAt: string | Date): Date {
  return new Date(toTime(removedAt) + REMOVED_CONTENT_HOLD_DAYS * DAY_MS);
}

/**
 * Whole days left before the hold ends, rounded up so a post that deletes later
 * today still reads "1 day left". Never negative.
 */
export function daysLeft(
  purgeAfter: string | Date,
  now: Date = new Date()
): number {
  const remaining = toTime(purgeAfter) - now.getTime();
  return remaining <= 0 ? 0 : Math.ceil(remaining / DAY_MS);
}

export function removalHoldState(
  input: RemovalHoldInput,
  now: Date = new Date()
): RemovalHoldState {
  if (input.purgedAt) return "purged";
  if (input.appealPending) return "appeal-pending";
  return now.getTime() >= toTime(input.purgeAfter) ? "due" : "held";
}

/** Restore is refused once the content is gone. */
export function canRestoreHeld(state: RemovalHoldState): boolean {
  return state !== "purged";
}

/** Appeals may be filed only while held and before the hold ends. */
export function canAppealHeld(
  input: RemovalHoldInput,
  now: Date = new Date()
): boolean {
  return (
    !input.purgedAt &&
    !input.appealPending &&
    now.getTime() < toTime(input.purgeAfter)
  );
}
