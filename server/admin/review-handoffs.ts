// Author: Grok
import {
  REVIEW_HANDOFFS_MAX_LIMIT,
  type ReviewHandoffAction,
  type ReviewHandoffItem,
  type ReviewHandoffListInput,
  type ReviewHandoffListResponse,
  type ReviewHandoffUpdateInput,
  type ReviewHandoffUpdateResponse,
} from "../../shared/enhancements/review-handoffs";
import {
  enhancementTransaction,
  requireEnhancementActor,
} from "./enhancement-auth";
import { createHash, randomUUID } from "node:crypto";
import { AdminServiceError } from "./service";
import type {
  AdminIdentity,
  AdminQueryClient,
  AdminTransactionalPool,
} from "./types";

const SOURCE_INT_MAX = 2_147_483_647;

// Structural extensions until the parent integrates the shared DTO descriptor.
// These are ordinary checked types, not casts hiding a missing shared contract.
export type ReviewHandoffOrigin = "legacy" | "self" | "assigned";
export type OriginReviewHandoffItem = ReviewHandoffItem & {
  claimOrigin: ReviewHandoffOrigin | null;
};
type OriginListResponse = Omit<ReviewHandoffListResponse, "items"> & {
  items: OriginReviewHandoffItem[];
};
type OriginUpdateResponse = Omit<ReviewHandoffUpdateResponse, "item"> & {
  item: OriginReviewHandoffItem;
};

type ParsedListInput = {
  circleId: number;
  limit: number;
};

type ParsedUpdateInput = {
  circleId: number;
  caseId: number;
  action: ReviewHandoffAction;
  assigneeOperatorId?: string;
};

type CircleAuthority = {
  sourceUserId: number;
};

type ReviewAuthority = CircleAuthority & {
  operatorId: string;
  name: string;
  role: string;
};

type PgConcurrencyError = {
  code?: unknown;
  constraint?: unknown;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sourceId(value: unknown, field: string): number {
  if (typeof value !== "string" || !/^[1-9][0-9]{0,9}$/.test(value)) {
    throw new AdminServiceError(400, `Invalid ${field}`);
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed > SOURCE_INT_MAX) {
    throw new AdminServiceError(400, `Invalid ${field}`);
  }
  return parsed;
}

function listLimit(value: unknown): number {
  if (value === undefined) return REVIEW_HANDOFFS_MAX_LIMIT;
  const normalized =
    typeof value === "number"
      ? String(value)
      : typeof value === "string"
        ? value
        : "";
  if (!/^[1-9][0-9]{0,1}$/.test(normalized)) {
    throw new AdminServiceError(400, "Invalid review handoff limit");
  }
  const parsed = Number(normalized);
  if (!Number.isSafeInteger(parsed) || parsed > REVIEW_HANDOFFS_MAX_LIMIT) {
    throw new AdminServiceError(400, "Invalid review handoff limit");
  }
  return parsed;
}

/** Parses the required exact-circle list scope; there is intentionally no broad queue. */
export function parseReviewHandoffListInput(input: unknown): ParsedListInput {
  if (
    !isRecord(input) ||
    Object.keys(input).some(key => key !== "circleId" && key !== "limit")
  ) {
    throw new AdminServiceError(400, "Invalid review handoff scope");
  }
  return {
    circleId: sourceId(input.circleId, "circle identifier"),
    limit: listLimit(input.limit),
  };
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Parses a claim, a release, or an assignment to a named teammate. Claim and
 * release are self-only: callers cannot supply an identity. Assignment takes
 * one candidate id, which the server validates against the database before
 * anything is written.
 */
export function parseReviewHandoffUpdateInput(
  input: unknown
): ParsedUpdateInput {
  const keys = isRecord(input) ? Object.keys(input) : [];
  const allowed = (key: string) =>
    key === "circleId" ||
    key === "caseId" ||
    key === "action" ||
    key === "assigneeOperatorId";
  if (
    !isRecord(input) ||
    !["circleId", "caseId", "action"].every(key => keys.includes(key)) ||
    keys.some(key => !allowed(key))
  ) {
    throw new AdminServiceError(400, "Invalid review handoff request");
  }
  if (
    input.action !== "claim" &&
    input.action !== "release" &&
    input.action !== "assign"
  ) {
    throw new AdminServiceError(400, "Invalid review handoff action");
  }
  const hasAssignee = keys.includes("assigneeOperatorId");
  if ((input.action === "assign") !== hasAssignee) {
    throw new AdminServiceError(400, "Invalid review handoff request");
  }
  let assigneeOperatorId: string | undefined;
  if (hasAssignee) {
    if (
      typeof input.assigneeOperatorId !== "string" ||
      !UUID_PATTERN.test(input.assigneeOperatorId)
    )
      throw new AdminServiceError(
        400,
        "Choose a reviewer to assign the case to"
      );
    assigneeOperatorId = input.assigneeOperatorId.toLowerCase();
  }
  return {
    circleId: sourceId(input.circleId, "circle identifier"),
    caseId: sourceId(input.caseId, "moderation case identifier"),
    action: input.action,
    assigneeOperatorId,
  };
}

/**
 * Prepared-only readiness probe. It uses catalog metadata only and does not
 * inspect any handoff or source row, so a missing additive migration fails
 * closed without a synthetic in-memory workset.
 */
export async function checkReviewHandoffStorage(
  pool: AdminQueryClient
): Promise<boolean> {
  const result = await pool.query(
    `SELECT EXISTS (
       SELECT 1
       FROM pg_catalog.pg_class relation
       JOIN pg_catalog.pg_namespace namespace ON namespace.oid = relation.relnamespace
       WHERE namespace.nspname = 'circles_admin'
         AND relation.relname = 'review_handoffs'
         AND relation.relkind = 'r'
         AND pg_get_userbyid(relation.relowner) = 'postgres'
         AND EXISTS (SELECT 1 FROM pg_catalog.pg_roles owner_role
           WHERE owner_role.oid = relation.relowner AND NOT owner_role.rolsuper
             AND owner_role.rolcreaterole AND owner_role.rolbypassrls)
         AND (SELECT count(*) FROM pg_catalog.pg_attribute attribute
              WHERE attribute.attrelid = relation.oid AND attribute.attnum > 0 AND NOT attribute.attisdropped) = 5
         AND NOT EXISTS (
           SELECT 1 FROM (VALUES ('case_id',23),('circle_id',23),('assignee_operator_id',2950),('claimed_at',1184),('claim_origin',25)) expected(name,type_oid)
           LEFT JOIN pg_catalog.pg_attribute attribute ON attribute.attrelid = relation.oid AND attribute.attname = expected.name AND NOT attribute.attisdropped
           WHERE attribute.attnum IS NULL OR attribute.atttypid <> expected.type_oid OR NOT attribute.attnotnull OR attribute.atttypmod <> -1
              OR attribute.attidentity <> '' OR attribute.attgenerated <> ''
              OR attribute.attacl IS NOT NULL
         )
         AND EXISTS (SELECT 1 FROM pg_catalog.pg_attrdef defaults
           JOIN pg_catalog.pg_attribute attribute ON attribute.attrelid = defaults.adrelid AND attribute.attnum = defaults.adnum
           WHERE defaults.adrelid = relation.oid AND attribute.attname = 'claimed_at' AND pg_get_expr(defaults.adbin,defaults.adrelid) = 'now()')
         AND (SELECT count(*) FROM pg_catalog.pg_attrdef defaults WHERE defaults.adrelid = relation.oid) = 2
         AND EXISTS (SELECT 1 FROM pg_catalog.pg_attrdef defaults
           JOIN pg_catalog.pg_attribute attribute ON attribute.attrelid = defaults.adrelid AND attribute.attnum = defaults.adnum
           WHERE defaults.adrelid = relation.oid AND attribute.attname = 'claim_origin'
             AND pg_get_expr(defaults.adbin,defaults.adrelid) = '''legacy''::text')
         AND (SELECT count(*) FROM pg_catalog.pg_constraint constraint_row WHERE constraint_row.conrelid = relation.oid) = 5
         AND EXISTS (SELECT 1 FROM pg_catalog.pg_constraint origin_check
           WHERE origin_check.conrelid = relation.oid AND origin_check.conname = 'review_handoffs_claim_origin_check'
             AND origin_check.contype = 'c' AND origin_check.convalidated AND NOT origin_check.connoinherit
             AND pg_get_expr(origin_check.conbin, origin_check.conrelid) =
               '(claim_origin = ANY (ARRAY[''legacy''::text, ''self''::text, ''assigned''::text]))')
         AND EXISTS (SELECT 1 FROM pg_catalog.pg_constraint primary_key
           WHERE primary_key.conrelid = relation.oid AND primary_key.contype = 'p' AND primary_key.convalidated AND NOT primary_key.condeferrable
             AND primary_key.conkey = ARRAY[(SELECT attnum FROM pg_catalog.pg_attribute WHERE attrelid = relation.oid AND attname = 'case_id')])
         AND (SELECT count(*) FROM pg_catalog.pg_constraint fk WHERE fk.conrelid = relation.oid AND fk.contype = 'f') = 3
         AND NOT EXISTS (
           SELECT 1 FROM (VALUES ('case_id','circles_app','moderationCases'),('circle_id','circles_app','circles'),('assignee_operator_id','circles_admin','operators')) expected(column_name,schema_name,table_name)
           WHERE NOT EXISTS (
             SELECT 1 FROM pg_catalog.pg_constraint fk
             JOIN pg_catalog.pg_class target ON target.oid = fk.confrelid
             JOIN pg_catalog.pg_namespace target_schema ON target_schema.oid = target.relnamespace
             WHERE fk.conrelid = relation.oid AND fk.contype = 'f' AND fk.confdeltype = 'c' AND fk.confupdtype = 'a' AND fk.confmatchtype = 's'
               AND fk.convalidated AND NOT fk.condeferrable
               AND target_schema.nspname = expected.schema_name AND target.relname = expected.table_name
               AND fk.conkey = ARRAY[(SELECT attnum FROM pg_catalog.pg_attribute WHERE attrelid = relation.oid AND attname = expected.column_name)]
               AND fk.confkey = ARRAY[(SELECT attnum FROM pg_catalog.pg_attribute WHERE attrelid = target.oid AND attname = 'id')]
           )
         )
         AND (SELECT count(*) FROM pg_catalog.pg_policy policy WHERE policy.polrelid = relation.oid) = 3
         AND NOT EXISTS (
           SELECT 1
           FROM (
             VALUES
               ('circles_admin_review_handoffs_runtime_select', 'r'::"char", 'true'::text, NULL::text),
               ('circles_admin_review_handoffs_runtime_insert', 'a'::"char", NULL::text, 'true'::text),
               ('circles_admin_review_handoffs_runtime_delete', 'd'::"char", 'true'::text, NULL::text)
           ) expected(policy_name, policy_command, using_expression, check_expression)
           LEFT JOIN pg_catalog.pg_policy policy
             ON policy.polrelid = relation.oid
            AND policy.polname = expected.policy_name
           WHERE policy.oid IS NULL
              OR policy.polcmd <> expected.policy_command
              OR policy.polpermissive IS DISTINCT FROM true
              OR policy.polroles IS DISTINCT FROM ARRAY['circles_admin_runtime'::regrole::oid]
              OR (expected.using_expression IS NULL AND policy.polqual IS NOT NULL)
              OR (expected.using_expression IS NOT NULL
                  AND pg_catalog.pg_get_expr(policy.polqual, relation.oid) IS DISTINCT FROM expected.using_expression)
              OR (expected.check_expression IS NULL AND policy.polwithcheck IS NOT NULL)
              OR (expected.check_expression IS NOT NULL
                  AND pg_catalog.pg_get_expr(policy.polwithcheck, relation.oid) IS DISTINCT FROM expected.check_expression)
         )
         AND NOT EXISTS (SELECT 1 FROM aclexplode(COALESCE(relation.relacl, acldefault('r', relation.relowner))) table_acl
           WHERE table_acl.grantee <> relation.relowner AND (
             table_acl.grantee <> 'circles_admin_runtime'::regrole::oid
             OR table_acl.privilege_type NOT IN ('SELECT','INSERT','DELETE') OR table_acl.is_grantable
           ))
         AND NOT has_table_privilege('circles_admin_native_executor', relation.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
         AND relation.relrowsecurity AND relation.relforcerowsecurity
         AND has_table_privilege('circles_admin_runtime', relation.oid, 'SELECT')
         AND has_table_privilege('circles_admin_runtime', relation.oid, 'INSERT')
         AND has_table_privilege('circles_admin_runtime', relation.oid, 'DELETE')
         AND NOT has_table_privilege('circles_admin_runtime', relation.oid, 'UPDATE,TRUNCATE,REFERENCES,TRIGGER')
         AND NOT has_table_privilege('anon', relation.oid, 'SELECT')
         AND NOT has_table_privilege('authenticated', relation.oid, 'SELECT')
         AND NOT has_table_privilege('service_role', relation.oid, 'SELECT')
         AND NOT EXISTS (
           SELECT 1 FROM (VALUES
               ('circles_admin.review_case_allowed(uuid,text,text,integer,integer)', 'boolean', 'a1071e7f02590e5448ceac4c3d13d517'),
               ('circles_admin.review_assignee_name(uuid,integer,integer)', 'text', '81b86b9f0771404fe970ea2c3cab53a4'),
               ('circles_admin.review_handoff_has_valid_provider_session(uuid)', 'boolean', '3d41ec847c215eb0bc28bb4255cd3408')
           ) expected(signature, return_type, source_digest)
           LEFT JOIN pg_catalog.pg_proc predicate ON predicate.oid = to_regprocedure(expected.signature)
           WHERE predicate.oid IS NULL OR NOT predicate.prosecdef
             OR predicate.prorettype <> expected.return_type::regtype OR predicate.proretset
             OR predicate.prokind <> 'f' OR predicate.provolatile <> 's' OR predicate.proisstrict
             OR predicate.proleakproof OR predicate.proparallel <> 'u'
             OR predicate.prolang <> (SELECT oid FROM pg_catalog.pg_language WHERE lanname = 'sql')
             OR pg_get_userbyid(predicate.proowner) <> 'postgres'
             OR predicate.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog']::text[]
             OR md5(predicate.prosrc) <> expected.source_digest
             OR NOT has_function_privilege('circles_admin_runtime', predicate.oid, 'EXECUTE')
             OR EXISTS (
               SELECT 1 FROM aclexplode(COALESCE(predicate.proacl, acldefault('f', predicate.proowner))) callable_acl
               WHERE callable_acl.privilege_type = 'EXECUTE' AND (
                 callable_acl.grantee NOT IN (predicate.proowner, 'circles_admin_runtime'::regrole::oid)
                 OR callable_acl.is_grantable
               )
             )
         )
     ) AS ready
     LIMIT 1`
  );
  const value = result.rows[0]?.ready;
  return value === true || value === "t";
}

async function requireStorage(client: AdminQueryClient): Promise<void> {
  if (!(await checkReviewHandoffStorage(client))) {
    throw new AdminServiceError(
      503,
      "Review handoff storage is not installed; apply the prepared additive migration before using this workset"
    );
  }
}

/**
 * Resolves native authority from the fresh durable operator openId. Console
 * admin status and the cached AdminIdentity source ID never participate.
 */
async function requireCircleAuthority(
  client: AdminQueryClient,
  openId: string,
  circleId: number
): Promise<CircleAuthority> {
  const result = await client.query(
    `SELECT membership."userId" AS source_user_id
       FROM circles_app.memberships membership
       JOIN circles_app.users source_user
         ON source_user.id = membership."userId"
       JOIN circles_app.circles circle
         ON circle.id = membership."circleId"
      WHERE membership."circleId" = $1::int
        AND source_user.id = circles_admin.source_user_id_for_open_id($2::text)
        AND membership.role::text IN ('owner', 'moderator')
      LIMIT 1`,
    [circleId, openId]
  );
  const sourceUserId = Number(result.rows[0]?.source_user_id);
  if (!Number.isSafeInteger(sourceUserId) || sourceUserId < 1) {
    throw new AdminServiceError(
      403,
      "Current source-circle owner or moderator authority is required"
    );
  }
  return { sourceUserId };
}

async function requireReviewActor(
  client: AdminQueryClient,
  actor: AdminIdentity,
  circleId: number,
  lock = false
): Promise<
  CircleAuthority & { operatorId: string; name: string; role: string }
> {
  const live = await requireEnhancementActor(client, actor, lock);
  if (live.role === "analyst") {
    throw new AdminServiceError(
      403,
      "Analyst operators cannot claim review handoffs"
    );
  }
  const authority = await requireCircleAuthority(client, live.openId, circleId);
  return {
    ...authority,
    operatorId: live.operatorId,
    name: live.name,
    role: live.role,
  };
}

/** Mutation-only cleanup: assignment/legacy retention never authenticates an actor. */
async function cleanupClosedHandoffs(
  client: AdminQueryClient,
  circleId: number
): Promise<void> {
  await client.query(
    `DELETE FROM circles_admin.review_handoffs handoff
      WHERE handoff.circle_id = $1::int
        AND NOT EXISTS (
          SELECT 1
          FROM circles_app."moderationCases" source_case
          WHERE source_case.id = handoff.case_id
            AND source_case."circleId" = handoff.circle_id
            AND source_case.status = 'open'
        ) OR (handoff.circle_id = $1::int AND NOT EXISTS (
          SELECT 1 FROM circles_admin.operators assignee
          JOIN circles_app.users assignee_source ON assignee_source.id = circles_admin.source_user_id_for_open_id(assignee.open_id)
          JOIN circles_app.memberships assignee_membership ON assignee_membership."userId" = assignee_source.id
          WHERE assignee.id = handoff.assignee_operator_id
            AND assignee.status = 'active' AND assignee.role IN ('owner','admin','moderator')
            AND assignee_membership."circleId" = handoff.circle_id
            AND assignee_membership.role::text IN ('owner','moderator')
        )) OR (handoff.circle_id = $1::int
          AND circles_admin.review_assignee_name(handoff.assignee_operator_id, handoff.circle_id, handoff.case_id) IS NULL
        ) OR (handoff.circle_id = $1::int AND handoff.claim_origin = 'self'
          AND NOT circles_admin.review_handoff_has_valid_provider_session(handoff.assignee_operator_id)
        )`,
    [circleId]
  );
}

function stringId(value: unknown): string {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? String(parsed) : "";
}

function dateString(value: unknown): string | null {
  if (value instanceof Date) return value.toISOString();
  if (typeof value !== "string") return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function claimOrigin(value: unknown): ReviewHandoffOrigin | null {
  return value === "legacy" || value === "self" || value === "assigned"
    ? value
    : null;
}

function itemFromRow(row: Record<string, unknown>): OriginReviewHandoffItem {
  return {
    caseId: stringId(row.case_id),
    circleId: stringId(row.circle_id),
    assigneeName:
      typeof row.assignee_name === "string" ? row.assignee_name : null,
    claimedByCurrentActor:
      row.claimed_by_current_actor === true ||
      row.claimed_by_current_actor === "t",
    claimedAt: dateString(row.claimed_at),
    claimOrigin: claimOrigin(row.claim_origin),
  };
}

function concurrencyConflict(error: unknown): boolean {
  const code = (error as PgConcurrencyError | null)?.code;
  return code === "23505" || code === "40001";
}

/**
 * Loads only the first capped, open workset for one exact circle. The assignee
 * name is shown only when that already-provisioned operator still has current
 * native owner/moderator authority; no email, OpenID, source subject, note, or
 * source content is projected.
 */
export async function loadReviewHandoffs(
  pool: AdminTransactionalPool,
  actor: AdminIdentity,
  input: ReviewHandoffListInput | unknown
): Promise<OriginListResponse> {
  const parsed = parseReviewHandoffListInput(input);
  return enhancementTransaction(pool, async client => {
    await requireStorage(client);
    const authority = await requireReviewActor(client, actor, parsed.circleId);
    const result = await client.query(
      `SELECT source_case.id AS case_id,
              source_case."circleId" AS circle_id,
              CASE
                WHEN assignee.status = 'active' AND assignee.role IN ('owner','admin','moderator')
                 AND assignee_membership.role::text IN ('owner', 'moderator')
                 AND circles_admin.review_assignee_name(handoff.assignee_operator_id, handoff.circle_id, handoff.case_id) IS NOT NULL
                THEN assignee.name
                ELSE NULL
              END AS assignee_name,
              handoff.assignee_operator_id = $3::uuid AS claimed_by_current_actor,
              handoff.claimed_at,
              handoff.claim_origin
         FROM circles_app."moderationCases" source_case
         LEFT JOIN circles_admin.review_handoffs handoff
           ON handoff.case_id = source_case.id
          AND handoff.circle_id = source_case."circleId"
         LEFT JOIN circles_admin.operators assignee
           ON assignee.id = handoff.assignee_operator_id
         LEFT JOIN circles_app.users assignee_source
           ON assignee_source.id = circles_admin.source_user_id_for_open_id(assignee.open_id)
         LEFT JOIN circles_app.memberships assignee_membership
           ON assignee_membership."circleId" = source_case."circleId"
          AND assignee_membership."userId" = assignee_source.id
        WHERE source_case."circleId" = $1::int
          AND source_case.status = 'open'
          AND $2::int > 0
          AND circles_admin.review_case_allowed($3::uuid, $5::text, $6::text, $1::int, source_case.id)
        ORDER BY source_case.id DESC
        LIMIT $4::int`,
      [
        parsed.circleId,
        authority.sourceUserId,
        authority.operatorId,
        parsed.limit + 1,
        actor.openId,
        actor.sessionFingerprint,
      ]
    );
    const items = result.rows.slice(0, parsed.limit).map(itemFromRow);
    return {
      circleId: String(parsed.circleId),
      limit: parsed.limit,
      hasMore: result.rows.length > parsed.limit,
      items,
    };
  });
}

/**
 * Self-claim or self-release only. An advisory transaction lock on the native
 * case key serializes concurrent claims while the source row, exact circle,
 * live session, operator role, and source membership are rechecked.
 */
/**
 * Open claims one operator may hold at once. Claiming is an advisory workset,
 * not a source mutation, but without a cap a single operator can sweep every
 * open case in every circle, leaving nothing for anyone else to pick up.
 */
export const REVIEW_HANDOFF_MAX_OPEN_CLAIMS = 25;

/**
 * A payload is parsed before hashing: source IDs are canonical numbers and
 * recipient UUIDs are lower-case. No client identity or unknown fields enter
 * the digest. The optional request ID is generated once, outside retries.
 */
function handoffFingerprint(parsed: ParsedUpdateInput): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        "review_handoff.v1",
        parsed.action,
        parsed.circleId,
        parsed.caseId,
        parsed.assigneeOperatorId ?? null,
      ]),
      "utf8"
    )
    .digest("hex");
}

class HandoffAuditConflict extends AdminServiceError {
  constructor() {
    super(409, "This request id was already used for a different handoff");
  }
}

function recordedHandoffOutcome(
  prior: Record<string, unknown>,
  parsed: ParsedUpdateInput,
  digest: string
): OriginUpdateResponse {
  if (
    prior.action !== `review_handoff.${parsed.action}` ||
    prior.target_kind !== "moderation_case" ||
    prior.target_id !== String(parsed.caseId) ||
    prior.request_digest !== digest
  ) {
    throw new AdminServiceError(
      409,
      "This request id was already used for a different handoff"
    );
  }
  // Legacy entries without payload/outcome binding cannot certify a replay.
  // Never reconstruct a historical result from the mutable current workset.
  const metadata = prior.request_metadata;
  const item = isRecord(metadata) ? metadata.outcome : null;
  if (
    !isRecord(metadata) ||
    metadata.version !== 1 ||
    !isRecord(item) ||
    item.caseId !== String(parsed.caseId) ||
    item.circleId !== String(parsed.circleId) ||
    (item.assigneeName !== null && typeof item.assigneeName !== "string") ||
    typeof item.claimedByCurrentActor !== "boolean" ||
    (item.claimedAt !== null &&
      (typeof item.claimedAt !== "string" ||
        dateString(item.claimedAt) === null)) ||
    (Object.hasOwn(item, "claimOrigin") &&
      (item.claimedAt === null
        ? item.claimOrigin !== null
        : claimOrigin(item.claimOrigin) === null))
  ) {
    throw new AdminServiceError(
      409,
      "The recorded handoff outcome is unavailable"
    );
  }
  return {
    action: parsed.action,
    idempotent: true,
    item: {
      caseId: item.caseId,
      circleId: item.circleId,
      assigneeName: item.assigneeName,
      claimedByCurrentActor: item.claimedByCurrentActor,
      claimedAt: item.claimedAt,
      // Historical audit outcomes are immutable. Absence is explicit legacy,
      // never inferred from the mutable workset or the original action name.
      claimOrigin: Object.hasOwn(item, "claimOrigin")
        ? claimOrigin(item.claimOrigin)
        : item.claimedAt === null
          ? null
          : "legacy",
    },
  };
}

/**
 * Hands a case to a named reviewer. The actor must already be able to review the
 * case (checked above). The assignee is checked on her own standing: an active,
 * non-analyst operator who is an owner or moderator of this circle, and not the
 * subject of the case. Her live session is not required here because a handoff
 * grants nothing; she is re-checked in full when she acts on the case.
 */
async function requireAssignmentCandidate(
  client: AdminQueryClient,
  authority: ReviewAuthority,
  parsed: ParsedUpdateInput
): Promise<string> {
  const assigneeId = parsed.assigneeOperatorId;
  if (!assigneeId) {
    throw new AdminServiceError(400, "Choose a reviewer to assign the case to");
  }
  if (assigneeId === authority.operatorId) {
    throw new AdminServiceError(
      400,
      "To take a case yourself, claim it instead of assigning it"
    );
  }

  // Routed through the installer-owned routine: the runtime role cannot read
  // moderation cases directly, and the subject rule needs the case row.
  let candidate: { rows: Array<Record<string, unknown>> };
  try {
    candidate = await client.query(
      `SELECT circles_admin.review_assignee_name($1::uuid, $2::int, $3::int) AS name`,
      [assigneeId, parsed.circleId, parsed.caseId]
    );
  } catch (error) {
    // Migration 0009 not applied yet: refuse clearly rather than failing as a
    // generic server error. Nothing is written.
    if ((error as PgConcurrencyError).code === "42883")
      throw new AdminServiceError(
        503,
        "Case assignment is not available until its migration is applied"
      );
    throw error;
  }
  const assigneeName = candidate.rows[0]?.name;
  if (typeof assigneeName !== "string") {
    // One message for every reason, so the response does not reveal which
    // condition failed for a given operator.
    throw new AdminServiceError(403, "That reviewer cannot take this case");
  }
  return assigneeName;
}

async function assignReviewCase(
  client: AdminQueryClient,
  authority: ReviewAuthority,
  parsed: ParsedUpdateInput,
  existingRow: Record<string, unknown> | null,
  assigneeName: string
): Promise<OriginUpdateResponse> {
  const assigneeId = parsed.assigneeOperatorId!;
  const currentAssignee =
    typeof existingRow?.assignee_operator_id === "string"
      ? existingRow.assignee_operator_id
      : null;
  if (currentAssignee && currentAssignee !== authority.operatorId) {
    throw new AdminServiceError(
      409,
      "This case is already claimed by another reviewer. They need to release it first"
    );
  }

  const openClaims = await client.query(
    `SELECT count(*)::int AS total
       FROM circles_admin.review_handoffs
      WHERE assignee_operator_id = $1::uuid`,
    [assigneeId]
  );
  if (
    Number(openClaims.rows[0]?.total ?? 0) >= REVIEW_HANDOFF_MAX_OPEN_CLAIMS
  ) {
    throw new AdminServiceError(
      429,
      "That reviewer already holds the maximum number of claimed cases"
    );
  }

  // The runtime role may insert and delete handoff rows but not update them, by
  // design. Reassigning a case the actor already holds is therefore a delete of
  // their own row and an insert, in this transaction, under the case lock.
  if (currentAssignee === authority.operatorId) {
    await client.query(
      `DELETE FROM circles_admin.review_handoffs
        WHERE case_id = $1::int AND assignee_operator_id = $2::uuid`,
      [parsed.caseId, authority.operatorId]
    );
  }
  const claimedAt = await client.query(
    `INSERT INTO circles_admin.review_handoffs (case_id, circle_id, assignee_operator_id, claim_origin)
     VALUES ($1::int, $2::int, $3::uuid, 'assigned')
     RETURNING claimed_at`,
    [parsed.caseId, parsed.circleId, assigneeId]
  );

  return {
    action: "assign",
    idempotent: false,
    item: {
      caseId: String(parsed.caseId),
      circleId: String(parsed.circleId),
      assigneeName,
      claimedByCurrentActor: false,
      claimedAt: dateString(claimedAt.rows[0].claimed_at),
      claimOrigin: "assigned",
    },
  };
}

async function recordHandoffAudit(
  client: AdminQueryClient,
  authority: ReviewAuthority,
  requestId: string,
  parsed: ParsedUpdateInput,
  digest: string,
  outcome: OriginUpdateResponse
): Promise<void> {
  const inserted = await client.query(
    `INSERT INTO circles_admin.audit
       (id, actor_operator_id, actor_name, actor_role, request_id, action, target_kind, target_id, note, request_digest, request_metadata)
     VALUES ($1::uuid, $2::uuid, $3, $4, $5::uuid, $6, $7, $8, $9, $10, $11::jsonb)
     ON CONFLICT (actor_operator_id, request_id) DO NOTHING
     RETURNING id`,
    [
      randomUUID(),
      authority.operatorId,
      authority.name,
      authority.role,
      requestId,
      `review_handoff.${parsed.action}`,
      "moderation_case",
      String(parsed.caseId),
      `Circle ${parsed.circleId}`,
      digest,
      JSON.stringify({
        version: 1,
        assigneeOperatorId:
          parsed.action === "release"
            ? null
            : (parsed.assigneeOperatorId ?? authority.operatorId),
        outcome: outcome.item,
      }),
    ]
  );
  // A conflicting insert must never commit a new claim/release/assignment.
  // Roll back, then recheck the immutable outcome and fresh authority on retry.
  if (inserted.rows.length !== 1) throw new HandoffAuditConflict();
}

export async function updateReviewHandoff(
  pool: AdminTransactionalPool,
  actor: AdminIdentity,
  input: ReviewHandoffUpdateInput | unknown,
  requestId?: string
): Promise<OriginUpdateResponse> {
  const parsed = parseReviewHandoffUpdateInput(input);
  if (requestId !== undefined && !UUID_PATTERN.test(requestId)) {
    throw new AdminServiceError(400, "Invalid handoff request identifier");
  }
  const normalizedRequestId = (requestId ?? randomUUID()).toLowerCase();
  const digest = handoffFingerprint(parsed);
  const attempts = 3;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await enhancementTransaction(pool, async client => {
        await requireStorage(client);
        const authority = await requireReviewActor(
          client,
          actor,
          parsed.circleId,
          true
        );
        // Namespaced like every other control-plane lock, so a case id can never
        // collide with an unrelated advisory-lock key held by another writer.
        await client.query(
          `SELECT pg_advisory_xact_lock(pg_catalog.hashtextextended('circles_admin.review_handoff:' || $1::text, 0))`,
          [parsed.caseId]
        );
        const target = await client.query(
          `SELECT id AS case_id, "circleId" AS circle_id,
               circles_admin.review_case_allowed($3::uuid, $4::text, $5::text, $2::int, id) AS eligible
           FROM circles_app."moderationCases"
          WHERE id = $1::int
            AND "circleId" = $2::int
            AND status = 'open'
          LIMIT 1`,
          [
            parsed.caseId,
            parsed.circleId,
            authority.operatorId,
            actor.openId,
            actor.sessionFingerprint,
          ]
        );
        const targetRow = target.rows[0];
        if (!targetRow) {
          throw new AdminServiceError(
            403,
            "The open moderation case is not available in the selected circle"
          );
        }
        if (targetRow.eligible !== true && targetRow.eligible !== "t") {
          throw new AdminServiceError(
            403,
            "Operators cannot claim their own subject case"
          );
        }
        const prior = await client.query(
          `SELECT action, target_kind, target_id, request_digest, request_metadata
           FROM circles_admin.audit
          WHERE actor_operator_id = $1::uuid AND request_id = $2::uuid
          LIMIT 1`,
          [authority.operatorId, normalizedRequestId]
        );
        if (prior.rows[0]) {
          const replay = recordedHandoffOutcome(prior.rows[0], parsed, digest);
          if (parsed.action === "assign") {
            await requireAssignmentCandidate(client, authority, parsed);
          }
          return replay;
        }
        const finish = async (outcome: OriginUpdateResponse) => {
          await recordHandoffAudit(
            client,
            authority,
            normalizedRequestId,
            parsed,
            digest,
            outcome
          );
          return outcome;
        };
        // Even cleanup is a write: identical or mismatched replays do not run it.
        await cleanupClosedHandoffs(client, parsed.circleId);
        const existing = await client.query(
          `SELECT assignee_operator_id::text AS assignee_operator_id, claimed_at, claim_origin
           FROM circles_admin.review_handoffs
          WHERE case_id = $1::int AND circle_id = $2::int
          LIMIT 1`,
          [parsed.caseId, parsed.circleId]
        );
        const existingRow = existing.rows[0];
        const sameClaimer =
          existingRow?.assignee_operator_id === authority.operatorId;

        if (parsed.action === "assign") {
          const assigneeName = await requireAssignmentCandidate(
            client,
            authority,
            parsed
          );
          return finish(
            await assignReviewCase(
              client,
              authority,
              parsed,
              existingRow ?? null,
              assigneeName
            )
          );
        }

        if (parsed.action === "claim") {
          if (existingRow && !sameClaimer) {
            throw new AdminServiceError(
              409,
              "This moderation case is already claimed by another eligible reviewer"
            );
          }
          if (existingRow) {
            // A new request for an already-desired state still binds its ID.
            return finish({
              action: "claim",
              idempotent: true,
              item: {
                caseId: String(parsed.caseId),
                circleId: String(parsed.circleId),
                assigneeName: authority.name,
                claimedByCurrentActor: true,
                claimedAt: dateString(existingRow.claimed_at),
                claimOrigin: claimOrigin(existingRow.claim_origin),
              },
            });
          }
          const openClaims = await client.query(
            `SELECT count(*)::int AS total
             FROM circles_admin.review_handoffs
            WHERE assignee_operator_id = $1::uuid`,
            [authority.operatorId]
          );
          if (
            Number(openClaims.rows[0]?.total ?? 0) >=
            REVIEW_HANDOFF_MAX_OPEN_CLAIMS
          ) {
            throw new AdminServiceError(
              429,
              "Release some claimed review cases before claiming more"
            );
          }
          const inserted = await client.query(
            `INSERT INTO circles_admin.review_handoffs (case_id, circle_id, assignee_operator_id, claim_origin)
           VALUES ($1::int, $2::int, $3::uuid, 'self')
           RETURNING claimed_at`,
            [parsed.caseId, parsed.circleId, authority.operatorId]
          );
          return finish({
            action: "claim",
            idempotent: false,
            item: {
              caseId: String(parsed.caseId),
              circleId: String(parsed.circleId),
              assigneeName: authority.name,
              claimedByCurrentActor: true,
              claimedAt: dateString(inserted.rows[0]?.claimed_at),
              claimOrigin: "self",
            },
          });
        }

        if (!existingRow) {
          throw new AdminServiceError(
            404,
            "No current review handoff exists for this moderation case"
          );
        }
        if (!sameClaimer) {
          throw new AdminServiceError(
            403,
            "Only the current claimer can release this review handoff"
          );
        }
        await client.query(
          `DELETE FROM circles_admin.review_handoffs
          WHERE case_id = $1::int
            AND circle_id = $2::int
            AND assignee_operator_id = $3::uuid`,
          [parsed.caseId, parsed.circleId, authority.operatorId]
        );
        return finish({
          action: "release",
          idempotent: false,
          item: {
            caseId: String(parsed.caseId),
            circleId: String(parsed.circleId),
            assigneeName: null,
            claimedByCurrentActor: false,
            claimedAt: null,
            claimOrigin: null,
          },
        });
      });
    } catch (error) {
      const pgError = error as PgConcurrencyError | null;
      const retryable =
        error instanceof HandoffAuditConflict ||
        pgError?.code === "40001" ||
        (pgError?.code === "23505" &&
          (pgError.constraint === "audit_actor_operator_id_request_id_key" ||
            pgError.constraint === "review_handoffs_pkey"));
      if (retryable && attempt < attempts) continue;
      if (concurrencyConflict(error) || error instanceof HandoffAuditConflict) {
        throw new AdminServiceError(
          409,
          "The review handoff changed concurrently; reload the exact circle workset"
        );
      }
      throw error;
    }
  }
  throw new AdminServiceError(409, "The review handoff changed concurrently");
}
