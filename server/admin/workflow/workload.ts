// Author: Grok
import { REVIEW_HANDOFF_MAX_OPEN_CLAIMS } from "../review-handoffs";
import type { AdminIdentity, AdminTransactionalPool } from "../types";
import {
  MANAGER_ROLES,
  iso,
  text,
  withWorkflowTx,
  type Row,
} from "./authority";

export interface ReviewerWorkload {
  operatorId: string;
  name: string;
  role: string;
  claimedCases: number;
  oldestClaimAt: string | null;
}

export interface WorkloadReport {
  capacity: number;
  reviewers: ReviewerWorkload[];
}

/**
 * Who holds how many claimed review cases. Counts and the oldest claim only: no
 * case content, circle or subject. Every active operator that can take review
 * work is listed, including those with nothing claimed, so an idle reviewer is as
 * visible as a busy one. Reassigning uses the existing review handoff action.
 */
export async function loadReviewerWorkload(
  pool: AdminTransactionalPool,
  actor: AdminIdentity
): Promise<WorkloadReport> {
  return withWorkflowTx(pool, actor, MANAGER_ROLES, async client => {
    const result = await client.query<Row>(
      `SELECT o.id::text AS operator_id, o.name, o.role,
              count(h.case_id)::int AS claimed,
              min(h.claimed_at) AS oldest_claim_at
         FROM circles_admin.operators o
         LEFT JOIN circles_admin.review_handoffs h ON h.assignee_operator_id = o.id
        WHERE o.status = 'active' AND o.role IN ('owner', 'admin', 'moderator')
        GROUP BY o.id, o.name, o.role
        ORDER BY claimed DESC, o.name
        LIMIT 100`
    );
    return {
      capacity: REVIEW_HANDOFF_MAX_OPEN_CLAIMS,
      reviewers: result.rows.map(row => ({
        operatorId: text(row.operator_id),
        name: text(row.name),
        role: text(row.role),
        claimedCases: Number(row.claimed ?? 0),
        oldestClaimAt: row.oldest_claim_at ? iso(row.oldest_claim_at) : null,
      })),
    };
  });
}
