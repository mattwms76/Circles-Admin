import type { AdminRole } from "./admin";
import { MOBILE_SCHEMA } from "./mobile-schema.generated";

export type MobileTable = (typeof MOBILE_SCHEMA.tables)[number]["table_name"];
/** Tables added after the 27-table capture. Policies live beside MobileTable. */
export type CatalogTable =
  | "circleEvents"
  | "circleEventRsvps"
  | "postMediaAlts"
  | "messageReactions"
  | "messageReplies"
  | "conversationMutes"
  | "commentClientIds";
export type SourceTable = MobileTable | CatalogTable;
export type CoverageClass =
  "directory" | "scoped" | "aggregate" | "protected" | "operational";
export interface TablePolicy {
  classification: CoverageClass;
  description: string;
  readRoles: AdminRole[];
  fields: string[];
  /** Returned only for an exact source-circle editor scope. */
  scopedFields?: string[];
  scope?: "circleId" | "postId" | "caseId" | "streamId";
  nativeActions: NativeAction["type"][];
}
export interface DataPage {
  table: SourceTable;
  fields: string[];
  rows: Record<string, unknown>[];
  total: number | null;
  offset: number;
  limit: number;
  scope: string;
  aggregate?: Record<string, number>;
  notice: string;
  /** Present only for cursor-paginated requests; null means no further page. */
  nextCursor?: string | null;
}
export interface SourceParityStatus {
  schema: "circles_app";
  projectRef: string;
  checkedAt: string | null;
  capturedAt: string;
  source: "captured" | "live";
  ready: boolean;
  sourceWritesReady: boolean;
  issues: string[];
  policies: Record<MobileTable, TablePolicy> &
    Partial<Record<CatalogTable, TablePolicy>>;
  tableCount: number;
}
export type NativeAction =
  | {
      type: "profile.correct";
      id: string;
      value: { name: string; handle: string; bio: string };
      note: string;
    }
  | {
      type: "circle.home";
      circleId: string;
      value: { welcomeMessage: string; rules: string[] };
      note: string;
    }
  | { type: "circle.pin"; circleId: string; value: string | null; note: string }
  | {
      type: "membership.approve";
      circleId: string;
      userId: string;
      note: string;
    }
  | {
      type: "membership.role";
      circleId: string;
      userId: string;
      value: "member" | "moderator";
      note: string;
    }
  | {
      type: "membership.remove";
      circleId: string;
      userId: string;
      note: string;
    }
  | {
      type: "moderation.resolve";
      circleId: string;
      id: string;
      value: "keep" | "remove";
      note: string;
    }
  | { type: "stream.forceEnd"; id: string; note: string }
  | { type: "stream.removeCohost"; id: string; userId: string; note: string }
  /**
   * Platform suspension, matching the app's safety.adminSuspend. Owners and
   * admins only, always with a fresh provider re-verification on the request.
   */
  | { type: "user.suspend"; userId: string; note: string }
  | { type: "user.unsuspend"; userId: string; note: string }
  | { type: "post.takedown"; id: string; note: string }
  | { type: "post.restore"; id: string; note: string }
  | { type: "user.verification"; userId: string; value: boolean; note: string }
  | { type: "circle.pause"; circleId: string; value: boolean; note: string };
/**
 * Which console roles may run each native source operation. This is the single
 * rule both the UI (which actions to offer) and the server (which requests to
 * accept) enforce. Owners and admins may run every operation; analysts are
 * read-only; moderators may run only the circle-scoped operations, never the
 * owner/admin support correction (profile.correct) or the platform-admin
 * force-end (stream.forceEnd). See docs/app-capability-matrix.md.
 *
 * The SECURITY DEFINER source functions still apply their own exact-circle and
 * platform-admin authority checks; this is the application-layer gate in front
 * of them, so a regression in one layer does not silently widen access.
 */
const MODERATOR_NATIVE_ACTIONS: ReadonlySet<NativeAction["type"]> = new Set([
  "circle.home",
  "circle.pin",
  "membership.approve",
  "membership.role",
  "membership.remove",
  "moderation.resolve",
]);

export function canNativeAct(
  role: AdminRole,
  action: NativeAction["type"]
): boolean {
  if (role === "owner" || role === "admin") return true;
  if (role === "moderator") return MODERATOR_NATIVE_ACTIONS.has(action);
  return false;
}

export interface NativeResult {
  action: NativeAction["type"];
  targetId: string;
  requestId: string;
  idempotent: boolean;
  sourceApplied: true;
}

export { MOBILE_SCHEMA };
