import { DISPLAY_NAME_MAX_LENGTH, NOTE_MAX_LENGTH } from "@shared/limits";
import {
  REQUEST_ID_REUSED_MESSAGE,
  appendAudit,
  findPriorRequest,
} from "./audit-write";
import { inTransaction } from "./transaction";
import { randomUUID } from "node:crypto";
import type { DataPage, NativeResult } from "@shared/parity";
import { TABLE_POLICIES } from "@shared/parity-policy";
import { assertReadScopeAgeSpace } from "./age-space";
import {
  assertUuid,
  numeric,
  parseNativeAction,
  parsePageQuery,
  positiveId,
  requestDigest,
  targetId,
  type ParsedNativeAction,
  type ParsedPageQuery,
} from "./parity-input";
import {
  currentAppId,
  guardNativeActionAgeSpace,
  nativeRows,
  requireLiveReader,
  requireNoAggregateSearch,
  requireScope,
  safeRows,
  scopedPageContext,
  circleMembershipRole,
  canReadPrivateBroadly,
  nativeError,
  readerError,
  type LiveReader,
} from "./parity-guards";
import {
  AGGREGATE_SQL,
  CIRCLE_HOME_READ_SQL,
  LIST_SPECS,
  MODERATION_EVIDENCE_INSERT_SQL,
  MODERATION_EVIDENCE_SOURCE_SQL,
  NATIVE_ACTIVE_SESSION_SQL,
  NATIVE_CALL_SQL,
  NATIVE_REPLAY_SQL,
  VIEWER_LEASE_SECONDS,
  pageRowsSql,
  pageTotalSql,
  type ListSpec,
} from "./parity-sql";
import { sourceParityStatus } from "./parity-source-status";
import { escapeLike, isRecord, type Row } from "./row-values";
import { payloadDigest } from "./request-digest";
import {
  type ScopedReadContext,
  withScopedReadAuthority,
} from "./scoped-read-authority";
import { AdminServiceError } from "./service";
import type {
  AdminIdentity,
  AdminQueryClient,
  AdminTransactionClient,
  AdminTransactionalPool,
} from "./types";

export { sourceParityStatus };

/**
 * Live source reader and native executor. Request parsing lives in
 * ./parity-input, authority/age-space guards in ./parity-guards, SQL text in
 * ./parity-sql and the structural readiness check in ./parity-source-status.
 */

async function paged(
  client: AdminQueryClient,
  page: ParsedPageQuery,
  spec: ListSpec,
  values: readonly unknown[]
): Promise<{ rows: Row[]; total: number }> {
  const [rows, countRows] = await Promise.all([
    safeRows(client, pageRowsSql(spec, values.length), [
      ...values,
      page.limit,
      page.offset,
    ]),
    safeRows(client, pageTotalSql(spec), values),
  ]);
  return { rows, total: numeric(countRows[0]?.total) };
}

/**
 * These four aggregates have no row identities, so they cannot be split by
 * Teen/Adult space. The notice says so on screen (see docs/age-space-separation.md).
 */
const BOTH_SPACES_NOTICE =
  " Counts cover Teen and Adult spaces combined; they cannot be split without row identities.";

function pageResult(
  page: ParsedPageQuery,
  rows: Row[],
  total: number | null,
  notice: string,
  aggregate?: Record<string, number>
): DataPage {
  return {
    table: page.table,
    fields: TABLE_POLICIES[page.table].fields,
    rows,
    total,
    offset: page.offset,
    limit: page.limit,
    scope: page.scope === null ? "global" : String(page.scope),
    ...(aggregate ? { aggregate } : {}),
    notice,
  };
}

/**
 * Live source pages first require a bounded structural source-parity result.
 * That cache never substitutes for the fresh durable actor/role/resource checks
 * below. Exact scopes use one transaction client from authorization through the
 * final projection, count, and optional circle-home read.
 */
export async function loadDataPage(
  pool: AdminTransactionalPool,
  actor: AdminIdentity,
  query: Record<string, unknown>
): Promise<DataPage> {
  const page = parsePageQuery(query);
  const policy = TABLE_POLICIES[page.table];
  if (policy.classification === "protected") {
    throw new AdminServiceError(
      403,
      "This source relation is protected metadata only"
    );
  }

  const readiness = await sourceParityStatus(pool, actor);
  if (!readiness.ready) {
    throw new AdminServiceError(503, "Live source data is unavailable");
  }
  const appId = currentAppId();
  const loadForCurrentReader = async (
    client: AdminQueryClient,
    reader: LiveReader
  ) => {
    if (!policy.readRoles.includes(reader.operatorRole)) {
      throw new AdminServiceError(
        403,
        "Your role cannot browse this source relation"
      );
    }
    return loadDataPageForReader(client, actor, page, reader, appId);
  };
  const context = scopedPageContext(page);
  if (context) {
    return withScopedReadAuthority(
      pool,
      actor,
      appId,
      context,
      async client => {
        const reader = await requireLiveReader(client, actor, appId);
        // After authority, before any projection: a circle/post/stream/case with
        // no established Teen/Adult space (or a mismatched author/host) is closed.
        await assertReadScopeAgeSpace(
          { resource: context.resource, resourceId: context.resourceId },
          (sql, values) => safeRows(client, sql, values)
        );
        const result = await loadForCurrentReader(client, reader);
        // Exact-scope reads expose private circle content. Record who read what
        // in the same transaction; if the audit row cannot be written the read
        // fails closed rather than going unrecorded. Row content is never copied.
        await recordSensitiveRead(client, actor, reader, page, context, result);
        return result;
      }
    );
  }
  return loadForCurrentReader(
    pool,
    await requireLiveReader(pool, actor, appId)
  );
}

/** Immutable audit row for a scoped (private-content) source read. */
async function recordSensitiveRead(
  client: AdminQueryClient,
  actor: AdminIdentity,
  reader: LiveReader,
  page: ParsedPageQuery,
  context: ScopedReadContext,
  result: DataPage
): Promise<void> {
  const note =
    `Scoped source read: ${page.table} for ${context.resource} ${context.resourceId}; ` +
    `offset ${page.offset}, limit ${page.limit}, ${result.rows.length} rows` +
    (page.q ? ", search filter applied" : "");
  await appendAudit(client, {
    operatorId: actor.operatorId,
    actorName: actor.name.slice(0, DISPLAY_NAME_MAX_LENGTH),
    actorRole: reader.operatorRole,
    action: "source.read",
    targetKind: page.table,
    targetId: `${context.resource}:${context.resourceId}`,
    note: note.slice(0, NOTE_MAX_LENGTH),
  }).catch(error => {
    throw readerError(error);
  });
}

async function loadDataPageForReader(
  client: AdminQueryClient,
  actor: AdminIdentity,
  page: ParsedPageQuery,
  reader: LiveReader,
  appId: string
): Promise<DataPage> {
  const like = escapeLike(page.q);

  switch (page.table) {
    case "users": {
      const result = await paged(client, page, LIST_SPECS.users, [
        page.q,
        like,
      ]);
      return pageResult(
        page,
        result.rows,
        result.total,
        "Owner/admin projection; openId and private behavior are omitted."
      );
    }
    case "profiles": {
      const result = await paged(client, page, LIST_SPECS.profiles, [
        page.q,
        like,
      ]);
      return pageResult(
        page,
        result.rows,
        result.total,
        "Public-profile projection; interests and onboarding state are not selected."
      );
    }
    case "circles": {
      // Exact scopes have already passed serialized scoped-read authority.
      // Platform authority does not expand the unscoped directory or its count.
      const allowPrivateCircle = page.scope !== null;
      const result = await paged(client, page, LIST_SPECS.circles, [
        page.scope,
        allowPrivateCircle,
        page.q,
        like,
      ]);
      const response = pageResult(
        page,
        result.rows,
        result.total,
        "Private circle metadata is withheld except for exact authorized scope."
      );
      if (
        reader.operatorRole !== "analyst" &&
        page.scope !== null &&
        result.rows.length &&
        ["owner", "moderator"].includes(
          (await circleMembershipRole(client, reader, page.scope)) ?? ""
        )
      ) {
        const home = await safeRows(client, CIRCLE_HOME_READ_SQL, [
          actor.operatorId,
          actor.openId,
          actor.sessionFingerprint,
          appId,
          page.scope,
        ]);
        if (isRecord(home[0]?.home)) {
          response.fields = [
            ...response.fields,
            ...TABLE_POLICIES.circles.scopedFields!,
          ];
          response.rows = response.rows.map(row => ({
            ...row,
            ...(home[0].home as Row),
          }));
        }
      }
      return response;
    }
    case "posts": {
      const allowPrivatePosts =
        canReadPrivateBroadly(reader) || page.scope !== null;
      const result = await paged(client, page, LIST_SPECS.posts, [
        page.scope,
        allowPrivatePosts,
        page.q,
        like,
      ]);
      return pageResult(
        page,
        result.rows,
        result.total,
        "Private text/media require source-platform-admin or approved exact-circle membership."
      );
    }
    case "streams": {
      const allowPrivateStreams =
        canReadPrivateBroadly(reader) || page.scope !== null;
      const result = await paged(client, page, LIST_SPECS.streams, [
        page.scope,
        allowPrivateStreams,
        page.q,
        like,
      ]);
      return pageResult(
        page,
        result.rows,
        result.total,
        `Viewer totals use the native ${VIEWER_LEASE_SECONDS}-second freshness lease.`
      );
    }
    case "memberships": {
      const circleId = requireScope(page, "memberships");
      const result = await paged(client, page, LIST_SPECS.memberships, [
        circleId,
        page.q,
        like,
      ]);
      return pageResult(
        page,
        result.rows,
        result.total,
        "Exact-circle owner/moderator scope only; no cross-circle member browsing."
      );
    }
    case "comments": {
      const postId = requireScope(page, "comments");
      const result = await paged(client, page, LIST_SPECS.comments, [
        postId,
        page.q,
        like,
      ]);
      return pageResult(
        page,
        result.rows,
        result.total,
        "Comments require an exact parent-post scope."
      );
    }
    case "reports": {
      const postId = requireScope(page, "reports");
      const result = await paged(client, page, LIST_SPECS.reports, [
        postId,
        page.q,
        like,
      ]);
      return pageResult(
        page,
        result.rows,
        result.total,
        "Reporter identity is never selected."
      );
    }
    case "moderationCases": {
      const circleId = requireScope(page, "moderationCases");
      const result = await paged(client, page, LIST_SPECS.moderationCases, [
        circleId,
        page.q,
        like,
      ]);
      return pageResult(
        page,
        result.rows,
        result.total,
        "Case scope is authorized against the current source-circle membership."
      );
    }
    case "moderationActions": {
      const caseId = requireScope(page, "moderationActions");
      const result = await paged(client, page, LIST_SPECS.moderationActions, [
        caseId,
        page.q,
        like,
      ]);
      return pageResult(
        page,
        result.rows,
        result.total,
        "Action history is immutable and only visible through its authorized parent case."
      );
    }
    case "liveChat": {
      const streamId = requireScope(page, "liveChat");
      const result = await paged(client, page, LIST_SPECS.liveChat, [
        streamId,
        page.q,
        like,
      ]);
      return pageResult(
        page,
        result.rows,
        result.total,
        "Live chat requires exact stream moderation authority and is unavailable to analysts."
      );
    }
    case "activeHostLeases": {
      requireNoAggregateSearch(page);
      const rows = await safeRows(client, AGGREGATE_SQL.activeHostLeases);
      return pageResult(
        page,
        rows,
        null,
        "Aggregate only; host identities and precise heartbeat times are omitted." +
          BOTH_SPACES_NOTICE,
        {
          activeLeaseCount: numeric(rows[0]?.activeLeaseCount),
        }
      );
    }
    case "activityItems": {
      requireNoAggregateSearch(page);
      const rows = await safeRows(client, AGGREGATE_SQL.activityItems);
      return pageResult(
        page,
        rows,
        null,
        "Recipient and actor identities are not selected." + BOTH_SPACES_NOTICE
      );
    }
    case "bookmarks": {
      requireNoAggregateSearch(page);
      const postId = requireScope(page, "bookmarks");
      const rows = await safeRows(client, AGGREGATE_SQL.bookmarks, [postId]);
      return pageResult(
        page,
        rows,
        null,
        "Selected visible-post aggregate only; bookmark identities are omitted."
      );
    }
    case "follows": {
      requireNoAggregateSearch(page);
      const rows = await safeRows(client, AGGREGATE_SQL.follows);
      return pageResult(
        page,
        rows,
        null,
        "De-identified social-graph aggregate only." + BOTH_SPACES_NOTICE
      );
    }
    case "liveViewers": {
      requireNoAggregateSearch(page);
      const streamId = requireScope(page, "liveViewers");
      const rows = await safeRows(client, AGGREGATE_SQL.liveViewers, [
        streamId,
      ]);
      return pageResult(
        page,
        rows,
        null,
        `Aggregate only; active means an unleft viewer fresh within ${VIEWER_LEASE_SECONDS} seconds.`
      );
    }
    case "reactions": {
      requireNoAggregateSearch(page);
      const postId = requireScope(page, "reactions");
      const rows = await safeRows(client, AGGREGATE_SQL.reactions, [postId]);
      return pageResult(
        page,
        rows,
        null,
        "Selected visible-post aggregate only; reactor identities are omitted."
      );
    }
    case "socialUploads": {
      requireNoAggregateSearch(page);
      const rows = await safeRows(client, AGGREGATE_SQL.socialUploads);
      return pageResult(
        page,
        rows,
        null,
        "Aggregate operational health only; URLs, keys, owners, and timestamps are omitted." +
          BOTH_SPACES_NOTICE
      );
    }
    case "_dataMigrations":
    case "activityCirclePreferences":
    case "activityPreferences":
    case "applicationSessions":
    case "conversationParticipants":
    case "conversations":
    case "liveSignals":
    case "messages":
    case "socialSeedMarkers":
      throw new AdminServiceError(
        403,
        "This source relation is protected metadata only"
      );
  }
}

function nativeContextValues(
  actor: AdminIdentity,
  appId: string,
  requestId: string,
  digest: string,
  note: string
): readonly unknown[] {
  return [
    actor.operatorId,
    actor.openId,
    actor.sessionFingerprint,
    appId,
    requestId,
    digest,
    note,
  ];
}

/**
 * Removing content through moderation permanently deletes the post and its
 * children in the source database. Before that happens, copy the evidence into
 * the immutable circles_admin.moderation_evidence_archive in the SAME
 * transaction: if the archive write fails, nothing is removed. The copy holds
 * only what the runtime role may already read (post text/type/author/dates and
 * the case summary), never reporter identity or media URLs.
 */
async function archiveModerationEvidence(
  client: AdminTransactionClient,
  actor: AdminIdentity,
  action: Extract<ParsedNativeAction, { type: "moderation.resolve" }>,
  requestId: string
): Promise<void> {
  const caseId = positiveId(action.id, "moderation case identifier");
  const circleId = positiveId(action.circleId, "circle identifier");
  const found = await safeRows(client, MODERATION_EVIDENCE_SOURCE_SQL, [
    caseId,
    circleId,
  ]);
  const row = found[0];
  // Missing case, already-resolved case, or no live post: nothing is about to be
  // deleted, so there is nothing to archive (the native routine decides the rest).
  if (!row || row.status !== "open" || row.snapshotPostId == null) return;
  const snapshot = {
    caseId,
    circleId,
    postId: Number(row.snapshotPostId),
    postAuthorId: Number(row.postAuthorId),
    postText: String(row.postText ?? ""),
    postMediaType: row.postMediaType == null ? null : String(row.postMediaType),
    postCreatedAt: row.postCreatedAt,
    postUpdatedAt: row.postUpdatedAt,
    caseReportCount: Number(row.reportCount),
    caseReasons: row.reasons,
  };
  await safeRows(client, MODERATION_EVIDENCE_INSERT_SQL, [
    randomUUID(),
    requestId,
    actor.operatorId,
    caseId,
    circleId,
    snapshot.postId,
    snapshot.postAuthorId,
    snapshot.postText,
    snapshot.postMediaType,
    snapshot.postCreatedAt,
    snapshot.postUpdatedAt,
    snapshot.caseReportCount,
    JSON.stringify(snapshot.caseReasons ?? []),
    action.note,
    payloadDigest(snapshot),
  ]);
}

async function callNativeOperation(
  client: AdminTransactionClient,
  actor: AdminIdentity,
  appId: string,
  action: ParsedNativeAction,
  requestId: string,
  digest: string
): Promise<void> {
  const context = nativeContextValues(
    actor,
    appId,
    requestId,
    digest,
    action.note
  );
  switch (action.type) {
    case "profile.correct":
      await nativeRows(client, NATIVE_CALL_SQL.native_profile_correct, [
        ...context,
        positiveId(action.id, "profile user identifier"),
        action.value.name,
        // The app validates the raw handle before removing an optional @.
        // Canonical "a" is therefore valid only via raw "@a". Preserve a
        // valid raw representation for the independently defensive SQL gate.
        action.value.handle.length === 1
          ? `@${action.value.handle}`
          : action.value.handle,
        action.value.bio,
      ]);
      return;
    case "circle.home":
      await nativeRows(client, NATIVE_CALL_SQL.native_circle_home, [
        ...context,
        positiveId(action.circleId, "circle identifier"),
        action.value.welcomeMessage,
        JSON.stringify(action.value.rules),
      ]);
      return;
    case "circle.pin":
      await nativeRows(client, NATIVE_CALL_SQL.native_circle_pin, [
        ...context,
        positiveId(action.circleId, "circle identifier"),
        action.value === null
          ? null
          : positiveId(action.value, "post identifier"),
      ]);
      return;
    case "membership.approve":
      await nativeRows(client, NATIVE_CALL_SQL.native_membership_approve, [
        ...context,
        positiveId(action.circleId, "circle identifier"),
        positiveId(action.userId, "member user identifier"),
      ]);
      return;
    case "membership.role":
      await nativeRows(client, NATIVE_CALL_SQL.native_membership_role, [
        ...context,
        positiveId(action.circleId, "circle identifier"),
        positiveId(action.userId, "member user identifier"),
        action.value,
      ]);
      return;
    case "membership.remove":
      await nativeRows(client, NATIVE_CALL_SQL.native_membership_remove, [
        ...context,
        positiveId(action.circleId, "circle identifier"),
        positiveId(action.userId, "member user identifier"),
      ]);
      return;
    case "moderation.resolve":
      await nativeRows(client, NATIVE_CALL_SQL.native_moderation_resolve, [
        ...context,
        positiveId(action.circleId, "circle identifier"),
        positiveId(action.id, "moderation case identifier"),
        action.value,
      ]);
      return;
    case "stream.forceEnd":
      await nativeRows(client, NATIVE_CALL_SQL.native_stream_force_end, [
        ...context,
        positiveId(action.id, "stream identifier"),
      ]);
      return;
  }
}

/**
 * Executes only reviewed SQL named operations. The connection itself never
 * receives source-table UPDATE/DELETE/INSERT privilege; the activation SQL
 * grants EXECUTE on the narrowly scoped operation functions instead.
 */
export async function executeNativeAction(
  pool: AdminTransactionalPool,
  actor: AdminIdentity,
  body: unknown,
  requestId: string | undefined
): Promise<NativeResult> {
  const action = parseNativeAction(body);
  const normalizedRequestId = assertUuid(requestId);
  const digest = requestDigest(action);
  const appId = currentAppId();
  return inTransaction(
    pool,
    { isolation: "SERIALIZABLE", mapError: nativeError },
    async client => {
      // Durable session and active operator are locked before replay lookup and
      // source mutation. The SECURITY DEFINER operation independently rechecks
      // the same facts and derives its source actor from this openId.
      const active = await safeRows(client, NATIVE_ACTIVE_SESSION_SQL, [
        actor.operatorId,
        actor.openId,
        actor.sessionFingerprint,
        appId,
      ]);
      if (!active[0]) {
        throw new AdminServiceError(
          403,
          "Administrative session is no longer authorized"
        );
      }
      const prior = await findPriorRequest(
        client,
        actor.operatorId,
        normalizedRequestId
      ).catch(error => {
        throw readerError(error);
      });
      if (prior) {
        if (prior.action !== action.type || prior.requestDigest !== digest) {
          throw new AdminServiceError(409, REQUEST_ID_REUSED_MESSAGE);
        }
        await nativeRows(client, NATIVE_REPLAY_SQL, [
          actor.operatorId,
          actor.openId,
          actor.sessionFingerprint,
          appId,
          action.type,
          Number(targetId(action)),
          "circleId" in action ? Number(action.circleId) : null,
        ]);
        return {
          action: action.type,
          targetId: prior.targetId,
          requestId: normalizedRequestId,
          idempotent: true,
          sourceApplied: true,
        };
      }
      // Teen/Adult separation: deny before any source effect, inside the same
      // SERIALIZABLE transaction as the operation itself.
      await guardNativeActionAgeSpace(client, action);
      if (action.type === "moderation.resolve" && action.value === "remove") {
        await archiveModerationEvidence(
          client,
          actor,
          action,
          normalizedRequestId
        );
      }
      await callNativeOperation(
        client,
        actor,
        appId,
        action,
        normalizedRequestId,
        digest
      );
      return {
        action: action.type,
        targetId: targetId(action),
        requestId: normalizedRequestId,
        idempotent: false,
        sourceApplied: true,
      };
    }
  );
}
