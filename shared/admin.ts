export type AdminRole = "owner" | "admin" | "moderator" | "analyst";

/** Every console role, in the order used by filters and policy lists. */
export const ADMIN_ROLES = [
  "owner",
  "admin",
  "moderator",
  "analyst",
] as const satisfies readonly AdminRole[];

export function isAdminRole(value: unknown): value is AdminRole {
  return (
    typeof value === "string" &&
    (ADMIN_ROLES as readonly string[]).includes(value)
  );
}
export type PageKey =
  | "overview"
  | "users"
  | "circles"
  | "content"
  | "reports"
  | "live"
  | "analytics"
  | "team"
  | "audit"
  | "settings"
  | "data";
export interface AdminActor {
  id: string;
  name: string;
  role: AdminRole;
  openId?: string;
  /** Current authenticated console principal, distinct from numeric mobile ID. */
  operatorId?: string;
}
export interface AdminUser {
  id: string;
  name: string;
  handle: string;
  email: string;
  avatar: string;
  status: "active" | "suspended";
  verified: boolean;
  joinedAt: string;
  lastActiveAt: string;
  posts: number;
  circles: number;
  role: "user" | "admin";
  bio: string;
}
export interface AdminMember {
  id: string;
  name: string;
  avatar: string;
  role: "owner" | "moderator" | "member" | "pending";
}
export interface AdminCircle {
  id: string;
  name: string;
  description: string;
  category: string;
  privacy: "public" | "private";
  status: "active" | "paused";
  owner: string;
  image: string;
  color: string;
  members: number;
  posts: number;
  createdAt: string;
  membership: AdminMember[];
}
export interface AdminPost {
  id: string;
  authorId: string;
  author: string;
  avatar: string;
  text: string;
  image: string;
  kind: "text" | "photo" | "video";
  /** Content surface: permanent post or 24-hour story. */
  surface?: "post" | "story";
  circle: string;
  circleId: string | null;
  status: "published" | "removed";
  /**
   * Removal hold (shared/removal-hold.ts). Set while `status` is "removed":
   * when it was removed, when the hold ends, and when it was permanently
   * deleted (then the text and media are gone and only the record remains).
   */
  removedAt?: string;
  purgeAfter?: string;
  purgedAt?: string | null;
  /** An appeal against the removal is pending; the hold lasts until decided. */
  appealPending?: boolean;
  /** Who removed it. An author's own deletion is never restorable. */
  removalSource?:
    "admin" | "circle_moderation" | "moderator_removed" | "author_deleted";
  likes: number;
  comments: number;
  createdAt: string;
}
export interface AdminReport {
  id: string;
  postId: string;
  subjectUserId: string;
  subject: string;
  reason: string;
  details: string;
  priority: "high" | "medium" | "low";
  status: "open" | "reviewing" | "resolved" | "dismissed";
  count: number;
  createdAt: string;
  reviewer: string;
  note: string;
}
export interface AdminStream {
  id: string;
  title: string;
  host: string;
  circle: string;
  image: string;
  status: "live" | "scheduled" | "ended";
  viewers: number;
  startedAt: string;
  /** Current readiness and fresh host lease; not a historical status rewrite. */
  liveNow?: boolean;
  /** Primary host and co-host seats. Absent until a live record includes them. */
  cohosts?: {
    name: string;
    status: "invited" | "active" | "left";
    invitedBy: string;
    joinedAt: string | null;
  }[];
  /** Viewers a publisher muted, and which publisher muted them. */
  chatMutes?: { name: string; mutedBy: string }[];
}
export interface AdminOperator {
  id: string;
  name: string;
  email: string;
  openId: string;
  role: AdminRole;
  status: "active" | "revoked";
  lastActiveAt: string;
}
/** Source or control-plane entity an audit row acted on. */
export type AuditTargetKind =
  | "user"
  | "circle"
  | "post"
  | "report"
  | "stream"
  | "operator"
  | "moderation_case"
  | "settings";

export interface AuditEntry {
  id: string;
  actor: string;
  actorRole: AdminRole;
  action: string;
  /** The target's kind (for example "post"). Named `target` for historical reasons. */
  target: string;
  targetId: string;
  note: string;
  createdAt: string;
  /**
   * Whether the target still exists. Audit rows outlive their targets, so the
   * console must be able to say "this record was deleted" instead of offering a
   * link that dead-ends. Undefined when the kind has no existence check.
   */
  targetExists?: boolean;
}
export interface AnalyticsPoint {
  date: string;
  users: number;
  posts: number;
  circles: number;
  engagement: number;
  reports: number;
}
/**
 * The legacy snapshot is a control-plane endpoint, never a source browse or
 * source-readiness result. Live responses use this marker instead of treating
 * absent source rows or aggregates as zero-valued observations.
 */
export interface AdminSourceSnapshotStatus {
  status: "unavailable";
  projection: "private-projection";
  readReady: false;
  writesReady: false;
  message: string;
  workspacePath: "/data";
}
export interface PlatformSettings {
  appName: string;
  supportEmail: string;
  description: string;
  registrationsOpen: boolean;
  circleCreationEnabled: boolean;
  liveStreamingEnabled: boolean;
  maintenanceMode: boolean;
  maxUploadMb: number;
  reportThreshold: number;
}
/** Advisory integration status only; never a write grant or private evidence. */
export interface AdminFeatureSettingsReadiness {
  ready: boolean;
  contract: "circles-feature-settings-v2-admission";
}
/** Advisory only; no source receipt or write authority is exposed. */
export interface AdminReportThresholdReadiness {
  ready: boolean;
  contract: "circles-report-review-threshold-v1";
}
export interface AdminSnapshot {
  actor: AdminActor;
  users: AdminUser[];
  circles: AdminCircle[];
  posts: AdminPost[];
  reports: AdminReport[];
  streams: AdminStream[];
  team: AdminOperator[];
  audit: AuditEntry[];
  settings: PlatformSettings;
  /** Missing means unavailable; no receipt, target identity or catalog details. */
  featureSettings?: AdminFeatureSettingsReadiness;
  /** Independent of the five admission flags; missing means unavailable. */
  reportThresholdReadiness?: AdminReportThresholdReadiness;
  /** Empty in live private projections; populated only by the isolated demo. */
  analytics: AnalyticsPoint[];
  /** Present only for the isolated demo; live source totals are not sent. */
  totals: {
    users: number;
    circles: number;
    posts: number;
    activeUsers: number;
  } | null;
  connection: {
    mode: "demo" | "live";
    ready: boolean;
    writesReady: boolean;
    message: string;
  };
  /** Omitted by the isolated demo; mandatory for current live snapshots. */
  source?: AdminSourceSnapshotStatus;
}
export type AdminAction =
  | {
      type: "user.status";
      id: string;
      value: "active" | "suspended";
      note: string;
    }
  | { type: "user.verify"; id: string; value: boolean; note: string }
  | {
      type: "circle.status";
      id: string;
      value: "active" | "paused";
      note: string;
    }
  | {
      type: "post.status";
      id: string;
      value: "published" | "removed";
      note: string;
    }
  | {
      type: "report.resolve";
      id: string;
      value: "reviewing" | "resolved" | "dismissed";
      note: string;
    }
  | { type: "stream.end"; id: string; note: string }
  | { type: "settings.update"; value: PlatformSettings; note: string }
  | {
      type: "operator.save";
      id?: string;
      value: { name: string; email: string; openId: string; role: AdminRole };
      note: string;
    }
  | { type: "operator.revoke"; id: string; note: string };
export const PAGE_TITLES: Record<PageKey, string> = {
  overview: "Overview",
  users: "Users",
  circles: "Circles",
  content: "Content",
  reports: "Reports",
  live: "Live streams",
  analytics: "Analytics",
  team: "Admin team",
  audit: "Audit log",
  settings: "Settings",
  data: "Data & schema",
};
export function canAct(role: AdminRole, type: AdminAction["type"]): boolean {
  if (role === "owner") return true;
  if (role === "analyst") return false;
  if (type.startsWith("operator.") || type === "settings.update")
    return role === "admin" && type === "settings.update";
  if (type.startsWith("user.") || type === "circle.status")
    return role === "admin";
  return true;
}
