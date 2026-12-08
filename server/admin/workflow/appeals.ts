import { randomUUID } from "node:crypto";
import {
  SOURCE_APPEAL_STATUSES,
  validateAppealReview,
  type AppealReview,
  type SourceAppealRead,
  type SourceAppealStatus,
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

const INT4_MAX = 2147483647;
const SOURCE_STATUSES = new Set<string>(SOURCE_APPEAL_STATUSES);

/**
 * Reads the newest source appeal for a post and returns only its status.
 * A missing reader is "unavailable", which is not the same as no appeal.
 * This does not decide the appeal and does not select the author or the text.
 */
export async function readPostAppealStatus(
  pool: AdminTransactionalPool,
  actor: AdminIdentity,
  rawPostId: unknown
): Promise<SourceAppealRead> {
  if (typeof rawPostId !== "string" || !NUMERIC_ID.test(rawPostId))
    throw badRequest("Post id is invalid");
  const postId = Number(rawPostId);
  if (!Number.isInteger(postId) || postId > INT4_MAX)
    throw badRequest("Post id is invalid");
  return withWorkflowTx(pool, actor, ACTOR_ROLES, async client => {
    try {
      const result = await client.query<{ status: unknown }>(
        `SELECT circles_admin.read_post_appeal_status($1::integer) AS status`,
        [postId]
      );
      const status = result.rows[0]?.status;
      if (status === null || status === undefined)
        return { available: true, status: "none" };
      if (typeof status === "string" && SOURCE_STATUSES.has(status))
        return { available: true, status: status as SourceAppealStatus };
      return { available: false };
    } catch (error) {
      const code =
        typeof error === "object" && error && "code" in error
          ? String((error as { code?: unknown }).code)
          : "";
      // 42883 undefined_function, 42P01 undefined_table: the reader is not installed.
      if (code === "42883" || code === "42P01") return { available: false };
      throw error;
    }
  });
}

/**
 * Records one operator's opinion on a held post's appeal. This is advisory.
 * The source status is read separately and is not changed here. Restoring the
 * post remains the existing post.restore action with its own role check.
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
