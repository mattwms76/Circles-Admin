// Author: Grok
import type { AdminOperator, AdminSnapshot } from "@shared/admin";

/** Explanatory UI only; existing can() and server checks remain authoritative. */
export function teamActionUnavailable({
  action,
  operator,
  actor,
  connection,
  busy,
  allowed,
}: {
  action: "edit" | "revoke" | "provision";
  operator?: AdminOperator;
  actor: AdminSnapshot["actor"];
  connection: AdminSnapshot["connection"];
  busy: boolean;
  allowed: boolean;
}): string {
  const label =
    action === "edit" ? "Edit" : action === "revoke" ? "Revoke" : "Provision";
  if (operator?.role === "owner")
    return `${label} unavailable: owner accounts are protected.`;
  if (
    operator &&
    ((Boolean(actor.openId) && operator.openId === actor.openId) ||
      operator.id === (actor.operatorId ?? actor.id))
  )
    return `${label} unavailable: your own operator account is protected.`;
  if (action === "revoke" && operator?.status === "revoked")
    return "Revoke unavailable: access is already revoked.";
  if (busy)
    return `${label} unavailable: another action is pending. Wait for it to finish.`;
  if (!connection.ready || !connection.writesReady)
    return `${label} unavailable: the connection is not ready for writes.`;
  if (!allowed)
    return `${label} unavailable: your current role does not permit this action.`;
  return "";
}
