// Author: Grok
/**
 * Alerting on sensitive administrative actions.
 *
 * The audit log is append-only and tamper-resistant, but nothing watched it:
 * an operator revocation or a role change was recorded and silently applied.
 * Each sensitive event is emitted as a structured warn line (for log-based
 * alerting) and, when CIRCLES_ADMIN_SENSITIVE_ACTION_WEBHOOK_URL is configured,
 * delivered fire-and-forget to that webhook so it can page a human (Slack
 * incoming webhook, incident tool, etc). Delivery failure never blocks or
 * fails the administrative action itself: the log line already happened.
 */

export type SensitiveAdminActionEvent = {
  kind: "operator.create" | "operator.role-change" | "operator.revoke";
  actorOperatorId: string;
  actorName: string;
  targetOperatorId: string;
  requestId: string;
  role?: string;
  previousRole?: string;
};

const WEBHOOK_TIMEOUT_MS = 2_000;

export function notifySensitiveAdminAction(
  event: SensitiveAdminActionEvent
): void {
  console.warn("Circles admin sensitive action:", JSON.stringify(event));
  const webhook = process.env.CIRCLES_ADMIN_SENSITIVE_ACTION_WEBHOOK_URL;
  if (!webhook) return;
  // Fire-and-forget: an alerting outage must never fail the admin action, and
  // the request is never held open for the delivery attempt.
  fetch(webhook, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(event),
    signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
  }).catch(() => {
    /* delivery is best-effort; the structured log line is the durable record */
  });
}
