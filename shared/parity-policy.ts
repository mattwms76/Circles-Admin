import { ADMIN_ROLES, type AdminRole } from "./admin";
import type { MobileTable, NativeAction, TablePolicy } from "./parity";

const ALL_ROLES: AdminRole[] = [...ADMIN_ROLES];
const OPERATORS: AdminRole[] = ["owner", "admin", "moderator"];
const OWNERS_AND_ADMINS: AdminRole[] = ["owner", "admin"];

/**
 * The generic parity explorer is intentionally a projection policy, not a
 * source-table ACL. Fields here are the only fields a generic read may select.
 * Protected tables remain visible as schema metadata, but have no row browser.
 */
export const TABLE_POLICIES: Record<MobileTable, TablePolicy> = {
  _dataMigrations: {
    classification: "protected",
    description: "Internal import and migration provenance; metadata only.",
    readRoles: [],
    fields: [],
    nativeActions: [],
  },
  activeHostLeases: {
    classification: "aggregate",
    description:
      "Aggregate live-host lease health only; no host presence identities or timestamps.",
    readRoles: ALL_ROLES,
    fields: ["activeLeaseCount"],
    nativeActions: [],
  },
  activityCirclePreferences: {
    classification: "protected",
    description: "Recipient-private activity preference rows; metadata only.",
    readRoles: [],
    fields: [],
    nativeActions: [],
  },
  activityItems: {
    classification: "aggregate",
    description:
      "Recipient-private inbox. Only non-identifying aggregate health is available.",
    readRoles: ALL_ROLES,
    fields: ["kind", "total", "unread"],
    nativeActions: [],
  },
  activityPreferences: {
    classification: "protected",
    description:
      "Recipient-private activity category preferences; metadata only.",
    readRoles: [],
    fields: [],
    nativeActions: [],
  },
  applicationSessions: {
    classification: "protected",
    description: "Authentication/session material; metadata only.",
    readRoles: [],
    fields: [],
    nativeActions: [],
  },
  bookmarks: {
    classification: "aggregate",
    description:
      "Bookmark behavior is private. A selected visible post may expose an aggregate count only.",
    readRoles: ALL_ROLES,
    fields: ["postId", "total"],
    scope: "postId",
    nativeActions: [],
  },
  circles: {
    classification: "directory",
    description:
      "Public-circle directory; private metadata needs exact-circle authority.",
    readRoles: ALL_ROLES,
    fields: [
      "id",
      "name",
      "description",
      "category",
      "privacy",
      "image",
      "color",
      "createdAt",
      "updatedAt",
      "memberCount",
      "postCount",
      "paused",
    ],
    scope: "circleId",
    scopedFields: ["welcomeMessage", "rules", "pinnedPostId"],
    nativeActions: ["circle.home", "circle.pin", "circle.pause"],
  },
  comments: {
    classification: "scoped",
    description:
      "Comment moderation projection requires an exact authorized post scope.",
    readRoles: ALL_ROLES,
    fields: ["id", "postId", "text", "createdAt", "updatedAt"],
    scope: "postId",
    nativeActions: [],
  },
  conversationParticipants: {
    classification: "protected",
    description:
      "Direct and circle-message participation is private; metadata only.",
    readRoles: [],
    fields: [],
    nativeActions: [],
  },
  conversations: {
    classification: "protected",
    description:
      "Direct-message/circle conversation topology is private; metadata only.",
    readRoles: [],
    fields: [],
    nativeActions: [],
  },
  follows: {
    classification: "aggregate",
    description:
      "Social graph edges are protected; only de-identified totals are available.",
    readRoles: ALL_ROLES,
    fields: ["total", "createdToday"],
    nativeActions: [],
  },
  liveChat: {
    classification: "scoped",
    description:
      "Live chat is available only for a selected stream to a currently authorized moderator; analysts receive no rows.",
    readRoles: OPERATORS,
    fields: ["id", "streamId", "userName", "avatar", "text", "createdAt"],
    scope: "streamId",
    nativeActions: [],
  },
  liveSignals: {
    classification: "protected",
    description:
      "WebRTC signaling payloads and routing are protected; metadata only.",
    readRoles: [],
    fields: [],
    nativeActions: [],
  },
  liveViewers: {
    classification: "aggregate",
    description:
      "Presence is aggregate-only and uses the native 30-second viewer lease freshness rule.",
    readRoles: ALL_ROLES,
    fields: ["streamId", "activeViewerCount"],
    scope: "streamId",
    nativeActions: [],
  },
  memberships: {
    classification: "scoped",
    description:
      "Membership and pending-application rows require selected-circle owner/moderator authority.",
    readRoles: OPERATORS,
    fields: [
      "id",
      "circleId",
      "userId",
      "role",
      "createdAt",
      "updatedAt",
      "name",
      "handle",
      "avatar",
    ],
    scope: "circleId",
    nativeActions: [
      "membership.approve",
      "membership.role",
      "membership.remove",
    ],
  },
  messages: {
    classification: "protected",
    description: "Message bodies and attachments are private; metadata only.",
    readRoles: [],
    fields: [],
    nativeActions: [],
  },
  moderationActions: {
    classification: "scoped",
    description:
      "Immutable moderation actions require exact authorized parent-case scope.",
    readRoles: OPERATORS,
    fields: ["id", "caseId", "decision", "note", "createdAt", "reviewerName"],
    scope: "caseId",
    nativeActions: [],
  },
  moderationCases: {
    classification: "scoped",
    description:
      "Moderation case queue requires exact selected-circle owner/moderator authority.",
    readRoles: OPERATORS,
    fields: [
      "id",
      "circleId",
      "postId",
      "sourcePostId",
      "status",
      "reportCount",
      "currentOpenReportCount",
      "reviewThreshold",
      "reviewRequired",
      "reasons",
      "createdAt",
      "lastReportedAt",
      "resolvedAt",
    ],
    scope: "circleId",
    nativeActions: ["moderation.resolve"],
  },
  posts: {
    classification: "directory",
    description:
      "Public posts are browseable; private text/media require source-admin or exact-circle owner/moderator authority.",
    readRoles: ALL_ROLES,
    fields: [
      "id",
      "authorId",
      "circleId",
      "text",
      "mediaType",
      "createdAt",
      "updatedAt",
      "reactionCount",
      "commentCount",
      "takenDown",
    ],
    scope: "circleId",
    nativeActions: ["post.takedown", "post.restore"],
  },
  profiles: {
    classification: "directory",
    description:
      "Public-profile projection only; onboarding interests and progress are never selected.",
    readRoles: OWNERS_AND_ADMINS,
    fields: [
      "userId",
      "name",
      "handle",
      "bio",
      "avatar",
      "cover",
      "createdAt",
      "updatedAt",
    ],
    nativeActions: ["profile.correct"],
  },
  reactions: {
    classification: "aggregate",
    description:
      "Reaction identities are protected; only visible-content totals are available.",
    readRoles: ALL_ROLES,
    fields: ["postId", "type", "total"],
    scope: "postId",
    nativeActions: [],
  },
  reports: {
    classification: "scoped",
    description:
      "Report reasons require a selected, authorized post scope and never include reporter identity.",
    readRoles: OPERATORS,
    fields: [
      "id",
      "postId",
      "reason",
      "createdAt",
      "updatedAt",
      "currentOpenReportCount",
      "reviewThreshold",
      "reviewRequired",
    ],
    scope: "postId",
    nativeActions: [],
  },
  socialSeedMarkers: {
    classification: "protected",
    description:
      "Seed-system markers are internal operational state; metadata only.",
    readRoles: [],
    fields: [],
    nativeActions: [],
  },
  socialUploads: {
    classification: "aggregate",
    description:
      "Upload health is aggregate-only; storage keys and URLs are never selected.",
    readRoles: ALL_ROLES,
    fields: ["mimeType", "total", "bytes", "claimed"],
    nativeActions: [],
  },
  streams: {
    classification: "directory",
    description:
      "Public stream projection; private stream metadata requires exact authority and viewer identity remains aggregate-only.",
    readRoles: ALL_ROLES,
    fields: [
      "id",
      "title",
      "circleId",
      "thumbnail",
      "status",
      "createdAt",
      "endedAt",
      "activeViewerCount",
      "hostId",
      "hostName",
      "cohostSummary",
      "chatMuteSummary",
    ],
    scope: "streamId",
    nativeActions: ["stream.forceEnd", "stream.removeCohost"],
  },
  users: {
    classification: "directory",
    description:
      "Owner/admin user directory with no openId export and no private behavior joins.",
    readRoles: OWNERS_AND_ADMINS,
    fields: [
      "id",
      "name",
      "role",
      "createdAt",
      "lastSignedIn",
      "profileName",
      "handle",
      "avatar",
      "postCount",
      "circleCount",
      "suspended",
      "operatorVerified",
    ],
    nativeActions: ["user.suspend", "user.unsuspend", "user.verification"],
  },
};

/** Compile-time assertion that every supported native action is intentionally surfaced in policy. */
const policyNativeActions = new Set<NativeAction["type"]>(
  Object.values(TABLE_POLICIES).flatMap(policy => policy.nativeActions)
);
const expectedNativeActions: NativeAction["type"][] = [
  "profile.correct",
  "circle.home",
  "circle.pin",
  "membership.approve",
  "membership.role",
  "membership.remove",
  "moderation.resolve",
  "stream.forceEnd",
  "stream.removeCohost",
  "user.suspend",
  "user.unsuspend",
  "user.verification",
  "circle.pause",
];
for (const action of expectedNativeActions) {
  if (!policyNativeActions.has(action)) {
    throw new Error(`Missing native action policy for ${action}`);
  }
}
