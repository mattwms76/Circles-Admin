import type { AdminSnapshot } from "@shared/admin";
import type { MobileTable, NativeAction } from "@shared/parity";
import type { ActionReviewSummary } from "@/admin/ui";
import { actionLabel, positiveInteger, stringValue, type Row } from "./model";

/** Presentation only: neither these values nor a summary confer source authority. */
export type SourceRemovalMode = "hold" | "delete" | "unknown";
export function sourceRemovalMode(row: Row): SourceRemovalMode {
  return row.removalMode === "hold" || row.removalMode === "delete"
    ? row.removalMode
    : "unknown";
}

export function moderationConsequence(
  remove: boolean,
  mode: SourceRemovalMode
) {
  if (!remove)
    return "Keep the source post and resolve this open case as kept. No removal is requested.";
  if (mode === "hold")
    return "Hide the source post from everyone on a 90-day hold. The author can appeal and an admin can restore it during the hold. After 90 days it is permanently deleted with its media unless an appeal is pending.";
  if (mode === "delete")
    return "Remove the source post with cascading deletion. This source response reports irreversible removal with no restore action.";
  return "Remove the source post and resolve this case as removed. This response does not specify the removal mode; no hold, restoration, or irreversibility is assumed.";
}

/** Bound source text defensively; visibly disclose truncation, never truncate IDs. */
export function boundedReviewText(value: string, limit = 2000): string {
  const points = Array.from(value);
  return points.length > limit
    ? `${points.slice(0, limit).join("")}… [truncated; ${points.length} code points]`
    : value || "(blank)";
}

function ruleText(value: unknown): string {
  if (!Array.isArray(value) || value.length === 0) return "No rules";
  const shown = value
    .slice(0, 10)
    .map(
      (rule, index) => `${index + 1}. ${boundedReviewText(String(rule), 300)}`
    );
  if (value.length > 10) shown.push("[Additional source rules not displayed]");
  return shown.join("\n");
}

/** Derive proposed values from the very DTO to be submitted, not parallel UI copy. */
export function nativeActionReview({
  action,
  row,
  table,
  scope,
  actor,
}: {
  action: NativeAction;
  row: Row;
  table: MobileTable;
  scope: string;
  actor: AdminSnapshot["actor"];
}): ActionReviewSummary {
  const targetId =
    "id" in action
      ? action.id
      : "userId" in action
        ? action.userId
        : action.circleId;
  const targets = [
    {
      label:
        action.type === "profile.correct"
          ? "Profile user ID"
          : action.type.startsWith("membership.")
            ? "Membership user target"
            : "Source target",
      value: action.type.startsWith("membership.")
        ? `User #${targetId}`
        : `${table} #${targetId}`,
    },
  ];
  if (action.type.startsWith("membership.")) {
    const membershipId = positiveInteger(row.id);
    if (membershipId)
      targets.push({ label: "Membership record ID", value: membershipId });
  }
  const circleId =
    "circleId" in action ? action.circleId : positiveInteger(row.circleId);
  if (circleId) targets.push({ label: "Circle ID", value: circleId });
  if (scope) targets.push({ label: "Requested scope", value: scope });
  if (["profiles", "circles", "memberships", "users"].includes(table)) {
    const identity = [stringValue(row, "name"), stringValue(row, "handle")]
      .filter(Boolean)
      .join(" · ");
    if (identity)
      targets.push({
        label: "Returned identity",
        value: boundedReviewText(identity, 200),
      });
  }
  if (action.type === "moderation.resolve") {
    targets.push({ label: "Case ID", value: action.id });
    targets.push({
      label: "Post ID",
      value: positiveInteger(row.postId) || "Unavailable in this response",
    });
    const sourcePostId = positiveInteger(row.sourcePostId);
    if (sourcePostId)
      targets.push({ label: "Original source post ID", value: sourcePostId });
  }
  targets.push({
    label: "Current operator",
    value: `${boundedReviewText(actor.name, 120)} · ${actor.role} · ID ${actor.operatorId ?? actor.id}`,
  });
  const changes: ActionReviewSummary["changes"] = [];
  let consequence =
    "The backend independently rechecks this exact target, scope, current operator, and source state. Console role alone does not grant native circle authority.";
  switch (action.type) {
    case "profile.correct":
      for (const key of ["name", "handle", "bio"] as const) {
        changes.push({
          label: `Public ${key}`,
          before: boundedReviewText(stringValue(row, key)),
          after: boundedReviewText(action.value[key]),
        });
      }
      break;
    case "circle.home":
      changes.push({
        label: "Welcome text",
        before: boundedReviewText(stringValue(row, "welcomeMessage")),
        after: boundedReviewText(action.value.welcomeMessage),
      });
      changes.push({
        label: "Rules",
        before: ruleText(row.rules),
        after: ruleText(action.value.rules),
      });
      break;
    case "circle.pin":
      changes.push({
        label: "Pinned post ID",
        before: positiveInteger(row.pinnedPostId) || "No pinned post",
        after: action.value || "Clear pinned post",
      });
      consequence +=
        " Only a post belonging to this same circle may be pinned; clearing does not delete the post.";
      break;
    case "membership.approve":
    case "membership.role":
    case "membership.remove":
      changes.push({
        label: "Source membership",
        before: stringValue(row, "role") || "Unavailable",
        after:
          action.type === "membership.role"
            ? action.value
            : action.type === "membership.approve"
              ? "member (approved)"
              : "Membership removed",
      });
      break;
    case "moderation.resolve":
      changes.push({
        label: "Exact decision",
        before: stringValue(row, "status") || "Unavailable",
        after: `${action.value} → ${action.value === "keep" ? "kept" : "removed"}`,
      });
      consequence = moderationConsequence(
        action.value === "remove",
        sourceRemovalMode(row)
      );
      break;
    case "stream.forceEnd":
      changes.push({
        label: "Stream status",
        before: stringValue(row, "status") || "Unavailable",
        after: "ended",
      });
      consequence =
        "Immediately end this live source stream for hosts, co-hosts and viewers. Source authorization and live state are rechecked.";
      break;
    case "stream.removeCohost":
      changes.push({
        label: "Co-host",
        before: "On stage",
        after: `Removed user ${action.userId}`,
      });
      consequence =
        "Remove this co-host without ending the broadcast. Their publish grant is revoked; the primary host stays.";
      break;
    case "user.suspend":
    case "user.unsuspend":
      changes.push({
        label: "Account suspension",
        before:
          row.suspended === true
            ? "Suspended"
            : row.suspended === false
              ? "Not suspended"
              : "Unavailable",
        after: action.type === "user.suspend" ? "Suspended" : "Not suspended",
      });
      consequence =
        action.type === "user.suspend"
          ? "Suspend this account, end its live streams, and close its open reports as actioned. Fresh provider re-verification is required."
          : "Lift this account's suspension. Fresh provider re-verification is required.";
      break;
    case "user.verification":
      changes.push({
        label: "Operator-approved badge",
        before:
          row.operatorVerified === true
            ? "Operator-approved badge"
            : row.operatorVerified === false
              ? "No badge"
              : "Unavailable",
        after: action.value ? "Operator-approved badge" : "No badge",
      });
      consequence =
        "Change only the public operator-approved badge, not authentication, KYC, age, or roles. The source refuses self-approval. Fresh provider re-verification is required.";
      break;
    case "circle.pause":
      changes.push({
        label: "Circle activity",
        before:
          row.paused === true
            ? "Paused"
            : row.paused === false
              ? "Active"
              : "Unavailable",
        after: action.value ? "Paused" : "Active",
      });
      consequence = action.value
        ? "Block new posts, comments, and live activity in this circle and end its current source streams. Authorized reads and membership remain. Provider room cleanup is best effort after commit. Fresh provider re-verification is required."
        : "Allow new circle activity again, subject to existing permissions and platform controls. Ended streams and removed content do not return. Fresh provider re-verification is required.";
      break;
    case "post.takedown":
    case "post.restore":
      changes.push({
        label: "Post visibility",
        before:
          row.takenDown === true
            ? "Taken down"
            : row.takenDown === false
              ? "Not taken down"
              : "Unavailable",
        after:
          action.type === "post.takedown" ? "Taken down" : "Takedown lifted",
      });
      consequence =
        action.type === "post.takedown"
          ? "Hide this post everywhere while preserving source safety evidence; close its open reports as actioned."
          : "Lift this post's takedown. Author-deleted posts remain deleted.";
      break;
  }
  return { operation: actionLabel(action.type), targets, changes, consequence };
}

export function nativeFinalLabel(action: NativeAction): string {
  if (action.type === "circle.home") return "Save welcome text and rules";
  if (action.type === "circle.pin")
    return action.value ? "Pin selected post" : "Clear pinned post";
  if (action.type === "membership.role") return `Set role to ${action.value}`;
  if (action.type === "profile.correct") return "Save profile correction";
  if (action.type === "user.verification" || action.type === "circle.pause")
    return "Apply source action";
  return actionLabel(action.type);
}
