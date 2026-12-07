// Author: Grok
import * as React from "react";
import { Clock3 } from "lucide-react";
import type { AdminPost } from "@shared/admin";
import {
  REMOVED_CONTENT_HOLD_DAYS,
  canRestoreHeld,
  daysLeft,
  holdEndsAt,
  removalHoldState,
  type RemovalHoldState,
} from "@shared/removal-hold";
import { formatDate } from "./shared";

export interface RemovalHoldSummary {
  state: RemovalHoldState;
  /** Short badge text for the card. */
  badge: string;
  /** One-line hold status, e.g. "Held · deletes on Mar 3, 2027 (90 days left)". */
  line: string;
  canRestore: boolean;
}

/** The copy the remove confirmations share, so every path states the hold. */
export function removalHoldNotice(now: Date = new Date()): string {
  return `Removed posts are hidden from everyone and held for ${REMOVED_CONTENT_HOLD_DAYS} days, until ${formatDate(holdEndsAt(now).toISOString())}. During the hold the author can appeal and the post can be restored. After that it is permanently deleted with its media, unless an appeal is still pending.`;
}

/** Null for a published post, or a removed post with no hold recorded. */
export function describeRemovalHold(
  post: AdminPost,
  now: Date = new Date()
): RemovalHoldSummary | null {
  if (post.status !== "removed" || !post.purgeAfter) return null;
  const state = removalHoldState(
    {
      purgeAfter: post.purgeAfter,
      purgedAt: post.purgedAt,
      appealPending: post.appealPending,
    },
    now
  );
  const authorDeleted = post.removalSource === "author_deleted";
  const canRestore = canRestoreHeld(state) && !authorDeleted;
  if (state === "purged")
    return {
      state,
      badge: "Deleted",
      line: `Permanently deleted on ${formatDate(post.purgedAt!)} · record kept`,
      canRestore: false,
    };
  if (state === "appeal-pending")
    return {
      state,
      badge: "Appeal pending",
      line: "Appeal pending · held until decided",
      canRestore,
    };
  if (state === "due")
    return {
      state,
      badge: "Held",
      line: "Hold ended · deletes on the next purge run",
      canRestore,
    };
  const left = daysLeft(post.purgeAfter, now);
  return {
    state,
    badge: authorDeleted ? "Deleted by author" : "Held",
    line: `Held · deletes on ${formatDate(post.purgeAfter)} (${left} ${left === 1 ? "day" : "days"} left)`,
    canRestore,
  };
}

export function RemovalHoldNote({ summary }: { summary: RemovalHoldSummary }) {
  return (
    <p
      className={`removal-hold-note removal-hold-${summary.state}`}
      data-testid="removal-hold"
    >
      <Clock3 aria-hidden="true" size={14} />
      <span>{summary.line}</span>
    </p>
  );
}
