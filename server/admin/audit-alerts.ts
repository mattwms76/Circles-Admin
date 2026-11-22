import type { AdminAction } from "@shared/admin";

/**
 * Action types whose successful application changes who can administer the
 * console or the platform-wide behavior it enforces. The append-only audit
 * table records everything, but a record nobody watches is not a defense:
 * these events are additionally emitted as structured alert lines so the
 * deployment's log pipeline can route them to whoever owns operator trust.
 */
const SENSITIVE_ACTION_TYPES: ReadonlySet<AdminAction["type"]> = new Set([
  "operator.save",
  "operator.revoke",
  "settings.update",
]);

export function isSensitiveAdminActionType(type: AdminAction["type"]): boolean {
  return SENSITIVE_ACTION_TYPES.has(type);
}

export type SensitiveAuditAlert = {
  alert: "circles-admin-sensitive-action";
  action: AdminAction["type"];
  targetKind: string;
  targetId: string;
  actorOperatorId: string;
  actorRole: string;
  requestId: string;
  /** Present only when the request carried a verified fresh step-up bearer. */
  stepUpVerified?: true;
  at: string;
};

/**
 * Emits one structured line per sensitive, committed admin action. Kept
 * deliberately inert otherwise: routine moderation actions stay in the audit
 * table only, and a failed action never alerts (nothing was committed).
 */
export function maybeEmitSensitiveActionAlert(
  action: AdminAction,
  context: {
    targetKind: string;
    targetId: string;
    actorOperatorId: string;
    actorRole: string;
    requestId: string;
    stepUpVerified?: true;
  },
  emit: (line: string) => void = line => console.warn(line)
): void {
  if (!SENSITIVE_ACTION_TYPES.has(action.type)) return;
  const alert: SensitiveAuditAlert = {
    alert: "circles-admin-sensitive-action",
    action: action.type,
    targetKind: context.targetKind,
    targetId: context.targetId,
    actorOperatorId: context.actorOperatorId,
    actorRole: context.actorRole,
    requestId: context.requestId,
    ...(context.stepUpVerified ? { stepUpVerified: true as const } : {}),
    at: new Date().toISOString(),
  };
  emit(JSON.stringify(alert));
}
