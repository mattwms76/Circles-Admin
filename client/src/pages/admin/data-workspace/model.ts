import { codePointLength } from "@shared/enhancements/saved-views";
export { codePointLength };
import type { AdminRole } from "@shared/admin";
import { CATALOG_TABLE_POLICIES } from "@shared/catalog-table-policies";
import { APP_CATALOG_MOBILE_SCHEMA } from "@shared/mobile-schema-current";
import {
  MOBILE_SCHEMA,
  canNativeAct,
  type DataPage,
  type MobileTable,
  type NativeAction,
  type SourceParityStatus,
  type SourceTable,
  type TablePolicy,
} from "@shared/parity";
import { TABLE_POLICIES } from "@shared/parity-policy";
import type { SavedView } from "@shared/enhancements/saved-views";
import { AdminDataError } from "@/admin/useData";

/**
 * The data workspace's policy, redaction and formatting layer.
 *
 * Everything here is pure: it decides what a given operator may see and how a
 * value is rendered or exported, and nothing in it touches React, fetch, or
 * module state. That is deliberate — the redaction rules are the part of this
 * screen most worth reading and testing on their own, without a component tree
 * around them.
 */

export type CapturedTable = (typeof MOBILE_SCHEMA.tables)[number];
export type NativeActionType = NativeAction["type"];
export type Row = Record<string, unknown>;

export const readableField = (name: string) =>
  name
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/_/g, " ")
    .replace(/^./, c => c.toUpperCase());

export interface PendingSavedLoad {
  view: SavedView;
  identity: string;
  resolve: () => void;
  reject: (reason: unknown) => void;
}

export const MAX_PAGE_SIZE = 50;
export const DEFAULT_PAGE_SIZE = 25;
export const TABLES = MOBILE_SCHEMA.tables as readonly CapturedTable[];
/** Later app tables. They are not part of the historical 27-table allowlist. */
export const CATALOG_TABLES = APP_CATALOG_MOBILE_SCHEMA.tables.filter(table =>
  Object.prototype.hasOwnProperty.call(CATALOG_TABLE_POLICIES, table.table_name)
);
export const STATIC_POLICIES: Record<SourceTable, TablePolicy> = {
  ...TABLE_POLICIES,
  ...CATALOG_TABLE_POLICIES,
};

export function isMobileTable(table: SourceTable): table is MobileTable {
  return TABLES.some(item => item.table_name === table);
}

/*
 * Client redaction is deliberate defense in depth. The backend also projects
 * allowed fields; the UI will neither request nor render sensitive source data.
 */
export const NEVER_BROWSE_TABLES = new Set<SourceTable>([
  "applicationSessions",
  "conversations",
  "conversationParticipants",
  "liveSignals",
  "messages",
  "socialUploads",
  "messageReactions",
  "messageReplies",
  "conversationMutes",
  "commentClientIds",
]);
const PRIVATE_FIELD_NAMES = new Set([
  "avatar",
  "cover",
  "interests",
  "onboardingStep",
  "onboardingCompletedAt",
  "sessionFingerprint",
  "userOpenId",
  "appId",
  "media",
  "thumbnail",
  "image",
]);
const PRIVATE_FIELD_PATTERN =
  /(?:fingerprint|webrtc|payload|candidate|offer|answer|sdp|ice|upload|objectkey|storagekey|signedurl|token|secret|password|private.*(?:message|detail)|onboarding)/i;

export const FALLBACK_POLICY: TablePolicy = {
  classification: "protected",
  description:
    "No captured table policy is available. Source row browsing is disabled until the authorized policy is returned.",
  readRoles: [],
  fields: [],
  nativeActions: [],
};

export const NATIVE_TABLES: Record<MobileTable, NativeActionType[]> = {
  _dataMigrations: [],
  activeHostLeases: [],
  activityCirclePreferences: [],
  activityItems: [],
  activityPreferences: [],
  applicationSessions: [],
  bookmarks: [],
  circles: ["circle.home", "circle.pin", "circle.pause"],
  comments: [],
  conversationParticipants: [],
  conversations: [],
  follows: [],
  liveChat: [],
  liveSignals: [],
  liveViewers: [],
  memberships: ["membership.approve", "membership.role", "membership.remove"],
  messages: [],
  moderationActions: [],
  moderationCases: ["moderation.resolve"],
  posts: ["post.takedown", "post.restore"],
  profiles: ["profile.correct"],
  reactions: [],
  reports: [],
  socialSeedMarkers: [],
  socialUploads: [],
  streams: ["stream.forceEnd", "stream.removeCohost"],
  users: ["user.suspend", "user.unsuspend", "user.verification"],
};

export function toneForClassification(
  classification: TablePolicy["classification"]
) {
  if (classification === "directory") return "green" as const;
  if (classification === "scoped") return "amber" as const;
  if (classification === "protected") return "coral" as const;
  return "neutral" as const;
}

export function titleCase(value: string) {
  return value
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/^./, letter => letter.toUpperCase());
}

export function tableFor(name: SourceTable) {
  return (TABLES.find(table => table.table_name === name) ??
    CATALOG_TABLES.find(table => table.table_name === name)) as CapturedTable;
}

export function policyFor(
  status: SourceParityStatus,
  table: SourceTable
): TablePolicy {
  return status.policies?.[table] ?? STATIC_POLICIES[table] ?? FALLBACK_POLICY;
}

export function enumValues(udtName: string) {
  const found = MOBILE_SCHEMA.enums.find(entry => entry.type_name === udtName);
  return found?.values ?? [];
}

export function isPrivateColumn(
  table: SourceTable,
  name: string,
  policy: TablePolicy
) {
  if (policy.classification === "protected") return true;
  if (NEVER_BROWSE_TABLES.has(table)) return true;
  if (table === "profiles" && (name === "avatar" || name === "cover"))
    return false;
  if (PRIVATE_FIELD_NAMES.has(name)) return true;
  return PRIVATE_FIELD_PATTERN.test(name);
}

export function formatValue(value: unknown) {
  if (value === null || value === undefined) return "—";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean")
    return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return "[Unavailable value]";
  }
}

export function csvValue(value: unknown) {
  if (value === null || value === undefined || typeof value === "string")
    return value;
  if (typeof value === "number" || typeof value === "boolean") return value;
  try {
    return JSON.stringify(value);
  } catch {
    return "";
  }
}

export function stringValue(row: Row, key: string) {
  const value = row[key];
  return value === null || value === undefined ? "" : String(value);
}

export function positiveInteger(value: unknown) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? String(parsed) : "";
}

/** Fold only portable ASCII letters; do not transform or discard Unicode text. */
export function asciiCaseFold(value: string) {
  return value.replace(/[A-Z]/g, letter => letter.toLowerCase());
}

export function scopeLabel(scope: TablePolicy["scope"]) {
  if (scope === "circleId") return "Circle ID";
  if (scope === "postId") return "Post ID";
  if (scope === "caseId") return "Case ID";
  if (scope === "streamId") return "Stream ID";
  return "Scope";
}

export function isReadableByActor(policy: TablePolicy, role: AdminRole) {
  return policy.readRoles.includes(role);
}

export function isBrowsable(policy: TablePolicy, table: SourceTable) {
  return (
    !NEVER_BROWSE_TABLES.has(table) &&
    policy.classification !== "aggregate" &&
    policy.classification !== "protected"
  );
}

export function requiresScope(policy: TablePolicy) {
  return (
    policy.classification === "scoped" ||
    (policy.classification === "aggregate" && Boolean(policy.scope))
  );
}

export function actionRoleAllowed(role: AdminRole, action: NativeActionType) {
  return canNativeAct(role, action);
}

export function actionLabel(action: NativeActionType) {
  const labels: Record<NativeActionType, string> = {
    "profile.correct": "Correct profile",
    "circle.home": "Edit circle home",
    "circle.pin": "Set pinned post",
    "membership.approve": "Approve membership",
    "membership.role": "Set member role",
    "membership.remove": "Remove member",
    "moderation.resolve": "Resolve case",
    "stream.forceEnd": "Force end stream",
    "stream.removeCohost": "Remove co-host",
    "user.suspend": "Suspend account",
    "user.unsuspend": "Lift suspension",
    "post.takedown": "Take down post",
    "post.restore": "Restore post",
    "user.verification": "Set operator-approved badge",
    "circle.pause": "Set circle activity",
  };
  return labels[action];
}

/**
 * Whether native removal on this source row places the 90-day hold. The server
 * reports "hold" only once the prepared removal-hold routines are installed;
 * until then native removal still deletes the post and the copy says so.
 */
export function removalHolds(row: Row | null | undefined): boolean {
  return row?.removalMode === "hold";
}

export function actionDescription(action: NativeActionType, row?: Row | null) {
  const descriptions: Record<NativeActionType, string> = {
    "profile.correct":
      "Only the mobile profile public name, handle, and bio can be corrected. Avatar, cover, interests, and onboarding details are never changed here.",
    "circle.home":
      "Update only this circle’s welcome text and rules. Rules retain Unicode text, must be single-line, and are unique using ASCII A–Z case folding; the source enforces the final contract again.",
    "circle.pin":
      "Set or clear a pinned post for this circle. The source verifies the post exists in this same circle.",
    "membership.approve":
      "Approve this pending membership for the displayed circle. The source verifies the operator’s native circle authority.",
    "membership.role":
      "Change this membership between member and moderator. A global console moderator is not automatically a native circle moderator; the source verifies scope.",
    "membership.remove":
      "Remove this membership from the displayed circle. The source verifies scope and may reject an owner or an invalid transition.",
    "moderation.resolve": removalHolds(row)
      ? "Resolve the displayed source case from open to kept or removed. Removing places the post on a 90-day hold: hidden from everyone, restorable and appealable, then permanently deleted with its media unless an appeal is pending."
      : "Resolve the displayed source case from open to kept or removed. Until the removal-hold routines are installed, removing is irreversible, cascades source content deletion, and has no restore action.",
    "stream.forceEnd":
      "End this live source stream immediately. This is disruptive for hosts and viewers; source authorization and active-stream state are rechecked. Open co-host seats are released with the room when that routine is installed.",
    "stream.removeCohost":
      "Remove one co-host from this live stream without ending the broadcast. The primary host stays. The same revoke path drops their publish grant.",
    "user.suspend":
      "Suspend this member's account. Their live streams end, and their open reports are closed as actioned. Only an owner or admin can do this, and it needs a fresh re-verification.",
    "user.unsuspend":
      "Lift this member's suspension. Only an owner or admin can do this, and it needs a fresh re-verification.",
    "post.takedown":
      "Take down this post across every read surface while preserving it as safety evidence. Open reports on it are closed as actioned. Needs a fresh re-verification.",
    "post.restore":
      "Lift a platform or circle-moderation takedown on this post. Posts deleted by their own author stay deleted. Needs a fresh re-verification.",
    "user.verification":
      "Set or remove this member’s public operator-approved badge. It is not KYC, authentication, age verification or a role grant. Only an owner or admin with current source-platform authority can act; self-approval is forbidden.",
    "circle.pause":
      "Pause or resume new circle posts, comments and live activity while preserving authorized reads and membership. Pausing ends current source streams; resuming does not resurrect them. Provider room cleanup is best effort after commit.",
  };
  return descriptions[action];
}

export function actionAvailableForRow(action: NativeActionType, row: Row) {
  if (action === "circle.home")
    return Object.hasOwn(row, "welcomeMessage") && Object.hasOwn(row, "rules");
  if (action === "circle.pin") return Object.hasOwn(row, "pinnedPostId");
  if (action === "membership.approve")
    return stringValue(row, "role") === "pending";
  if (action === "membership.role")
    return ["member", "moderator"].includes(stringValue(row, "role"));
  if (action === "moderation.resolve")
    return stringValue(row, "status") === "open";
  if (action === "stream.forceEnd" || action === "stream.removeCohost")
    return stringValue(row, "status") === "live";
  if (action === "user.suspend") return row.suspended === false;
  if (action === "user.unsuspend") return row.suspended === true;
  if (action === "post.takedown") return row.takenDown === false;
  if (action === "post.restore") return row.takenDown === true;
  if (action === "user.verification")
    return typeof row.operatorVerified === "boolean";
  if (action === "circle.pause") return typeof row.paused === "boolean";
  return true;
}

export function safeFields(
  table: SourceTable,
  policy: TablePolicy,
  page: DataPage | null
) {
  const returned = page?.fields.length ? page.fields : policy.fields;
  // Never broaden the policy projection merely because a malformed response
  // names an extra field. Rendering uses this intersection; CSV additionally
  // excludes even public media locators.
  return returned.filter(
    field =>
      (policy.fields.includes(field) ||
        (Boolean(page?.scope) && policy.scopedFields?.includes(field))) &&
      !isPrivateColumn(table, field, policy)
  );
}

export function mediaSafeExportRows(rows: Record<string, unknown>[]) {
  return rows.map(row =>
    Object.fromEntries(
      Object.entries(row).filter(
        ([field]) =>
          !["avatar", "cover", "image", "thumbnail", "media"].includes(field)
      )
    )
  );
}

export function safeRows(
  table: SourceTable,
  policy: TablePolicy,
  page: DataPage | null
) {
  const fields = safeFields(table, policy, page);
  return (page?.rows ?? []).map(row =>
    Object.fromEntries(fields.map(field => [field, csvValue(row[field])]))
  );
}

export function safeAggregateRows(
  table: SourceTable,
  policy: TablePolicy,
  page: DataPage | null
) {
  if (!page) return [];
  const fields = safeFields(table, policy, page);
  if (page.aggregate) {
    return [
      Object.fromEntries(
        fields
          .filter(field => Object.hasOwn(page.aggregate!, field))
          .map(field => [field, page.aggregate![field]])
      ),
    ];
  }
  // Grouped aggregate responses are still de-identified policy projections.
  // Render them as summary values, never as generic browsable records.
  return page.rows.map(row =>
    Object.fromEntries(fields.map(field => [field, row[field]]))
  );
}

export function pageRequestKey({
  table,
  q,
  offset,
  limit,
  scope,
}: {
  table: SourceTable;
  q: string;
  offset: number;
  limit: number;
  scope: string;
}) {
  return JSON.stringify({ table, q, offset, limit, scope });
}

export function savedLoadContextError() {
  return new AdminDataError(
    "The saved view could not be loaded because the active operator, role, or connection changed."
  );
}
