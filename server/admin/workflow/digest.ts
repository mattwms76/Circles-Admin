// Author: Grok
import { ATTENTION_HOURS, buildSafetyDigest } from "@shared/workflow/digest";
import { sendDigestText } from "../posture-alerts";
import type { AdminIdentity, AdminTransactionalPool } from "../types";
import { MANAGER_ROLES, withWorkflowTx, type Row } from "./authority";

/**
 * Builds and sends the safety digest to the configured digest webhook. There is
 * deliberately no in-process timer: a scheduler inside a replicated web process
 * would send once per replica. A deployment schedules this operator-authenticated
 * request externally, the same way it schedules the posture digest.
 */
export async function sendSafetyDigest(
  pool: AdminTransactionalPool,
  actor: AdminIdentity,
  now: Date = new Date()
): Promise<{ sent: boolean; preview: string }> {
  const attentionMs = ATTENTION_HOURS * 3_600_000;
  const attentionDays = Math.round(ATTENTION_HOURS / 24);
  const facts = await withWorkflowTx(
    pool,
    actor,
    MANAGER_ROLES,
    async client => {
      const reports = await client.query<Row>(
        `SELECT count(*)::int AS open,
              count(*) FILTER (WHERE "createdAt" <= $1::timestamptz)::int AS waiting
         FROM circles_app."safetyReports" WHERE status = 'open'`,
        [new Date(now.getTime() - attentionMs).toISOString()]
      );
      const handoffs = await client.query<Row>(
        `SELECT count(*)::int AS cases,
              count(DISTINCT assignee_operator_id)::int AS reviewers
         FROM circles_admin.review_handoffs`
      );
      return {
        generatedAt: now.toISOString(),
        openReports: Number(reports.rows[0]?.open ?? 0),
        openReportsNeedingAttention: Number(reports.rows[0]?.waiting ?? 0),
        attentionDays,
        claimedCases: Number(handoffs.rows[0]?.cases ?? 0),
        assigneesWithCases: Number(handoffs.rows[0]?.reviewers ?? 0),
      };
    }
  );
  const preview = buildSafetyDigest(facts);
  return { sent: sendDigestText(preview), preview };
}
