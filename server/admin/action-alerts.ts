import type { AdminIdentity } from "./types";

/**
 * High-signal alerting on sensitive admin actions.
 *
 * The audit table is append-only and tamper-resistant, but a log nobody
 * watches is a record, not a defense. This module emits a structured
 * `console.error` line for the actions that matter (operator lifecycle,
 * settings changes), which any log-based alerting (log drain, CloudWatch
 * alarm on pattern match, etc.) can key off. Keep it synchronous and
 * best-effort: alerting must never break or delay the action itself.
 */
export type AdminActionType =
  | "settings.update"
  | "operator.save"
  | "operator.revoke"
  | string;

export function alertOnAdminAction(input: {
  action: AdminActionType;
  actor: Pick<AdminIdentity, "operatorId" | "name" | "role">;
  targetKind: string;
  targetId: string;
  requestId: string;
  outcome: "applied" | "conflict";
}): void {
  const line = {
    event: "circles_admin.sensitive_action",
    action: input.action,
    actor_operator_id: input.actor.operatorId,
    actor_name: input.actor.name,
    actor_role: input.actor.role,
    target_kind: input.targetKind,
    target_id: input.targetId,
    request_id: input.requestId,
    outcome: input.outcome,
    at: new Date().toISOString(),
  };
  // console.error (not warn) so default log-level filters keep it visible.
  console.error(JSON.stringify(line));
}
