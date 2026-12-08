import type { AdminRole } from "./admin";
import { ADMIN_ROLES } from "./admin";
import type { CatalogTable, TablePolicy } from "./parity";

const ALL_ROLES: AdminRole[] = [...ADMIN_ROLES];

/**
 * Dispositions for the app tables that are not part of the historical
 * 27-table data allowlist. Readable tables stay inside an existing scope.
 * Message side tables stay metadata-only.
 */
export const CATALOG_TABLE_POLICIES: Record<CatalogTable, TablePolicy> = {
  circleEvents: {
    classification: "scoped",
    description:
      "Circle events are readable only inside an exact authorized circle.",
    readRoles: ALL_ROLES,
    fields: [
      "id",
      "circleId",
      "title",
      "description",
      "location",
      "startsAt",
      "endsAt",
      "createdAt",
    ],
    scope: "circleId",
    nativeActions: [],
  },
  circleEventRsvps: {
    classification: "aggregate",
    description:
      "RSVP totals for events in one circle. Member identities are omitted.",
    readRoles: ALL_ROLES,
    fields: ["eventId", "status", "total"],
    scope: "circleId",
    nativeActions: [],
  },
  postMediaAlts: {
    classification: "scoped",
    description:
      "The author's media description for one post, inside that post's scope.",
    readRoles: ALL_ROLES,
    fields: ["postId", "alt", "updatedAt"],
    scope: "postId",
    nativeActions: [],
  },
  messageReactions: {
    classification: "protected",
    description:
      "Per-person emoji reactions on messages. Metadata only; no row browser.",
    readRoles: [],
    fields: [],
    nativeActions: [],
  },
  messageReplies: {
    classification: "protected",
    description:
      "Which message a reply quotes. Metadata only; message text stays protected.",
    readRoles: [],
    fields: [],
    nativeActions: [],
  },
  conversationMutes: {
    classification: "protected",
    description: "A member's per-conversation push mute. Metadata only.",
    readRoles: [],
    fields: [],
    nativeActions: [],
  },
  commentClientIds: {
    classification: "protected",
    description:
      "Idempotency receipts for queued comments. Metadata only; no comment text.",
    readRoles: [],
    fields: [],
    nativeActions: [],
  },
};
