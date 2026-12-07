// Author: Grok
import { randomUUID } from "node:crypto";
import {
  validateAppealReview,
  type AppealReview,
} from "@shared/workflow/appeals";
import { NUMERIC_ID } from "@shared/workflow/text";
import type { AdminIdentity, AdminTransactionalPool } from "../types";
import {
  ACTOR_ROLES,
  appendAudit,
  badRequest,
  iso,
  text,
  translateConstraint,
  withWorkflowTx,
  type Row,
} from "./authority";

const MAX_POSTS_PER_REQUEST = 50;

function toReview(row: Row): AppealReview {
  return {
    id: text(row.id),
    postId: text(row.post_id),
    reviewerOperatorId: text(row.reviewer_operator_id),
    reviewerName: text(row.reviewer_name),
    stance: text(row.stance) as AppealReview["stance"],
    note: text(row.note),
    createdAt: iso(row.created_at),
  };
}

const SELECT = `
  SELECT r.id::text, r.post_id, r.reviewer_operator_id::text,
         o.name AS reviewer_name, r.stance, r.note, r.created_at
    FROM circles_admin.appeal_reviews r
    JOIN circles_admin.operators o ON o.id = r.reviewer_operator_id`;

/** Parses `?postIds=1,2,3` into a bounded list of canonical ids. */
export function parsePostIds(value: unknown): string[] {
  if (typeof value !== "string" || value === "") return [];
  const ids = value.split(",");
  if (
    ids.length > MAX_POSTS_PER_REQUEST ||
    ids.some(id => !NUMERIC_ID.test(id))
  )
    throw badRequest("Post ids are invalid");
  return Array.from(new Set(ids));
}

export async function listAppealReviews(
  pool: AdminTransactionalPool,
  actor: AdminIdentity,
  postIds: string[]
): Promise<AppealReview[]> {
  if (postIds.length === 0) return [];
  return withWorkflowTx(pool, actor, ACTOR_ROLES, async client => {
    const result = await client.query<Row>(
      `${SELECT} WHERE r.post_id = ANY($1::text[]) ORDER BY r.created_at, r.id`,
      [postIds]
    );
    return result.rows.map(toReview);
  });
}

/**
 * Records one operator's opinion on a held post's appeal. This is advisory: the
 * console cannot read the mobile moderation-appeals source, so it neither proves
 * an appeal exists nor decides one. The restore itself remains the existing
 * post.restore action with its own role check and confirmation.
 */
export async function submitAppealReview(
  pool: AdminTransactionalPool,
  actor: AdminIdentity,
  raw: unknown
): Promise<AppealReview[]> {
  const parsed = validateAppealReview(raw);
  if (!parsed.ok) throw badRequest(parsed.error);
  const { postId, stance, note } = parsed.value;
  return withWorkflowTx(pool, actor, ACTOR_ROLES, async (client, ctx) => {
    try {
      await client.query(
        `INSERT INTO circles_admin.appeal_reviews
           (id, post_id, reviewer_operator_id, stance, note)
         VALUES ($1::uuid, $2, $3::uuid, $4, $5)`,
        [randomUUID(), postId, ctx.actor.operatorId, stance, note]
      );
    } catch (error) {
      return translateConstraint(error, {
        unique: "You have already reviewed this appeal",
        check: "That review was not accepted",
      });
    }
    await appendAudit(client, ctx, {
      action: "appeal_review.submit",
      targetKind: "post",
      targetId: postId,
      note: "Appeal review recorded",
      metadata: { stance },
    });
    const all = await client.query<Row>(
      `${SELECT} WHERE r.post_id = $1 ORDER BY r.created_at, r.id`,
      [postId]
    );
    return all.rows.map(toReview);
  });
}
