import {
  NUMERIC_ID,
  UUID,
  cleanText,
  isRecord,
  onlyKeys,
  type Validated,
} from "./text";

export const APPEAL_STANCES = ["restore", "keep", "need_info"] as const;
export type AppealStance = (typeof APPEAL_STANCES)[number];

/** The only words the source-appeal reader is allowed to return. */
export const SOURCE_APPEAL_STATUSES = [
  "pending",
  "upheld",
  "overturned",
] as const;
export type SourceAppealStatus = (typeof SOURCE_APPEAL_STATUSES)[number];

/**
 * A successful read is `none` when no appeal is filed. `available: false` means
 * the reader itself could not be used, which is not the same as no appeal.
 */
export type SourceAppealRead =
  | { available: true; status: SourceAppealStatus | "none" }
  | { available: false };

export interface AppealReview {
  id: string;
  postId: string;
  reviewerOperatorId: string;
  reviewerName: string;
  stance: AppealStance;
  note: string;
  createdAt: string;
}

export interface AppealReviewInput {
  postId: string;
  stance: AppealStance;
  note: string;
}

export function validateAppealReview(
  raw: unknown
): Validated<AppealReviewInput> {
  if (!isRecord(raw) || !onlyKeys(raw, ["postId", "stance", "note"]))
    return { ok: false, error: "Invalid appeal review request" };
  if (typeof raw.postId !== "string" || !NUMERIC_ID.test(raw.postId))
    return { ok: false, error: "Post id is invalid" };
  if (
    typeof raw.stance !== "string" ||
    !(APPEAL_STANCES as readonly string[]).includes(raw.stance)
  )
    return { ok: false, error: "Unknown appeal stance" };
  const note = cleanText(raw.note, 1, 500, true);
  if (note === null)
    return { ok: false, error: "A review note must be 1 to 500 characters" };
  return {
    ok: true,
    value: { postId: raw.postId, stance: raw.stance as AppealStance, note },
  };
}

export function validateOperatorId(value: unknown): string | null {
  return typeof value === "string" && UUID.test(value)
    ? value.toLowerCase()
    : null;
}

export type AppealReviewState =
  | "unreviewed"
  | "needs_info"
  | "awaiting_second"
  | "confirmed_restore"
  | "confirmed_keep"
  | "disputed";

/**
 * Two different operators must agree before an appeal review counts as confirmed.
 * One operator can never confirm their own stance, and a confirmed outcome is a
 * recommendation: restoring still goes through the post restore action and its
 * own step-up check.
 */
export function appealReviewState(
  reviews: readonly Pick<AppealReview, "reviewerOperatorId" | "stance">[]
): AppealReviewState {
  const latest = new Map<string, AppealStance>();
  for (const review of reviews)
    latest.set(review.reviewerOperatorId, review.stance);
  let restore = 0;
  let keep = 0;
  let info = 0;
  for (const stance of latest.values()) {
    if (stance === "restore") restore += 1;
    else if (stance === "keep") keep += 1;
    else info += 1;
  }
  if (restore >= 2 && restore > keep) return "confirmed_restore";
  if (keep >= 2 && keep > restore) return "confirmed_keep";
  if (restore >= 1 && keep >= 1) return "disputed";
  if (restore === 1 || keep === 1) return "awaiting_second";
  if (info >= 1) return "needs_info";
  return "unreviewed";
}

export const APPEAL_STATE_COPY: Record<AppealReviewState, string> = {
  unreviewed: "No review yet.",
  needs_info: "A reviewer asked for more information.",
  awaiting_second:
    "One reviewer has given a view. A second operator must review.",
  confirmed_restore:
    "Two operators agree the post should be restored. An owner or admin can restore it.",
  confirmed_keep: "Two operators agree the removal should stand.",
  disputed: "Reviewers disagree. An owner or admin should decide.",
};

export function canReviewAppeal(
  operatorId: string,
  reviews: readonly Pick<AppealReview, "reviewerOperatorId">[]
): boolean {
  return !reviews.some(review => review.reviewerOperatorId === operatorId);
}
