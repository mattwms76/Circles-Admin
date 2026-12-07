// Author: Grok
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

/**
 * Optional second delivery channel. When set, each alert is also POSTed to
 * this URL (a Slack incoming webhook or incident tool). Delivery is
 * best-effort with a short timeout: a webhook failure must never fail or
 * delay the admin action that produced the alert, and nothing sensitive
 * (operator emails, session data) is included in the payload.
 */
function deliveryUrl(): string | null {
  const value = process.env.CIRCLES_ADMIN_SENSITIVE_ACTION_WEBHOOK_URL;
  return value && value.startsWith("https://") ? value : null;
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
  /** Present when the action ran inside a window opened by an earlier step-up. */
  stepUpWindow?: true;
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
    stepUpWindow?: true;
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
    ...(context.stepUpWindow ? { stepUpWindow: true as const } : {}),
    at: new Date().toISOString(),
  };
  emit(JSON.stringify(alert));
  const url = deliveryUrl();
  if (!url) return;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3_000);
  void fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      text: `Circles admin: ${action.type} on ${context.targetKind} ${context.targetId} by ${context.actorRole} (request ${context.requestId})`,
    }),
    signal: controller.signal,
  })
    .then(response => {
      if (!response.ok)
        console.warn(
          `AUDIT-ALERT webhook delivery failed with status ${response.status}`
        );
    })
    .catch(() => {
      // Best-effort by contract: a webhook outage is logged, never thrown.
      console.warn("AUDIT-ALERT webhook delivery failed to connect");
    })
    .finally(() => clearTimeout(timeout));
}

/**
 * Operator-visible signals for write pressure. A budget rejection means someone, or a script
 * acting for someone, is hitting an admin write faster than a person would; an audit export means
 * a bulk read left the console. Both go to the same structured line and the same webhook as the
 * sensitive-action alerts, so there is one place to watch.
 */
export type AdminPressureAlert =
  | {
      alert: "circles-admin-budget-rejected";
      route: string;
      actorOperatorId: string;
      actorRole: string;
      at: string;
    }
  | {
      alert: "circles-admin-audit-export";
      actorOperatorId: string;
      actorRole: string;
      rowCap: number | null;
      at: string;
    };

function deliverPressureAlert(
  alert: AdminPressureAlert,
  emit: (line: string) => void
): void {
  emit(JSON.stringify(alert));
  const url = deliveryUrl();
  if (!url) return;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3_000);
  const text =
    alert.alert === "circles-admin-budget-rejected"
      ? `Circles admin: write budget exhausted on ${alert.route} for ${alert.actorRole}`
      : `Circles admin: audit export by ${alert.actorRole}${alert.rowCap ? ` (cap ${alert.rowCap} rows)` : ""}`;
  void fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text }),
    signal: controller.signal,
  })
    .catch(() => {
      // Best-effort by contract: a webhook outage is logged, never thrown.
      console.warn("AUDIT-ALERT webhook delivery failed to connect");
    })
    .finally(() => clearTimeout(timeout));
}

export function emitBudgetRejectionAlert(
  context: { route: string; actorOperatorId: string; actorRole: string },
  emit: (line: string) => void = line => console.warn(line)
): void {
  deliverPressureAlert(
    {
      alert: "circles-admin-budget-rejected",
      route: context.route,
      actorOperatorId: context.actorOperatorId,
      actorRole: context.actorRole,
      at: new Date().toISOString(),
    },
    emit
  );
}

export function emitAuditExportAlert(
  context: {
    actorOperatorId: string;
    actorRole: string;
    rowCap: number | null;
  },
  emit: (line: string) => void = line => console.warn(line)
): void {
  deliverPressureAlert(
    {
      alert: "circles-admin-audit-export",
      actorOperatorId: context.actorOperatorId,
      actorRole: context.actorRole,
      rowCap: context.rowCap,
      at: new Date().toISOString(),
    },
    emit
  );
}
