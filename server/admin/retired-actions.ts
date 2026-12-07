// Author: Grok
import type { AdminAction } from "@shared/admin";

/**
 * These action names remain in the shared AdminAction union exclusively for the
 * client-only demo reducer. They must never reach a live control-plane lookup
 * or desired-state overlay. Live source changes are exposed only as named
 * native operations with their own exact-resource authorization.
 */
export const RETIRED_LIVE_ADMIN_ACTION_TYPES = [
  "user.status",
  "user.verify",
  "circle.status",
  "post.status",
  "report.resolve",
  "stream.end",
] as const satisfies readonly AdminAction["type"][];

export type RetiredLiveAdminActionType =
  (typeof RETIRED_LIVE_ADMIN_ACTION_TYPES)[number];

const RETIRED_LIVE_ADMIN_ACTION_MESSAGES: Record<
  RetiredLiveAdminActionType,
  string
> = {
  "user.status":
    "Legacy user account-state actions are unavailable; use named source operations",
  "user.verify":
    "Legacy user account-state actions are unavailable; use named source operations",
  "circle.status":
    "Legacy circle state actions are unavailable; use named source operations",
  "post.status":
    "Legacy post state actions are unavailable; use named source operations",
  "report.resolve":
    "Legacy report resolution is unavailable; use the scoped moderation.resolve operation in the Mobile data workspace",
  "stream.end":
    "Legacy stream ending is unavailable; use the native stream force-end operation",
};

/**
 * I/O-free raw action-type check for the REST boundary. Call it only after the
 * Origin/header/content-type gate, but before authentication or pool lookup.
 */
export function isRetiredLiveAdminActionType(
  actionType: unknown
): actionType is RetiredLiveAdminActionType {
  return (
    typeof actionType === "string" &&
    (RETIRED_LIVE_ADMIN_ACTION_TYPES as readonly string[]).includes(actionType)
  );
}

export function retiredLiveAdminActionMessage(
  actionType: RetiredLiveAdminActionType
): string {
  return RETIRED_LIVE_ADMIN_ACTION_MESSAGES[actionType];
}
