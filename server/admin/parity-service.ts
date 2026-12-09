import { escapeLike } from "./control-pages";
import { codePointLength } from "../../shared/enhancements/saved-views";
import { ENV } from "../_core/env";
import {
  isReadBoundaryCapabilityIssue,
  nativeActionCapabilityIssues,
  nativeCapabilityIssues,
} from "./parity-capabilities";
import { NATIVE_POLICY_OVERLAY_CONTRACTS } from "./parity-capability-cohorts";
import {
  type ScopedReadContext,
  scopedReadAuthorityIssues,
  withScopedReadAuthority,
} from "./scoped-read-authority";
import { cachedSourceReadiness } from "./source-readiness";
import {
  DATA_CURSOR_MAX_LIMIT,
  bindDataCursor,
  decodeDataCursor,
  encodeDataCursor,
  isDataCursorTimestamp,
  type DataCursorPayload,
  type DataCursorTable,
} from "./data-cursor";
import { createHash } from "node:crypto";
import {
  MOBILE_SCHEMA,
  canNativeAct,
  type DataPage,
  type NativeAction,
  type SourceTable,
  type NativeResult,
  type SourceParityStatus,
} from "@shared/parity";
import { isAdminRole } from "@shared/admin";
import { TABLE_POLICIES } from "@shared/parity-policy";
import {
  NATIVE_ACTION_SIGNATURES,
  routineIdentity,
} from "@shared/native-signatures";
import {
  APP_CATALOG_CAPTURED_AT,
  APPROVED_PRODUCTS_MOBILE_SCHEMA,
  schemaForSourceColumns,
} from "@shared/mobile-schema-current";
import { CATALOG_TABLE_POLICIES } from "@shared/catalog-table-policies";
import {
  deriveAdminReportReviewFlag,
  readReportReviewThresholdReadiness,
} from "./report-review-threshold";
import sourceNativePolicyOverlays from "../../shared/source-native-policy-overlays.json";
import { AdminServiceError } from "./service";
import {
  deleteLiveKitRoomIfConfigured,
  removeLiveKitCohostIfConfigured,
} from "./livekit-room";
import type {
  AdminIdentity,
  AdminQueryClient,
  AdminTransactionalPool,
  AdminTransactionClient,
} from "./types";

type Row = Record<string, unknown>;

type SourceRole = "user" | "admin" | null;
type LiveReader = {
  operatorRole: AdminIdentity["role"];
  sourceUserId: number | null;
  sourceUserRole: SourceRole;
};
const SOURCE_TABLE_POLICIES = {
  ...TABLE_POLICIES,
  ...CATALOG_TABLE_POLICIES,
};

function sourcePolicy(table: SourceTable) {
  return SOURCE_TABLE_POLICIES[table];
}

type ParsedPageQuery = {
  table: SourceTable;
  q: string;
  offset: number;
  limit: number;
  scope: number | null;
  cursor: CursorState | null;
};

/**
 * Cursor pagination state for the heaviest source tables. `anchor` is null on
 * the first page (an empty cursor value starts keyset paging from the top); a
 * decoded continuation cursor carries the keyset anchor of the last row.
 */
type CursorState = {
  table: DataCursorTable;
  q: string;
  scope: number | null;
  limit: number;
  anchor: DataCursorPayload | null;
};

type PagedResult = {
  rows: Row[];
  total: number;
  hasMore: boolean;
};

type ParsedNativeAction = NativeAction & { note: string };

const MAX_OFFSET = 10_000_000;
const MAX_INT_ID = 2_147_483_647;
const VIEWER_LEASE_SECONDS = 30;
const HOST_LEASE_SECONDS = 45;
const NATIVE_FUNCTIONS = [
  "native_profile_correct",
  "native_circle_home",
  "native_circle_pin",
  "native_membership_approve",
  "native_membership_role",
  "native_membership_remove",
  "native_moderation_resolve",
  "native_stream_force_end",
] as const;
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const POSITIVE_ID = /^[1-9][0-9]{0,9}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown, field: string): string {
  if (typeof value !== "string")
    throw new AdminServiceError(400, `${field} must be plain text`);
  return value;
}

function requireExactKeys(
  value: Record<string, unknown>,
  keys: readonly string[]
) {
  if (Object.keys(value).some(key => !keys.includes(key))) {
    throw new AdminServiceError(400, "Unexpected request field");
  }
}

function positiveId(value: unknown, field: string): number {
  const stringValue = typeof value === "number" ? String(value) : value;
  if (
    typeof stringValue !== "string" ||
    !POSITIVE_ID.test(stringValue) ||
    !Number.isSafeInteger(Number(stringValue)) ||
    Number(stringValue) > MAX_INT_ID
  ) {
    throw new AdminServiceError(400, `Invalid ${field}`);
  }
  return Number(stringValue);
}

function decimalQueryInteger(
  value: unknown,
  field: string,
  minimum: number,
  maximum: number
): number {
  const stringValue = typeof value === "number" ? String(value) : value;
  if (
    typeof stringValue !== "string" ||
    !/^[0-9]+$/.test(stringValue) ||
    !Number.isSafeInteger(Number(stringValue)) ||
    Number(stringValue) < minimum ||
    Number(stringValue) > maximum
  ) {
    throw new AdminServiceError(400, `${field} is out of range`);
  }
  return Number(stringValue);
}

function optionalScope(value: unknown): number | null {
  if (
    value === undefined ||
    value === null ||
    (typeof value === "string" && value.trim() === "")
  )
    return null;
  return decimalQueryInteger(value, "scope", 1, MAX_INT_ID);
}

function assertUuid(value: string | undefined): string {
  if (!value || !UUID.test(value))
    throw new AdminServiceError(400, "A UUID request ID is required");
  return value.toLowerCase();
}

function numeric(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function normalizeForCompare(value: unknown): string {
  return (
    String(value ?? "")
      .replace(/\s+/g, " ")
      // pg_get_constraintdef(..., true) may render an equivalent varchar[] to
      // text[] coercion as per-element `varchar::text` casts instead of a final
      // `::text[]` cast. Normalize that formatter-only distinction, while every
      // identifier, operator, value, constraint state, and other type remains
      // an exact comparison.
      .replace(/::character varying::text/g, "::character varying")
      .replace(/\]::text\[\]/g, "]")
      .replace(/;$/, "")
      .trim()
  );
}

function namedNativeError(error: unknown): AdminServiceError | null {
  const candidate = error as { code?: unknown; message?: unknown };
  const message =
    typeof candidate?.message === "string" ? candidate.message : "";
  if (candidate?.code === "P0001") {
    if (message.startsWith("NATIVE_BAD_REQUEST"))
      return new AdminServiceError(400, "Native operation input is invalid");
    if (message.startsWith("NATIVE_FORBIDDEN"))
      return new AdminServiceError(403, "Native operation is not authorized");
    if (message.startsWith("NATIVE_NOT_FOUND"))
      return new AdminServiceError(
        404,
        "Native operation target was not found"
      );
    if (message.startsWith("NATIVE_CONFLICT"))
      return new AdminServiceError(
        409,
        "Native operation conflicts with current source state"
      );
  }
  return null;
}

function nativeError(error: unknown): AdminServiceError {
  if (error instanceof AdminServiceError) return error;
  const named = namedNativeError(error);
  if (named) return named;
  const candidate = error as { code?: unknown };
  if (candidate?.code === "23505" || candidate?.code === "40001")
    return new AdminServiceError(
      409,
      "Native operation conflicts with current source state"
    );
  return new AdminServiceError(
    409,
    "Native source operation could not be completed"
  );
}

function readerError(error: unknown): AdminServiceError {
  if (error instanceof AdminServiceError) return error;
  return new AdminServiceError(
    503,
    "Administrative service is temporarily unavailable"
  );
}

function nativeReaderError(error: unknown): AdminServiceError {
  if (error instanceof AdminServiceError) return error;
  // Only declared native semantic errors retain mutation-style status codes.
  // Driver failures (including constraint/serialization errors) remain 503 reads.
  return namedNativeError(error) ?? readerError(error);
}

/** LiveKit follows the committed database change and never fails that change. */
async function disconnectLiveKitAfterCommit(
  action: NativeAction
): Promise<void> {
  if (action.type === "stream.forceEnd") {
    await deleteLiveKitRoomIfConfigured(Number(action.id));
  } else if (action.type === "stream.removeCohost") {
    await removeLiveKitCohostIfConfigured(
      Number(action.id),
      Number(action.userId)
    );
  }
}

/** Drops every open co-host when a force-end has already ended the stream. */
async function releaseStreamCohosts(
  client: AdminQueryClient,
  streamId: number
): Promise<void> {
  try {
    const ready = await client.query<Row>(
      `SELECT pg_catalog.to_regprocedure('circles_admin.native_stream_release_cohosts(integer)') IS NOT NULL AS ready`
    );
    if (ready.rows[0]?.ready !== true) return;
    await client.query(
      `SELECT circles_admin.native_stream_release_cohosts($1::int)`,
      [streamId]
    );
  } catch {
    // The sealed force-end already ran in this transaction. A missing release
    // routine leaves co-host rows for the app lease expiry to close.
  }
}

async function queryRows(
  client: AdminQueryClient,
  sql: string,
  values: readonly unknown[],
  translate: (error: unknown) => AdminServiceError
): Promise<Row[]> {
  try {
    return (await client.query(sql, values)).rows;
  } catch (error) {
    throw translate(error);
  }
}

async function safeRows(
  client: AdminQueryClient,
  sql: string,
  values: readonly unknown[] = []
): Promise<Row[]> {
  return queryRows(client, sql, values, readerError);
}

async function nativeRows(
  client: AdminQueryClient,
  sql: string,
  values: readonly unknown[] = []
): Promise<Row[]> {
  return queryRows(client, sql, values, nativeError);
}

/**
 * The removal-hold read routine ships with the prepared removal-hold artifact
 * (integration/prepared-removal-hold-20261203). Until it is installed, native
 * moderation removal still deletes the post, so hold state is neither read nor
 * claimed.
 */
async function removalHoldInstalled(
  client: AdminQueryClient
): Promise<boolean> {
  const rows = await safeRows(
    client,
    `SELECT EXISTS (
       SELECT 1 FROM pg_catalog.pg_proc p
       JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'circles_admin' AND p.proname = 'native_post_removal_hold'
     ) AS present`
  );
  return rows[0]?.present === true;
}

async function requireLiveReader(
  client: AdminQueryClient,
  actor: AdminIdentity,
  appId: string
): Promise<LiveReader> {
  const rows = await safeRows(
    client,
    `SELECT o.role AS operator_role, source_user.id AS source_user_id,
       source_user.role::text AS source_user_role
     FROM circles_admin.sessions s
     JOIN circles_admin.operators o ON o.id = s.operator_id
     LEFT JOIN circles_app.users source_user ON source_user.id = circles_admin.source_user_id_for_open_id(o.open_id)
     WHERE o.id = $1::uuid
       AND o.open_id = $2
       AND s.fingerprint = $3
       AND s.app_id = $4
       AND s.revoked_at IS NULL
       AND s.expires_at > now()
       AND o.status = 'active'
     LIMIT 1`,
    [actor.operatorId, actor.openId, actor.sessionFingerprint, appId]
  );
  const row = rows[0];
  if (!row)
    throw new AdminServiceError(
      403,
      "Administrative session is no longer authorized"
    );
  const operatorRole = String(row.operator_role);
  if (!isAdminRole(operatorRole)) {
    throw new AdminServiceError(
      403,
      "Administrative session is no longer authorized"
    );
  }
  const sourceUserId = Number(row.source_user_id);
  return {
    operatorRole: operatorRole as AdminIdentity["role"],
    sourceUserId:
      Number.isSafeInteger(sourceUserId) && sourceUserId > 0
        ? sourceUserId
        : null,
    sourceUserRole:
      row.source_user_role === "admin"
        ? "admin"
        : row.source_user_role === "user"
          ? "user"
          : null,
  };
}

function canReadPrivateBroadly(reader: LiveReader): boolean {
  return (
    (reader.operatorRole === "owner" || reader.operatorRole === "admin") &&
    reader.sourceUserRole === "admin"
  );
}

async function circleMembershipRole(
  client: AdminQueryClient,
  reader: LiveReader,
  circleId: number
): Promise<string | null> {
  if (!reader.sourceUserId) return null;
  const rows = await safeRows(
    client,
    `SELECT role::text AS role
     FROM circles_app.memberships
     WHERE "circleId" = $1::int AND "userId" = $2::int
     LIMIT 1`,
    [circleId, reader.sourceUserId]
  );
  return typeof rows[0]?.role === "string" ? rows[0].role : null;
}

function parsePageQuery(
  query: Record<string, unknown>,
  sessionFingerprint: string
): ParsedPageQuery {
  const table = query.table;
  if (
    typeof table !== "string" ||
    !Object.prototype.hasOwnProperty.call(SOURCE_TABLE_POLICIES, table)
  ) {
    throw new AdminServiceError(400, "Unknown mobile source table");
  }
  const q = query.q === undefined ? "" : asString(query.q, "q");
  if (codePointLength(q) > 128)
    throw new AdminServiceError(400, "q must contain at most 128 code points");
  const rawCursor = query.cursor;
  if (
    rawCursor !== undefined &&
    rawCursor !== null &&
    typeof rawCursor !== "string"
  )
    throw new AdminServiceError(400, "cursor must be plain text");
  const hasCursor = typeof rawCursor === "string";
  const offset = hasCursor
    ? query.offset === undefined
      ? 0
      : decimalQueryInteger(query.offset, "offset", 0, 0)
    : query.offset === undefined
      ? 0
      : decimalQueryInteger(query.offset, "offset", 0, MAX_OFFSET);
  const limit =
    query.limit === undefined
      ? 20
      : decimalQueryInteger(
          query.limit,
          "limit",
          1,
          hasCursor ? DATA_CURSOR_MAX_LIMIT : 50
        );
  const scope = optionalScope(query.scope);
  let cursor: CursorState | null = null;
  if (hasCursor) {
    const cursorTable =
      table === "users" || table === "posts"
        ? (table as DataCursorTable)
        : null;
    if (!cursorTable)
      throw new AdminServiceError(
        400,
        "cursor pagination is only available for the users and posts source tables"
      );
    // An empty cursor value starts keyset paging from the very first row, so
    // the walked pages always cover the full filtered set.
    const anchor =
      rawCursor === ""
        ? null
        : bindDataCursor(decodeDataCursor(rawCursor!, sessionFingerprint), {
            table: cursorTable,
            q,
            scope,
            limit,
          });
    cursor = { table: cursorTable, q, scope, limit, anchor };
  }
  return {
    table: table as SourceTable,
    q,
    offset,
    limit,
    scope,
    cursor,
  };
}

async function paged(
  client: AdminQueryClient,
  page: ParsedPageQuery,
  rowsSql: string,
  countSql: string,
  values: readonly unknown[]
): Promise<PagedResult> {
  const [rows, countRows] = await Promise.all([
    safeRows(client, rowsSql, [...values, page.limit, page.offset]),
    safeRows(client, countSql, values),
  ]);
  return { rows, total: numeric(countRows[0]?.total), hasMore: false };
}

/**
 * Keyset variant of `paged` for cursor-paginated tables: `rowsSql` already
 * carries the cursor predicate and fetches one extra row so the caller can
 * issue a continuation cursor only when a following page truly exists.
 */
async function cursorPaged(
  client: AdminQueryClient,
  page: ParsedPageQuery,
  rowsSql: string,
  countSql: string,
  rowsValues: readonly unknown[],
  countValues: readonly unknown[]
): Promise<PagedResult> {
  const [fetched, countRows] = await Promise.all([
    safeRows(client, rowsSql, [...rowsValues, page.limit + 1]),
    safeRows(client, countSql, countValues),
  ]);
  return {
    rows: fetched.slice(0, page.limit),
    total: numeric(countRows[0]?.total),
    hasMore: fetched.length > page.limit,
  };
}

/**
 * Builds the signed continuation cursor from the final row of a cursor page.
 * A missing or unparseable anchor stops pagination instead of failing a read.
 */
function nextDataCursor(
  page: ParsedPageQuery,
  result: PagedResult,
  sessionFingerprint: string
): string | null {
  if (!page.cursor || !result.hasMore) return null;
  const last = result.rows.at(-1);
  if (!last) return null;
  const anchorId = Number(last.id);
  if (!Number.isSafeInteger(anchorId) || anchorId < 1) return null;
  let anchorCreatedAt: string | null = null;
  if (page.cursor.table === "posts") {
    // The anchor must carry the source's microsecond precision. A Date.toISOString()
    // anchor is truncated to milliseconds, and the next page compares it against a
    // microsecond column: every row inside the anchor's millisecond with a smaller id
    // is then skipped, silently and permanently.
    if (!isDataCursorTimestamp(last.createdAtExact)) return null;
    anchorCreatedAt = last.createdAtExact as string;
  }
  return encodeDataCursor(
    {
      version: 1,
      table: page.cursor.table,
      q: page.cursor.q,
      scope: page.cursor.scope,
      limit: page.cursor.limit,
      anchorId,
      anchorCreatedAt,
    },
    sessionFingerprint
  );
}

/** Host, co-host history, and chat mutes for rows the scoped stream read already returned. */
async function attachStreamStage(
  client: AdminQueryClient,
  rows: Row[]
): Promise<Row[]> {
  if (!rows.length) return rows;
  const ids = rows
    .map(row => Number(row.id))
    .filter(id => Number.isInteger(id) && id > 0);
  if (!ids.length) return rows;
  try {
    const ready = await client.query<Row>(
      `SELECT pg_catalog.to_regclass('circles_app."liveCoHosts"') IS NOT NULL AS cohosts,
              pg_catalog.to_regclass('circles_app."liveViewerMutes"') IS NOT NULL AS mutes`
    );
    const cohosts =
      ready.rows[0]?.cohosts === true
        ? (
            await client.query<Row>(
              `SELECT c."streamId" AS "streamId", c."userId" AS "userId", c.status,
                      c."invitedBy" AS "invitedBy", c."joinedAt" AS "joinedAt",
                      c."leftAt" AS "leftAt", p.name AS name, ip.name AS "invitedByName"
               FROM circles_app."liveCoHosts" c
               LEFT JOIN circles_app.profiles p ON p."userId" = c."userId"
               LEFT JOIN circles_app.profiles ip ON ip."userId" = c."invitedBy"
               WHERE c."streamId" = ANY($1::int[])
               ORDER BY c."joinedAt" NULLS LAST, c.id`,
              [ids]
            )
          ).rows
        : [];
    const mutes =
      ready.rows[0]?.mutes === true
        ? (
            await client.query<Row>(
              `SELECT m."streamId" AS "streamId", m."userId" AS "userId",
                      m."mutedBy" AS "mutedBy", p.name AS name, mp.name AS "mutedByName"
               FROM circles_app."liveViewerMutes" m
               LEFT JOIN circles_app.profiles p ON p."userId" = m."userId"
               LEFT JOIN circles_app.profiles mp ON mp."userId" = m."mutedBy"
               WHERE m."streamId" = ANY($1::int[])
               ORDER BY m."userId"`,
              [ids]
            )
          ).rows
        : [];
    return rows.map(row => {
      const stage = cohosts.filter(item => item.streamId === row.id);
      const muted = mutes.filter(item => item.streamId === row.id);
      const cohostSummary = stage
        .map(item => {
          const when = item.joinedAt ? ` joined ${String(item.joinedAt)}` : "";
          const left = item.leftAt ? ` left ${String(item.leftAt)}` : "";
          return `${String(item.status)}: ${String(item.name ?? item.userId)} (invited by ${String(item.invitedByName ?? item.invitedBy)})${when}${left}`;
        })
        .join("; ");
      const chatMuteSummary = muted
        .map(
          item =>
            `${String(item.name ?? item.userId)} muted by ${String(item.mutedByName ?? item.mutedBy)}`
        )
        .join("; ");
      return { ...row, cohostSummary, chatMuteSummary };
    });
  } catch {
    return rows.map(row => ({
      ...row,
      cohostSummary: "",
      chatMuteSummary: "",
    }));
  }
}

function pageResult(
  page: ParsedPageQuery,
  rows: Row[],
  total: number | null,
  notice: string,
  aggregate?: Record<string, number>
): DataPage {
  return {
    table: page.table,
    fields: sourcePolicy(page.table).fields,
    rows,
    total,
    offset: page.offset,
    limit: page.limit,
    scope: page.scope === null ? "global" : String(page.scope),
    ...(aggregate ? { aggregate } : {}),
    notice,
  };
}

function requireScope(page: ParsedPageQuery, label: string): number {
  if (page.scope === null)
    throw new AdminServiceError(400, `${label} requires a selected scope`);
  return page.scope;
}

function requireNoAggregateSearch(page: ParsedPageQuery): void {
  if (page.q)
    throw new AdminServiceError(400, "This aggregate does not support q");
}

function scopedPageContext(page: ParsedPageQuery): ScopedReadContext | null {
  switch (page.table) {
    case "circles":
      return page.scope === null
        ? null
        : {
            resource: "circle",
            resourceId: page.scope,
            requirement: "content",
          };
    case "posts":
      return page.scope === null
        ? null
        : {
            resource: "circle",
            resourceId: page.scope,
            requirement: "content",
          };
    case "streams":
      return page.scope === null
        ? null
        : {
            resource: "stream",
            resourceId: page.scope,
            requirement: "content",
          };
    case "memberships":
    case "moderationCases":
      return {
        resource: "circle",
        resourceId: requireScope(page, page.table),
        requirement: "moderator",
      };
    case "comments":
    case "bookmarks":
    case "reactions":
      return {
        resource: "post",
        resourceId: requireScope(page, page.table),
        requirement: "content",
      };
    case "reports":
      return {
        resource: "post",
        resourceId: requireScope(page, "reports"),
        requirement: "moderator",
      };
    case "circleEvents":
    case "circleEventRsvps":
      return {
        resource: "circle",
        resourceId: requireScope(page, page.table),
        requirement: "content",
      };
    case "postMediaAlts":
      return {
        resource: "post",
        resourceId: requireScope(page, "postMediaAlts"),
        requirement: "content",
      };
    case "moderationActions":
      return {
        resource: "case",
        resourceId: requireScope(page, "moderationActions"),
        requirement: "moderator",
      };
    case "liveChat":
      return {
        resource: "stream",
        resourceId: requireScope(page, "liveChat"),
        requirement: "stream_moderator",
      };
    case "liveViewers":
      return {
        resource: "stream",
        resourceId: requireScope(page, "liveViewers"),
        requirement: "content",
      };
    default:
      return null;
  }
}

function currentAppId(): string {
  const appId = ENV.appId;
  if (!appId) {
    throw new AdminServiceError(503, "Live source data is unavailable");
  }
  return appId;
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
  const page = parsePageQuery(query, actor.sessionFingerprint);
  const policy = sourcePolicy(page.table);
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
    return withScopedReadAuthority(pool, actor, appId, context, async client =>
      loadForCurrentReader(
        client,
        await requireLiveReader(client, actor, appId)
      )
    );
  }
  return loadForCurrentReader(
    pool,
    await requireLiveReader(pool, actor, appId)
  );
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
      const badgeReadable = await approvedProductFieldReadable(
        client,
        "users",
        "operatorVerified"
      );
      // Suspension state comes from migration 0011. Until it is installed the
      // column is unknown (NULL), so the directory still loads.
      const suspensionInstalled =
        (
          await safeRows(
            client,
            `SELECT EXISTS (
             SELECT 1 FROM pg_catalog.pg_proc p
             JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
             WHERE n.nspname = 'circles_admin' AND p.proname = 'native_user_suspended'
           ) AS present`
          )
        )[0]?.present === true;
      const select = `SELECT u.id, COALESCE(u.name, '') AS name, u.role::text AS role,
           u."createdAt" AS "createdAt", u."lastSignedIn" AS "lastSignedIn",
           COALESCE(p.name, '') AS "profileName", COALESCE(p.handle, '') AS handle,
           COALESCE(p.avatar, '') AS avatar,
           (SELECT count(*)::int FROM circles_app.posts po WHERE po."authorId" = u.id) AS "postCount",
           (SELECT count(*)::int FROM circles_app.memberships m WHERE m."userId" = u.id) AS "circleCount",
           ${suspensionInstalled ? "circles_admin.native_user_suspended(u.id)" : "NULL::boolean"} AS suspended,
           ${badgeReadable ? 'u."operatorVerified"' : "NULL::boolean"} AS "operatorVerified"
         FROM circles_app.users u
         LEFT JOIN circles_app.profiles p ON p."userId" = u.id`;
      const where = `WHERE ($1::text = '' OR COALESCE(p.name, u.name, '') ILIKE $2 ESCAPE '\\' OR COALESCE(p.handle, '') ILIKE $2 ESCAPE '\\')`;
      const countSql = `SELECT count(*)::int AS total
         FROM circles_app.users u LEFT JOIN circles_app.profiles p ON p."userId" = u.id
         ${where}`;
      const result = page.cursor
        ? await cursorPaged(
            client,
            page,
            page.cursor.anchor
              ? `${select}
         ${where}
           AND u.id > $3::int
         ORDER BY u.id ASC LIMIT $4`
              : `${select}
         ${where}
         ORDER BY u.id ASC LIMIT $3`,
            countSql,
            page.cursor.anchor
              ? [page.q, like, page.cursor.anchor.anchorId]
              : [page.q, like],
            [page.q, like]
          )
        : await paged(
            client,
            page,
            `${select}
         ${where}
         ORDER BY u.id ASC LIMIT $3 OFFSET $4`,
            countSql,
            [page.q, like]
          );
      const response = pageResult(
        page,
        result.rows,
        result.total,
        "Owner/admin projection; openId and private behavior are omitted."
      );
      if (page.cursor)
        response.nextCursor = nextDataCursor(
          page,
          result,
          actor.sessionFingerprint
        );
      return response;
    }
    case "profiles": {
      const result = await paged(
        client,
        page,
        `SELECT p."userId" AS "userId", p.name, p.handle, p.bio, p.avatar, p.cover,
           p."createdAt" AS "createdAt", p."updatedAt" AS "updatedAt"
         FROM circles_app.profiles p
         WHERE ($1::text = '' OR p.name ILIKE $2 ESCAPE '\\' OR p.handle ILIKE $2 ESCAPE '\\')
         ORDER BY p."userId" ASC LIMIT $3 OFFSET $4`,
        `SELECT count(*)::int AS total FROM circles_app.profiles p
         WHERE ($1::text = '' OR p.name ILIKE $2 ESCAPE '\\' OR p.handle ILIKE $2 ESCAPE '\\')`,
        [page.q, like]
      );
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
      const pauseReadable = await approvedProductFieldReadable(
        client,
        "circles",
        "paused"
      );
      const result = await paged(
        client,
        page,
        `SELECT c.id, c.name, c.description, c.category, c.privacy::text AS privacy, c.image, c.color,
           c."createdAt" AS "createdAt", c."updatedAt" AS "updatedAt",
           (SELECT count(*)::int FROM circles_app.memberships m WHERE m."circleId" = c.id AND m.role <> 'pending') AS "memberCount",
           (SELECT count(*)::int FROM circles_app.posts p WHERE p."circleId" = c.id) AS "postCount",
           ${pauseReadable ? "c.paused" : "NULL::boolean"} AS paused
         FROM circles_app.circles c
         WHERE ($1::int IS NULL OR c.id = $1)
           AND ($2::boolean OR c.privacy = 'public')
           AND ($3::text = '' OR c.name ILIKE $4 ESCAPE '\\' OR c.description ILIKE $4 ESCAPE '\\')
         ORDER BY c."createdAt" DESC, c.id DESC LIMIT $5 OFFSET $6`,
        `SELECT count(*)::int AS total FROM circles_app.circles c
         WHERE ($1::int IS NULL OR c.id = $1)
           AND ($2::boolean OR c.privacy = 'public')
           AND ($3::text = '' OR c.name ILIKE $4 ESCAPE '\\' OR c.description ILIKE $4 ESCAPE '\\')`,
        [page.scope, allowPrivateCircle, page.q, like]
      );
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
        const home = await queryRows(
          client,
          `SELECT circles_admin.native_circle_home_read($1::uuid,$2::text,$3::text,$4::text,$5::int) AS home`,
          [
            actor.operatorId,
            actor.openId,
            actor.sessionFingerprint,
            appId,
            page.scope,
          ],
          nativeReaderError
        );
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
      const holdInstalled = await removalHoldInstalled(client);
      const takedownInstalled =
        (
          await safeRows(
            client,
            `SELECT EXISTS (
             SELECT 1 FROM pg_catalog.pg_proc p
             JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
             WHERE n.nspname = 'circles_admin' AND p.proname = 'native_post_taken_down'
           ) AS present`
          )
        )[0]?.present === true;
      const select = `SELECT p.id, p."authorId" AS "authorId", p."circleId" AS "circleId", p.text,
           p."mediaType"::text AS "mediaType", p."createdAt" AS "createdAt", p."updatedAt" AS "updatedAt",
           to_char(p."createdAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "createdAtExact",
           (SELECT count(*)::int FROM circles_app.reactions r WHERE r."postId" = p.id) AS "reactionCount",
           (SELECT count(*)::int FROM circles_app.comments cm WHERE cm."postId" = p.id) AS "commentCount",
           ${holdInstalled ? "circles_admin.native_post_removal_hold(p.id)" : "NULL::jsonb"} AS "removalHold",
           ${takedownInstalled ? "circles_admin.native_post_taken_down(p.id)" : "NULL::boolean"} AS "takenDown"
         FROM circles_app.posts p
         LEFT JOIN circles_app.circles c ON c.id = p."circleId"`;
      const where = `WHERE ($1::int IS NULL OR p."circleId" = $1)
           AND (p."circleId" IS NULL OR c.privacy = 'public' OR $2::boolean)
           AND ($3::text = '' OR p.text ILIKE $4 ESCAPE '\\')`;
      const order = `ORDER BY p."createdAt" DESC, p.id DESC`;
      const countSql = `SELECT count(*)::int AS total FROM circles_app.posts p
         LEFT JOIN circles_app.circles c ON c.id = p."circleId"
         ${where}`;
      const baseValues = [page.scope, allowPrivatePosts, page.q, like];
      const result = page.cursor
        ? await cursorPaged(
            client,
            page,
            page.cursor.anchor
              ? `${select}
         ${where}
           AND (p."createdAt", p.id) < ($5::timestamptz, $6::int)
         ${order} LIMIT $7`
              : `${select}
         ${where}
         ${order} LIMIT $5`,
            countSql,
            page.cursor.anchor
              ? [
                  ...baseValues,
                  page.cursor.anchor.anchorCreatedAt,
                  page.cursor.anchor.anchorId,
                ]
              : baseValues,
            baseValues
          )
        : await paged(
            client,
            page,
            `${select}
         ${where}
         ${order} LIMIT $5 OFFSET $6`,
            countSql,
            baseValues
          );
      const response = pageResult(
        page,
        result.rows,
        result.total,
        "Private text/media require source-platform-admin or approved exact-circle membership."
      );
      if (page.cursor)
        response.nextCursor = nextDataCursor(
          page,
          result,
          actor.sessionFingerprint
        );
      return response;
    }
    case "streams": {
      const allowPrivateStreams =
        canReadPrivateBroadly(reader) || page.scope !== null;
      const result = await paged(
        client,
        page,
        `SELECT s.id, s.title, s."circleId" AS "circleId", s.thumbnail, s.status::text AS status,
           s."createdAt" AS "createdAt", s."endedAt" AS "endedAt", s."hostId" AS "hostId",
           (SELECT p.name FROM circles_app.profiles p WHERE p."userId" = s."hostId") AS "hostName",
           (SELECT count(*)::int FROM circles_app."liveViewers" lv
            WHERE lv."streamId" = s.id AND lv."leftAt" IS NULL
              AND lv."lastSeenAt" > now() - interval '30 seconds') AS "activeViewerCount"
         FROM circles_app.streams s
         LEFT JOIN circles_app.circles c ON c.id = s."circleId"
         WHERE ($1::int IS NULL OR s.id = $1)
           AND (s."circleId" IS NULL OR c.privacy = 'public' OR $2::boolean)
           AND ($3::text = '' OR s.title ILIKE $4 ESCAPE '\\')
         ORDER BY s."createdAt" DESC, s.id DESC LIMIT $5 OFFSET $6`,
        `SELECT count(*)::int AS total FROM circles_app.streams s
         LEFT JOIN circles_app.circles c ON c.id = s."circleId"
         WHERE ($1::int IS NULL OR s.id = $1)
           AND (s."circleId" IS NULL OR c.privacy = 'public' OR $2::boolean)
           AND ($3::text = '' OR s.title ILIKE $4 ESCAPE '\\')`,
        [page.scope, allowPrivateStreams, page.q, like]
      );
      return pageResult(
        page,
        await attachStreamStage(client, result.rows),
        result.total,
        `Viewer totals use the native ${VIEWER_LEASE_SECONDS}-second freshness lease. Co-hosts and chat mutes appear when those tables are installed; private circles stay on this same scoped read.`
      );
    }
    case "memberships": {
      const circleId = requireScope(page, "memberships");
      const result = await paged(
        client,
        page,
        `SELECT m.id, m."circleId" AS "circleId", m."userId" AS "userId", m.role::text AS role,
           m."createdAt" AS "createdAt", m."updatedAt" AS "updatedAt", p.name, p.handle, p.avatar
         FROM circles_app.memberships m
         LEFT JOIN circles_app.profiles p ON p."userId" = m."userId"
         WHERE m."circleId" = $1::int
           AND ($2::text = '' OR COALESCE(p.name, '') ILIKE $3 ESCAPE '\\' OR COALESCE(p.handle, '') ILIKE $3 ESCAPE '\\')
         ORDER BY m."createdAt" ASC, m.id ASC LIMIT $4 OFFSET $5`,
        `SELECT count(*)::int AS total FROM circles_app.memberships m
         LEFT JOIN circles_app.profiles p ON p."userId" = m."userId"
         WHERE m."circleId" = $1::int
           AND ($2::text = '' OR COALESCE(p.name, '') ILIKE $3 ESCAPE '\\' OR COALESCE(p.handle, '') ILIKE $3 ESCAPE '\\')`,
        [circleId, page.q, like]
      );
      return pageResult(
        page,
        result.rows,
        result.total,
        "Exact-circle owner/moderator scope only; no cross-circle member browsing."
      );
    }
    case "comments": {
      const postId = requireScope(page, "comments");
      const result = await paged(
        client,
        page,
        `SELECT c.id, c."postId" AS "postId", c.text, c."createdAt" AS "createdAt", c."updatedAt" AS "updatedAt"
         FROM circles_app.comments c
         WHERE c."postId" = $1::int AND ($2::text = '' OR c.text ILIKE $3 ESCAPE '\\')
         ORDER BY c."createdAt" ASC, c.id ASC LIMIT $4 OFFSET $5`,
        `SELECT count(*)::int AS total FROM circles_app.comments c
         WHERE c."postId" = $1::int AND ($2::text = '' OR c.text ILIKE $3 ESCAPE '\\')`,
        [postId, page.q, like]
      );
      return pageResult(
        page,
        result.rows,
        result.total,
        "Comments require an exact parent-post scope."
      );
    }
    case "reports": {
      const postId = requireScope(page, "reports");
      const review = await readReportReviewThresholdReadiness(client);
      const targetCases = await safeRows(
        client,
        `SELECT c.status,
          (SELECT count(*)::int FROM circles_app.reports r WHERE r."postId"=$1::int LIMIT 1) AS "currentOpenReportCount"
        FROM circles_app."moderationCases" c JOIN circles_app.posts p ON p.id=c."postId" AND p."circleId"=c."circleId"
        WHERE p.id=$1::int LIMIT 2`,
        [postId]
      );
      const targetCase = targetCases.length === 1 ? targetCases[0] : null;
      const reviewFlag = deriveAdminReportReviewFlag(
        targetCase?.status,
        targetCase?.currentOpenReportCount,
        review.ready ? review.threshold : null
      );
      const result = await paged(
        client,
        page,
        `SELECT r.id, r."postId" AS "postId", r.reason, r."createdAt" AS "createdAt", r."updatedAt" AS "updatedAt"
         FROM circles_app.reports r
         WHERE r."postId" = $1::int AND ($2::text = '' OR r.reason ILIKE $3 ESCAPE '\\')
         ORDER BY r."createdAt" DESC, r.id DESC LIMIT $4 OFFSET $5`,
        `SELECT count(*)::int AS total FROM circles_app.reports r
         WHERE r."postId" = $1::int AND ($2::text = '' OR r.reason ILIKE $3 ESCAPE '\\')`,
        [postId, page.q, like]
      );
      return pageResult(
        page,
        result.rows.map(row => ({ ...row, ...reviewFlag })),
        result.total,
        "Reporter identity is never selected. Human-review flags use the actual current case and all current unique reports for this authorized target, never search-page totals or automatic deletion."
      );
    }
    case "moderationCases": {
      const circleId = requireScope(page, "moderationCases");
      const review = await readReportReviewThresholdReadiness(client);
      const removalMode = (await removalHoldInstalled(client))
        ? "hold"
        : "delete";
      const result = await paged(
        client,
        page,
        `SELECT id, "circleId" AS "circleId", "postId" AS "postId", "sourcePostId" AS "sourcePostId",
           '${removalMode}'::text AS "removalMode",
           status, "reportCount" AS "reportCount", reasons, "createdAt" AS "createdAt",
           "lastReportedAt" AS "lastReportedAt", "resolvedAt" AS "resolvedAt",
           CASE WHEN status <> 'open' THEN NULL
             ELSE (SELECT count(*)::int FROM circles_app.reports r WHERE r."postId" = c."sourcePostId" LIMIT 1)
           END AS "currentOpenReportCount"
         FROM circles_app."moderationCases" c
         WHERE "circleId" = $1::int AND ($2::text = '' OR status ILIKE $3 ESCAPE '\\')
         ORDER BY id DESC LIMIT $4 OFFSET $5`,
        `SELECT count(*)::int AS total FROM circles_app."moderationCases"
         WHERE "circleId" = $1::int AND ($2::text = '' OR status ILIKE $3 ESCAPE '\\')`,
        [circleId, page.q, like]
      );
      return pageResult(
        page,
        result.rows.map(row => ({
          ...row,
          ...deriveAdminReportReviewFlag(
            row.status,
            row.currentOpenReportCount,
            review.ready ? review.threshold : null
          ),
        })),
        result.total,
        "Case scope is authorized against current circle membership. Human-review flags use current unique reports, never automatic deletion; an unavailable threshold is not zero or false."
      );
    }
    case "moderationActions": {
      const caseId = requireScope(page, "moderationActions");
      const result = await paged(
        client,
        page,
        `SELECT a.id, a."caseId" AS "caseId", a.decision, a.note, a."createdAt" AS "createdAt",
           COALESCE(p.name, '') AS "reviewerName"
         FROM circles_app."moderationActions" a
         LEFT JOIN circles_app.profiles p ON p."userId" = a."reviewerId"
         WHERE a."caseId" = $1::int AND ($2::text = '' OR a.decision ILIKE $3 ESCAPE '\\')
         ORDER BY a.id DESC LIMIT $4 OFFSET $5`,
        `SELECT count(*)::int AS total FROM circles_app."moderationActions" a
         WHERE a."caseId" = $1::int AND ($2::text = '' OR a.decision ILIKE $3 ESCAPE '\\')`,
        [caseId, page.q, like]
      );
      return pageResult(
        page,
        result.rows,
        result.total,
        "Action history is immutable and only visible through its authorized parent case."
      );
    }
    case "liveChat": {
      const streamId = requireScope(page, "liveChat");
      const result = await paged(
        client,
        page,
        `SELECT id, "streamId" AS "streamId", "userName" AS "userName", avatar, text, "createdAt" AS "createdAt"
         FROM circles_app."liveChat"
         WHERE "streamId" = $1::int AND ($2::text = '' OR text ILIKE $3 ESCAPE '\\')
         ORDER BY "createdAt" DESC, id DESC LIMIT $4 OFFSET $5`,
        `SELECT count(*)::int AS total FROM circles_app."liveChat"
         WHERE "streamId" = $1::int AND ($2::text = '' OR text ILIKE $3 ESCAPE '\\')`,
        [streamId, page.q, like]
      );
      return pageResult(
        page,
        result.rows,
        result.total,
        "Live chat requires exact stream moderation authority and is unavailable to analysts."
      );
    }
    case "activeHostLeases": {
      requireNoAggregateSearch(page);
      const rows = await safeRows(
        client,
        `SELECT count(*)::int AS "activeLeaseCount" FROM circles_app."activeHostLeases"
         WHERE "streamId" IS NOT NULL AND "lastHeartbeatAt" > now() - interval '${HOST_LEASE_SECONDS} seconds'`
      );
      return pageResult(
        page,
        rows,
        null,
        "Aggregate only; host identities and precise heartbeat times are omitted.",
        {
          activeLeaseCount: numeric(rows[0]?.activeLeaseCount),
        }
      );
    }
    case "activityItems": {
      requireNoAggregateSearch(page);
      const rows = await safeRows(
        client,
        `SELECT kind, count(*)::int AS total,
           count(*) FILTER (WHERE "readAt" IS NULL)::int AS unread
         FROM circles_app."activityItems" GROUP BY kind ORDER BY kind ASC`
      );
      return pageResult(
        page,
        rows,
        null,
        "Recipient and actor identities are not selected."
      );
    }
    case "bookmarks": {
      requireNoAggregateSearch(page);
      const postId = requireScope(page, "bookmarks");
      const rows = await safeRows(
        client,
        `SELECT $1::int AS "postId", count(*)::int AS total
         FROM circles_app.bookmarks WHERE "postId" = $1::int`,
        [postId]
      );
      return pageResult(
        page,
        rows,
        null,
        "Selected visible-post aggregate only; bookmark identities are omitted."
      );
    }
    case "follows": {
      requireNoAggregateSearch(page);
      const rows = await safeRows(
        client,
        `SELECT count(*)::int AS total,
           count(*) FILTER (WHERE "createdAt" >= current_date)::int AS "createdToday"
         FROM circles_app.follows`
      );
      return pageResult(
        page,
        rows,
        null,
        "De-identified social-graph aggregate only."
      );
    }
    case "liveViewers": {
      requireNoAggregateSearch(page);
      const streamId = requireScope(page, "liveViewers");
      const rows = await safeRows(
        client,
        `SELECT $1::int AS "streamId", count(*)::int AS "activeViewerCount"
         FROM circles_app."liveViewers"
         WHERE "streamId" = $1::int AND "leftAt" IS NULL
           AND "lastSeenAt" > now() - interval '${VIEWER_LEASE_SECONDS} seconds'`,
        [streamId]
      );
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
      const rows = await safeRows(
        client,
        `SELECT $1::int AS "postId", type::text AS type, count(*)::int AS total
         FROM circles_app.reactions WHERE "postId" = $1::int GROUP BY type ORDER BY type ASC`,
        [postId]
      );
      return pageResult(
        page,
        rows,
        null,
        "Selected visible-post aggregate only; reactor identities are omitted."
      );
    }
    case "socialUploads": {
      requireNoAggregateSearch(page);
      const rows = await safeRows(
        client,
        `SELECT "mimeType" AS "mimeType", count(*)::int AS total, COALESCE(sum(bytes), 0)::bigint AS bytes,
           count(*) FILTER (WHERE "claimedAt" IS NOT NULL)::int AS claimed
         FROM circles_app."socialUploads" GROUP BY "mimeType" ORDER BY "mimeType" ASC`
      );
      return pageResult(
        page,
        rows,
        null,
        "Aggregate operational health only; URLs, keys, owners, and timestamps are omitted."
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
    case "messageReactions":
    case "messageReplies":
    case "conversationMutes":
    case "commentClientIds":
      throw new AdminServiceError(
        403,
        "This source relation is protected metadata only"
      );
    case "circleEvents": {
      const circleId = requireScope(page, "circleEvents");
      const result = await paged(
        client,
        page,
        `SELECT id, "circleId" AS "circleId", title, description, location,
           "startsAt" AS "startsAt", "endsAt" AS "endsAt", "createdAt" AS "createdAt"
         FROM circles_app."circleEvents"
         WHERE "circleId" = $1::int
           AND ($2::text = '' OR title ILIKE $3 ESCAPE '\\' OR description ILIKE $3 ESCAPE '\\')
         ORDER BY "startsAt" ASC, id ASC LIMIT $4 OFFSET $5`,
        `SELECT count(*)::int AS total FROM circles_app."circleEvents"
         WHERE "circleId" = $1::int
           AND ($2::text = '' OR title ILIKE $3 ESCAPE '\\' OR description ILIKE $3 ESCAPE '\\')`,
        [circleId, page.q, like]
      );
      return pageResult(
        page,
        result.rows,
        result.total,
        "Events require an exact circle scope. The creator account is not selected."
      );
    }
    case "circleEventRsvps": {
      requireNoAggregateSearch(page);
      const circleId = requireScope(page, "circleEventRsvps");
      const rows = await safeRows(
        client,
        `SELECT r."eventId" AS "eventId", r.status, count(*)::int AS total
         FROM circles_app."circleEventRsvps" r
         JOIN circles_app."circleEvents" e ON e.id = r."eventId"
         WHERE e."circleId" = $1::int
         GROUP BY r."eventId", r.status
         ORDER BY r."eventId" ASC, r.status ASC`,
        [circleId]
      );
      return pageResult(
        page,
        rows,
        null,
        "RSVP totals for events in the selected circle. Member identities are omitted."
      );
    }
    case "postMediaAlts": {
      const postId = requireScope(page, "postMediaAlts");
      const result = await paged(
        client,
        page,
        `SELECT "postId" AS "postId", alt, "updatedAt" AS "updatedAt"
         FROM circles_app."postMediaAlts"
         WHERE "postId" = $1::int AND ($2::text = '' OR alt ILIKE $3 ESCAPE '\\')
         ORDER BY "postId" ASC LIMIT $4 OFFSET $5`,
        `SELECT count(*)::int AS total FROM circles_app."postMediaAlts"
         WHERE "postId" = $1::int AND ($2::text = '' OR alt ILIKE $3 ESCAPE '\\')`,
        [postId, page.q, like]
      );
      return pageResult(
        page,
        result.rows,
        result.total,
        "Media descriptions require an exact parent-post scope."
      );
    }
  }
}

async function approvedProductFieldReadable(
  client: AdminQueryClient,
  table: "users" | "circles",
  column: "operatorVerified" | "paused"
): Promise<boolean> {
  const status = await inspectSourceParityStatus(client);
  if (
    !status.ready ||
    !status.sourceWritesReady ||
    status.capturedAt !== APPROVED_PRODUCTS_MOBILE_SCHEMA.capturedAt
  )
    return false;
  const result = await safeRows(
    client,
    `SELECT pg_catalog.has_column_privilege(current_user,$1::text,$2::text,'SELECT') AS readable LIMIT 1`,
    [`circles_app.${table}`, column]
  );
  return result[0]?.readable === true;
}

function normalizedNote(value: unknown): string {
  const note = asString(value, "note").trim();
  const length = codePointLength(note);
  if (length < 5 || length > 500) {
    throw new AdminServiceError(400, "note must contain 5 to 500 code points");
  }
  return note;
}

/** Source moderation permits a deliberately blank, trimmed decision note. */
function normalizedModerationNote(value: unknown): string {
  const note = asString(value, "note").trim();
  if (codePointLength(note) > 500) {
    throw new AdminServiceError(
      400,
      "moderation note must contain at most 500 code points"
    );
  }
  return note;
}

function normalizedProfileValue(value: unknown): {
  name: string;
  handle: string;
  bio: string;
} {
  if (!isRecord(value))
    throw new AdminServiceError(400, "profile value is required");
  requireExactKeys(value, ["name", "handle", "bio"]);
  const name = asString(value.name, "name").trim();
  const rawHandle = asString(value.handle, "handle").trim();
  const handle = rawHandle.replace(/^@+/, "").toLowerCase();
  const bio = asString(value.bio, "bio").trim();
  // Match the app router: JavaScript String#trim and UTF-16 String#length.
  if (!name || name.length > 120)
    throw new AdminServiceError(400, "name must contain 1 to 120 characters");
  if (
    rawHandle.length < 2 ||
    rawHandle.length > 48 ||
    !/^@?[a-zA-Z0-9_.-]+$/.test(rawHandle)
  ) {
    throw new AdminServiceError(400, "handle is invalid");
  }
  if (bio.length > 2000)
    throw new AdminServiceError(
      400,
      "bio must contain at most 2000 characters"
    );
  return { name, handle, bio };
}

function normalizedCircleHomeValue(value: unknown): {
  welcomeMessage: string;
  rules: string[];
} {
  if (!isRecord(value))
    throw new AdminServiceError(400, "circle home value is required");
  requireExactKeys(value, ["welcomeMessage", "rules"]);
  const welcomeMessage = asString(
    value.welcomeMessage,
    "welcomeMessage"
  ).trim();
  if (codePointLength(welcomeMessage) > 2000)
    throw new AdminServiceError(
      400,
      "welcomeMessage must contain at most 2000 code points"
    );
  if (!Array.isArray(value.rules) || value.rules.length > 10)
    throw new AdminServiceError(400, "rules must contain at most 10 items");
  const seen = new Set<string>();
  const rules = value.rules.map(rule => {
    const normalized = asString(rule, "rule").trim();
    if (
      !normalized ||
      /[\r\n]/.test(rule) ||
      codePointLength(normalized) > 300
    ) {
      throw new AdminServiceError(
        400,
        "Each rule must be nonblank, single-line, and at most 300 code points"
      );
    }
    const key = normalized.replace(/[A-Z]/g, letter => letter.toLowerCase());
    if (seen.has(key)) throw new AdminServiceError(400, "rules must be unique");
    seen.add(key);
    return normalized;
  });
  return { welcomeMessage, rules };
}

function parseNativeAction(body: unknown): ParsedNativeAction {
  if (!isRecord(body))
    throw new AdminServiceError(400, "Native action body must be an object");
  const type = asString(body.type, "type");
  const note =
    type === "moderation.resolve"
      ? normalizedModerationNote(body.note)
      : normalizedNote(body.note);
  switch (type) {
    case "profile.correct": {
      requireExactKeys(body, ["type", "id", "value", "note"]);
      return {
        type,
        id: String(positiveId(body.id, "profile user identifier")),
        value: normalizedProfileValue(body.value),
        note,
      };
    }
    case "circle.home": {
      requireExactKeys(body, ["type", "circleId", "value", "note"]);
      return {
        type,
        circleId: String(positiveId(body.circleId, "circle identifier")),
        value: normalizedCircleHomeValue(body.value),
        note,
      };
    }
    case "circle.pin": {
      requireExactKeys(body, ["type", "circleId", "value", "note"]);
      if (body.value !== null && typeof body.value !== "string")
        throw new AdminServiceError(
          400,
          "pin value must be a post identifier or null"
        );
      return {
        type,
        circleId: String(positiveId(body.circleId, "circle identifier")),
        value:
          body.value === null
            ? null
            : String(positiveId(body.value, "post identifier")),
        note,
      };
    }
    case "membership.approve":
    case "membership.role":
    case "membership.remove": {
      requireExactKeys(
        body,
        type === "membership.role"
          ? ["type", "circleId", "userId", "value", "note"]
          : ["type", "circleId", "userId", "note"]
      );
      const common = {
        type,
        circleId: String(positiveId(body.circleId, "circle identifier")),
        userId: String(positiveId(body.userId, "member user identifier")),
        note,
      };
      if (type === "membership.role") {
        if (body.value !== "member" && body.value !== "moderator")
          throw new AdminServiceError(
            400,
            "membership role must be member or moderator"
          );
        return { ...common, type, value: body.value };
      }
      return common as Extract<
        NativeAction,
        { type: "membership.approve" | "membership.remove" }
      >;
    }
    case "moderation.resolve": {
      requireExactKeys(body, ["type", "circleId", "id", "value", "note"]);
      if (body.value !== "keep" && body.value !== "remove")
        throw new AdminServiceError(
          400,
          "moderation decision must be keep or remove"
        );
      return {
        type,
        circleId: String(positiveId(body.circleId, "circle identifier")),
        id: String(positiveId(body.id, "moderation case identifier")),
        value: body.value,
        note,
      };
    }
    case "stream.forceEnd": {
      requireExactKeys(body, ["type", "id", "note"]);
      return {
        type,
        id: String(positiveId(body.id, "stream identifier")),
        note,
      };
    }
    case "stream.removeCohost": {
      requireExactKeys(body, ["type", "id", "userId", "note"]);
      return {
        type,
        id: String(positiveId(body.id, "stream identifier")),
        userId: String(positiveId(body.userId, "co-host user identifier")),
        note,
      };
    }
    case "user.suspend":
    case "user.unsuspend": {
      requireExactKeys(body, ["type", "userId", "note"]);
      return {
        type,
        userId: String(positiveId(body.userId, "member user identifier")),
        note: normalizedNote(body.note),
      };
    }
    case "user.verification": {
      requireExactKeys(body, ["type", "userId", "value", "note"]);
      if (typeof body.value !== "boolean")
        throw new AdminServiceError(400, "badge value must be boolean");
      return {
        type,
        userId: String(positiveId(body.userId, "member user identifier")),
        value: body.value,
        note,
      };
    }
    case "circle.pause": {
      requireExactKeys(body, ["type", "circleId", "value", "note"]);
      if (typeof body.value !== "boolean")
        throw new AdminServiceError(400, "pause value must be boolean");
      return {
        type,
        circleId: String(positiveId(body.circleId, "circle identifier")),
        value: body.value,
        note,
      };
    }
    case "post.takedown":
    case "post.restore": {
      requireExactKeys(body, ["type", "id", "note"]);
      return {
        type,
        id: String(positiveId(body.id, "post identifier")),
        note: normalizedNote(body.note),
      };
    }
    default:
      throw new AdminServiceError(400, "Unsupported native action");
  }
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (isRecord(value)) {
    return `{${Object.keys(value)
      .sort()
      .map(key => `${JSON.stringify(key)}:${stableJson(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function requestDigest(action: ParsedNativeAction): string {
  return createHash("sha256").update(stableJson(action), "utf8").digest("hex");
}

function targetId(action: ParsedNativeAction): string {
  switch (action.type) {
    case "circle.home":
    case "circle.pin":
    case "circle.pause":
      return action.circleId;
    case "membership.approve":
    case "membership.role":
    case "membership.remove":
    case "user.suspend":
    case "user.unsuspend":
    case "user.verification":
      return action.userId;
    default:
      return action.id;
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

function targetKind(action: ParsedNativeAction): string {
  switch (action.type) {
    case "profile.correct":
    case "user.suspend":
    case "user.unsuspend":
    case "user.verification":
      return "user";
    case "circle.home":
    case "circle.pin":
    case "circle.pause":
      return "circle";
    case "membership.approve":
    case "membership.role":
    case "membership.remove":
      return "membership";
    case "moderation.resolve":
      return "moderationCase";
    case "stream.forceEnd":
    case "stream.removeCohost":
      return "stream";
    case "post.takedown":
    case "post.restore":
      return "post";
  }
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
      await nativeRows(
        client,
        `SELECT circles_admin.native_profile_correct($1::uuid, $2::text, $3::text, $4::text, $5::uuid, $6::text, $7::text, $8::int, $9::text, $10::text, $11::text)`,
        [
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
        ]
      );
      return;
    case "circle.home":
      await nativeRows(
        client,
        `SELECT circles_admin.native_circle_home($1::uuid, $2::text, $3::text, $4::text, $5::uuid, $6::text, $7::text, $8::int, $9::text, $10::jsonb)`,
        [
          ...context,
          positiveId(action.circleId, "circle identifier"),
          action.value.welcomeMessage,
          JSON.stringify(action.value.rules),
        ]
      );
      return;
    case "circle.pin":
      await nativeRows(
        client,
        `SELECT circles_admin.native_circle_pin($1::uuid, $2::text, $3::text, $4::text, $5::uuid, $6::text, $7::text, $8::int, $9::int)`,
        [
          ...context,
          positiveId(action.circleId, "circle identifier"),
          action.value === null
            ? null
            : positiveId(action.value, "post identifier"),
        ]
      );
      return;
    case "membership.approve":
      await nativeRows(
        client,
        `SELECT circles_admin.native_membership_approve($1::uuid, $2::text, $3::text, $4::text, $5::uuid, $6::text, $7::text, $8::int, $9::int)`,
        [
          ...context,
          positiveId(action.circleId, "circle identifier"),
          positiveId(action.userId, "member user identifier"),
        ]
      );
      return;
    case "membership.role":
      await nativeRows(
        client,
        `SELECT circles_admin.native_membership_role($1::uuid, $2::text, $3::text, $4::text, $5::uuid, $6::text, $7::text, $8::int, $9::int, $10::text)`,
        [
          ...context,
          positiveId(action.circleId, "circle identifier"),
          positiveId(action.userId, "member user identifier"),
          action.value,
        ]
      );
      return;
    case "membership.remove":
      await nativeRows(
        client,
        `SELECT circles_admin.native_membership_remove($1::uuid, $2::text, $3::text, $4::text, $5::uuid, $6::text, $7::text, $8::int, $9::int)`,
        [
          ...context,
          positiveId(action.circleId, "circle identifier"),
          positiveId(action.userId, "member user identifier"),
        ]
      );
      return;
    case "moderation.resolve":
      await nativeRows(
        client,
        `SELECT circles_admin.native_moderation_resolve($1::uuid, $2::text, $3::text, $4::text, $5::uuid, $6::text, $7::text, $8::int, $9::int, $10::text)`,
        [
          ...context,
          positiveId(action.circleId, "circle identifier"),
          positiveId(action.id, "moderation case identifier"),
          action.value,
        ]
      );
      return;
    case "stream.forceEnd":
      await nativeRows(
        client,
        `SELECT circles_admin.native_stream_force_end($1::uuid, $2::text, $3::text, $4::text, $5::uuid, $6::text, $7::text, $8::int)`,
        [...context, positiveId(action.id, "stream identifier")]
      );
      await releaseStreamCohosts(
        client,
        positiveId(action.id, "stream identifier")
      );
      return;
    case "stream.removeCohost":
      await nativeRows(
        client,
        `SELECT circles_admin.native_stream_remove_cohost($1::uuid, $2::text, $3::text, $4::text, $5::uuid, $6::text, $7::text, $8::int, $9::int)`,
        [
          ...context,
          positiveId(action.id, "stream identifier"),
          positiveId(action.userId, "co-host user identifier"),
        ]
      );
      return;
    case "user.suspend":
      await nativeRows(
        client,
        `SELECT circles_admin.native_user_suspend($1::uuid, $2::text, $3::text, $4::text, $5::uuid, $6::text, $7::text, $8::int)`,
        [...context, positiveId(action.userId, "member user identifier")]
      );
      return;
    case "user.unsuspend":
      await nativeRows(
        client,
        `SELECT circles_admin.native_user_unsuspend($1::uuid, $2::text, $3::text, $4::text, $5::uuid, $6::text, $7::text, $8::int)`,
        [...context, positiveId(action.userId, "member user identifier")]
      );
      return;
    case "user.verification":
      await nativeRows(
        client,
        `SELECT circles_admin.native_user_set_verification($1::uuid,$2::text,$3::text,$4::text,$5::uuid,$6::text,$7::text,$8::int,$9::boolean) LIMIT 1`,
        [
          ...context,
          positiveId(action.userId, "member user identifier"),
          action.value,
        ]
      );
      return;
    case "circle.pause":
      await nativeRows(
        client,
        `SELECT circles_admin.native_circle_set_paused($1::uuid,$2::text,$3::text,$4::text,$5::uuid,$6::text,$7::text,$8::int,$9::boolean) LIMIT 1`,
        [
          ...context,
          positiveId(action.circleId, "circle identifier"),
          action.value,
        ]
      );
      return;
    case "post.takedown":
      await nativeRows(
        client,
        `SELECT circles_admin.native_post_takedown($1::uuid, $2::text, $3::text, $4::text, $5::uuid, $6::text, $7::text, $8::int)`,
        [...context, positiveId(action.id, "post identifier")]
      );
      return;
    case "post.restore": {
      // The fresh readiness guard requires the complete sealed removal-hold
      // contract. There is no fallback to the draft installer-owned restore.
      await nativeRows(
        client,
        `SELECT circles_admin.native_post_restore($1::uuid, $2::text, $3::text, $4::text, $5::uuid, $6::text, $7::text, $8::int)`,
        [...context, positiveId(action.id, "post identifier")]
      );
      return;
    }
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
  const client = await pool.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL SERIALIZABLE");
    await client.query("SET LOCAL statement_timeout = '8s'");
    await client.query("SET LOCAL lock_timeout = '8s'");
    // Durable session and active operator are locked before replay lookup and
    // source mutation. The SECURITY DEFINER operation independently rechecks
    // the same facts and derives its source actor from this openId.
    const active = await safeRows(
      client,
      `SELECT o.id::text, o.role::text AS role
       FROM circles_admin.operators o
       JOIN circles_admin.sessions s ON s.operator_id = o.id
       WHERE o.id = $1::uuid AND o.open_id = $2
         AND s.fingerprint = $3 AND s.app_id = $4::text
         AND s.revoked_at IS NULL AND s.expires_at > now()
         AND o.status = 'active'
       FOR UPDATE OF o, s`,
      [actor.operatorId, actor.openId, actor.sessionFingerprint, appId]
    );
    if (!active[0]) {
      throw new AdminServiceError(
        403,
        "Administrative session is no longer authorized"
      );
    }
    // Application-layer role gate, checked against the role read under the
    // row lock above (not the request's cached actor.role), so a demotion that
    // commits first is honoured. The SECURITY DEFINER source function still
    // applies its own exact-circle / platform-admin authority after this.
    const liveRole = active[0].role;
    if (!isAdminRole(liveRole) || !canNativeAct(liveRole, action.type)) {
      throw new AdminServiceError(
        403,
        "Your console role cannot run this operation"
      );
    }
    // Probe the authoritative catalog on this transaction client, never the
    // cached browser/page status. This gates both new dispatch and replay but
    // does not replace the locked actor check or SQL resource authorization.
    await requireNativeWriteReadiness(client, action);
    const prior = await safeRows(
      client,
      `SELECT actor_operator_id::text, request_id::text, action, target_kind,
              target_id, request_digest, note, request_metadata
       FROM circles_admin.audit
       WHERE actor_operator_id = $1::uuid AND request_id = $2::uuid
       LIMIT 1`,
      [actor.operatorId, normalizedRequestId]
    );
    if (prior[0]) {
      const productAction =
        action.type === "user.verification" || action.type === "circle.pause";
      const envelope = prior[0].request_metadata;
      const productMetadata =
        isRecord(envelope) && isRecord(envelope.metadata)
          ? envelope.metadata
          : null;
      const productValue =
        action.type === "user.verification"
          ? productMetadata?.value
          : productMetadata?.paused;
      if (
        prior[0].actor_operator_id !== actor.operatorId ||
        prior[0].request_id !== normalizedRequestId ||
        prior[0].action !== action.type ||
        prior[0].target_kind !== targetKind(action) ||
        prior[0].target_id !== targetId(action) ||
        prior[0].request_digest !== digest ||
        prior[0].note !== action.note ||
        (productAction && productValue !== action.value)
      ) {
        throw new AdminServiceError(
          409,
          "request ID was already used for a different operation or payload"
        );
      }
      if (action.type === "stream.removeCohost") {
        await client.query("COMMIT");
        await removeLiveKitCohostIfConfigured(
          Number(action.id),
          Number(action.userId)
        );
        return {
          action: action.type,
          targetId: targetId(action),
          requestId: normalizedRequestId,
          idempotent: true,
          sourceApplied: true,
        };
      }
      await nativeRows(
        client,
        action.type === "user.verification" || action.type === "circle.pause"
          ? `SELECT circles_admin.native_assert_product_replay($1::uuid,$2::text,$3::text,$4::text,$5::text,$6::int,$7::int) LIMIT 1`
          : `SELECT circles_admin.native_assert_replay($1::uuid,$2::text,$3::text,$4::text,$5::text,$6::int,$7::int)`,
        [
          actor.operatorId,
          actor.openId,
          actor.sessionFingerprint,
          appId,
          action.type,
          Number(targetId(action)),
          "circleId" in action ? Number(action.circleId) : null,
        ]
      );
      await client.query("COMMIT");
      await disconnectLiveKitAfterCommit(action);
      return {
        action: action.type,
        targetId: String(prior[0].target_id),
        requestId: normalizedRequestId,
        idempotent: true,
        sourceApplied: true,
      };
    }
    await callNativeOperation(
      client,
      actor,
      appId,
      action,
      normalizedRequestId,
      digest
    );
    await client.query("COMMIT");
    await disconnectLiveKitAfterCommit(action);
    return {
      action: action.type,
      targetId: targetId(action),
      requestId: normalizedRequestId,
      idempotent: false,
      sourceApplied: true,
    };
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // The transaction may already be closed by a serialization failure.
    }
    throw nativeError(error);
  } finally {
    client.release();
  }
}

function expectedTableMap(columns: readonly Row[], enums: readonly Row[]) {
  const contract = schemaForSourceColumns(columns, enums);
  return new Map<string, (typeof contract.tables)[number]>(
    contract.tables.map(table => [table.table_name, table])
  );
}

function arrayValue(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value === "string") {
    return value === "{}"
      ? []
      : value.replace(/^\{/, "").replace(/\}$/, "").split(",");
  }
  return [];
}

function hasBoolean(value: unknown): boolean {
  return value === true || value === "t" || value === "true" || value === 1;
}

export function compareSourceContract(rows: {
  tables: Row[];
  columns: Row[];
  constraints: Row[];
  policies: Row[];
  enums: Row[];
  indexes: Row[];
}): string[] {
  const issues: string[] = [];
  const contract = schemaForSourceColumns(rows.columns, rows.enums);
  const current49 =
    contract.tables.length === 49 ||
    contract.capturedAt === APP_CATALOG_CAPTURED_AT;
  const productSchema = contract.tables.some(
    table =>
      table.table_name === "users" &&
      table.columns.some(column => column.name === "operatorVerified")
  );
  const expectedTables = expectedTableMap(rows.columns, rows.enums);
  const actualTables = new Map(
    rows.tables.map(row => [String(row.table_name), row])
  );
  for (const [name, expected] of expectedTables) {
    const actual = actualTables.get(name);
    if (!actual) {
      issues.push(`${name}: missing relation`);
      continue;
    }
    if (hasBoolean(actual.rls_enabled) !== expected.rls_enabled)
      issues.push(`${name}: RLS enabled differs from contract`);
    if (hasBoolean(actual.rls_forced) !== expected.rls_forced)
      issues.push(`${name}: RLS force setting differs from contract`);
  }
  for (const name of actualTables.keys()) {
    if (!expectedTables.has(name)) issues.push(`${name}: unexpected relation`);
  }

  for (const [name, expected] of expectedTables) {
    const expectedColumns = new Map(
      expected.columns.map(column => [column.name, column])
    );
    const actualColumns = new Map(
      rows.columns
        .filter(row => row.table_name === name)
        .map(row => [String(row.name), row])
    );
    for (const [columnName, expectedColumn] of expectedColumns) {
      const actual = actualColumns.get(columnName);
      if (!actual) {
        issues.push(`${name}.${columnName}: missing column`);
        continue;
      }
      if (String(actual.type) !== expectedColumn.type)
        issues.push(`${name}.${columnName}: type differs`);
      if (String(actual.nullable) !== expectedColumn.nullable)
        issues.push(`${name}.${columnName}: nullability differs`);
      if (
        normalizeForCompare(actual.default) !==
        normalizeForCompare(expectedColumn.default)
      )
        issues.push(`${name}.${columnName}: default differs`);
      if (
        normalizeForCompare(actual.identity) !==
        normalizeForCompare(expectedColumn.identity)
      )
        issues.push(`${name}.${columnName}: identity differs`);
      if (
        String(actual.udt_schema) !== expectedColumn.udt_schema ||
        String(actual.udt_name) !== expectedColumn.udt_name
      )
        issues.push(`${name}.${columnName}: underlying type differs`);
      if (numeric(actual.max_length) !== numeric(expectedColumn.maxLength))
        issues.push(`${name}.${columnName}: length differs`);
    }
    for (const columnName of actualColumns.keys()) {
      if (!expectedColumns.has(columnName as never))
        issues.push(`${name}.${columnName}: unexpected column`);
    }

    const expectedConstraints = new Map(
      expected.constraints.map(constraint => [
        constraint.constraint_name,
        constraint,
      ])
    );
    const actualConstraints = new Map(
      rows.constraints
        .filter(row => row.table_name === name)
        .map(row => [String(row.constraint_name), row])
    );
    for (const [constraintName, expectedConstraint] of expectedConstraints) {
      const actual = actualConstraints.get(constraintName);
      if (!actual) {
        issues.push(`${name}.${constraintName}: missing constraint`);
        continue;
      }
      if (String(actual.constraint_type) !== expectedConstraint.constraint_type)
        issues.push(`${name}.${constraintName}: constraint type differs`);
      if (hasBoolean(actual.validated) !== expectedConstraint.validated)
        issues.push(`${name}.${constraintName}: constraint validation differs`);
      if (
        normalizeForCompare(actual.definition) !==
        normalizeForCompare(expectedConstraint.definition)
      )
        issues.push(`${name}.${constraintName}: constraint definition differs`);
    }
    for (const constraintName of actualConstraints.keys()) {
      if (!expectedConstraints.has(constraintName as never))
        issues.push(`${name}.${constraintName}: unexpected constraint`);
    }

    const expectedIndexes = new Map(
      (
        (expected as typeof expected & { indexes?: readonly Row[] }).indexes ??
        []
      ).map(index => [String(index.index_name), index])
    );
    const actualIndexes = new Map(
      rows.indexes
        .filter(row => row.table_name === name)
        .map(row => [String(row.index_name), row])
    );
    for (const [indexName, expectedIndex] of expectedIndexes) {
      const actual = actualIndexes.get(indexName);
      if (!actual) {
        issues.push(`${name}.${indexName}: missing index`);
        continue;
      }
      if (hasBoolean(actual.is_unique) !== hasBoolean(expectedIndex.is_unique))
        issues.push(`${name}.${indexName}: index uniqueness differs`);
      if (
        hasBoolean(actual.constraint_backed) !==
        hasBoolean(expectedIndex.constraint_backed)
      )
        issues.push(`${name}.${indexName}: index constraint backing differs`);
      if (
        normalizeForCompare(actual.definition) !==
        normalizeForCompare(expectedIndex.definition)
      )
        issues.push(`${name}.${indexName}: index definition differs`);
      if (
        current49 &&
        (!hasBoolean(actual.is_valid) || !hasBoolean(actual.is_ready))
      )
        issues.push(`${name}.${indexName}: index is not valid and ready`);
    }
    for (const indexName of actualIndexes.keys()) {
      if (!expectedIndexes.has(indexName))
        issues.push(`${name}.${indexName}: unexpected index`);
    }

    // Current49 accepts only finite reviewed Admin-only policy overlays.
    // Helper/ACL/bundle completeness remains an independent capability check.
    const expectedPolicies = new Map<string, Row>(
      expected.policies.map(policy => [policy.policyname, policy])
    );
    const actualPolicies = new Map(
      rows.policies
        .filter(row => row.tablename === name)
        .map(row => [String(row.policyname), row])
    );
    if (current49) {
      if (
        productSchema &&
        name === "users" &&
        actualPolicies.has("circles_admin_native_users_badge_only")
      )
        expectedPolicies.delete("circles_admin_native_users_lock_only");
      for (const policy of [
        ...sourceNativePolicyOverlays,
        ...(productSchema ? NATIVE_POLICY_OVERLAY_CONTRACTS : []),
      ]) {
        if (policy.tablename === name && actualPolicies.has(policy.policyname))
          expectedPolicies.set(policy.policyname, policy);
      }
      if (
        productSchema &&
        name === "users" &&
        actualPolicies.has("circles_admin_native_users_badge_only") &&
        actualPolicies.has("circles_admin_native_users_lock_only")
      )
        issues.push(
          "users: badge-only and lock-only policies must not coexist"
        );
      for (const policyName of actualPolicies.keys()) {
        if (!expectedPolicies.has(policyName))
          issues.push(`${name}.${policyName}: unexpected RLS policy`);
      }
    }
    for (const [policyName, expectedPolicy] of expectedPolicies) {
      const actual = actualPolicies.get(policyName);
      if (!actual) {
        issues.push(`${name}.${policyName}: missing mobile RLS policy`);
        continue;
      }
      if (
        String(actual.cmd) !== expectedPolicy.cmd ||
        String(actual.roles) !== expectedPolicy.roles ||
        String(actual.permissive) !== expectedPolicy.permissive
      )
        issues.push(
          `${name}.${policyName}: RLS policy command, role or permissiveness differs`
        );
      if (
        normalizeForCompare(actual.qual) !==
        normalizeForCompare(expectedPolicy.qual)
      )
        issues.push(`${name}.${policyName}: RLS policy predicate differs`);
      if (
        normalizeForCompare(actual.with_check) !==
        normalizeForCompare(expectedPolicy.with_check)
      )
        issues.push(`${name}.${policyName}: RLS policy check differs`);
    }
  }

  const expectedEnums = new Map(
    contract.enums.map(item => [`${item.schema_name}.${item.type_name}`, item])
  );
  const actualEnums = new Map(
    rows.enums.map(row => [`${row.schema_name}.${row.type_name}`, row])
  );
  for (const [key, expectedEnum] of expectedEnums) {
    const actual = actualEnums.get(key);
    if (!actual) {
      issues.push(`${key}: missing enum`);
      continue;
    }
    const actualValues = arrayValue(actual.values);
    if (actualValues.join("\u0000") !== expectedEnum.values.join("\u0000"))
      issues.push(`${key}: enum values differ`);
  }
  for (const key of actualEnums.keys()) {
    if (!expectedEnums.has(key)) issues.push(`${key}: unexpected enum`);
  }
  return issues;
}

/**
 * Inspects pg_catalog instead of information_schema so the status remains
 * useful without granting raw SELECT on protected relations. No database error
 * is returned to callers; a failed inspection reports an unavailable source.
 */
export async function inspectSourceParityStatus(
  pool: AdminQueryClient,
  _actor?: AdminIdentity
): Promise<SourceParityStatus> {
  try {
    const [
      checkedRows,
      tableRows,
      columnRows,
      constraintRows,
      policyRows,
      enumRows,
      indexRows,
      operationRows,
    ] = await Promise.all([
      pool.query<Row>("SELECT now() AS checked_at LIMIT 1"),
      pool.query<Row>(
        `SELECT c.relname AS table_name, c.relrowsecurity AS rls_enabled, c.relforcerowsecurity AS rls_forced
         FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'circles_app' AND c.relkind IN ('r', 'p') ORDER BY c.relname LIMIT 128`
      ),
      pool.query<Row>(
        `SELECT c.relname AS table_name, a.attname AS name,
           CASE WHEN typ.typtype = 'e' THEN 'USER-DEFINED' ELSE format_type(a.atttypid, NULL) END AS type,
           pg_get_expr(ad.adbin, ad.adrelid) AS default,
           CASE a.attidentity WHEN 'a' THEN 'ALWAYS' WHEN 'd' THEN 'BY DEFAULT' ELSE NULL END AS identity,
           CASE WHEN a.attnotnull THEN 'NO' ELSE 'YES' END AS nullable,
           typ.typname AS udt_name, typns.nspname AS udt_schema,
           CASE WHEN typ.typname IN ('varchar', 'bpchar') THEN a.atttypmod - 4 ELSE NULL END AS max_length
         FROM pg_catalog.pg_attribute a
         JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
         JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
         JOIN pg_catalog.pg_type typ ON typ.oid = a.atttypid
         JOIN pg_catalog.pg_namespace typns ON typns.oid = typ.typnamespace
         LEFT JOIN pg_catalog.pg_attrdef ad ON ad.adrelid = a.attrelid AND ad.adnum = a.attnum
         WHERE n.nspname = 'circles_app' AND c.relkind IN ('r', 'p')
           AND a.attnum > 0 AND NOT a.attisdropped
         ORDER BY c.relname, a.attnum LIMIT 1024`
      ),
      pool.query<Row>(
        `SELECT rel.relname AS table_name, con.conname AS constraint_name, con.contype AS constraint_type,
           con.convalidated AS validated, pg_get_constraintdef(con.oid, true) AS definition
         FROM pg_catalog.pg_constraint con
         JOIN pg_catalog.pg_class rel ON rel.oid = con.conrelid
         JOIN pg_catalog.pg_namespace n ON n.oid = rel.relnamespace
         WHERE n.nspname = 'circles_app' ORDER BY rel.relname, con.conname LIMIT 512`
      ),
      pool.query<Row>(
        `SELECT schemaname, tablename, policyname, permissive, roles::text AS roles, cmd,
           qual, with_check
         FROM pg_catalog.pg_policies WHERE schemaname = 'circles_app'
         ORDER BY tablename, policyname LIMIT 512`
      ),
      pool.query<Row>(
        `SELECT ns.nspname AS schema_name, typ.typname AS type_name,
           array_agg(enum.enumlabel ORDER BY enum.enumsortorder) AS values
         FROM pg_catalog.pg_type typ
         JOIN pg_catalog.pg_namespace ns ON ns.oid = typ.typnamespace
         JOIN pg_catalog.pg_enum enum ON enum.enumtypid = typ.oid
         WHERE ns.nspname = 'circles_app'
         GROUP BY ns.nspname, typ.typname ORDER BY typ.typname LIMIT 64`
      ),
      pool.query<Row>(
        `SELECT rel.relname AS table_name, idx.relname AS index_name, ind.indisunique AS is_unique,
           ind.indisvalid AS is_valid, ind.indisready AS is_ready,
           EXISTS (SELECT 1 FROM pg_catalog.pg_constraint con WHERE con.conindid = ind.indexrelid) AS constraint_backed,
           pg_get_indexdef(ind.indexrelid) AS definition
         FROM pg_catalog.pg_index ind
         JOIN pg_catalog.pg_class rel ON rel.oid = ind.indrelid
         JOIN pg_catalog.pg_namespace n ON n.oid = rel.relnamespace
         JOIN pg_catalog.pg_class idx ON idx.oid = ind.indexrelid
         WHERE n.nspname = 'circles_app' ORDER BY rel.relname, idx.relname LIMIT 512`
      ),
      pool.query<Row>(
        `SELECT p.proname, has_function_privilege(current_user, p.oid, 'EXECUTE') AS executable
         FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'circles_admin' AND p.proname = ANY($1::text[])
         ORDER BY p.proname LIMIT 64`,
        [NATIVE_FUNCTIONS]
      ),
    ]);
    const nativeIssues = await nativeCapabilityIssues(pool);
    const readBoundaryIssues = nativeIssues.filter(
      isReadBoundaryCapabilityIssue
    );
    const schemaIssues = [
      ...(tableRows.rows.length >= 128 ||
      columnRows.rows.length >= 1024 ||
      constraintRows.rows.length >= 512 ||
      policyRows.rows.length >= 512 ||
      enumRows.rows.length >= 64 ||
      indexRows.rows.length >= 512
        ? ["Source metadata limit reached"]
        : []),
      ...compareSourceContract({
        tables: tableRows.rows,
        columns: columnRows.rows,
        constraints: constraintRows.rows,
        policies: policyRows.rows,
        enums: enumRows.rows,
        indexes: indexRows.rows,
      }),
      ...(await scopedReadAuthorityIssues(pool)),
      ...readBoundaryIssues,
    ];
    const executable = new Map(
      operationRows.rows.map(row => [
        String(row.proname),
        hasBoolean(row.executable),
      ])
    );
    // Name-only executability also matches the immutable baseline overloads, which the
    // server cannot call. Require the exact app-bound signature as well.
    const signatureNames = Object.keys(NATIVE_ACTION_SIGNATURES);
    const boundRows = await pool.query<Row>(
      `SELECT ${signatureNames
        .map(
          (_name, index) =>
            `pg_catalog.to_regprocedure($${index + 1}::text) AS f${index}`
        )
        .join(", ")} LIMIT 1`,
      signatureNames.map(name =>
        routineIdentity(name, NATIVE_ACTION_SIGNATURES[name]!)
      )
    );
    const missingBinding = signatureNames.filter(
      (_name, index) => boundRows.rows[0]?.[`f${index}`] == null
    );
    const writeIssues = [
      ...NATIVE_FUNCTIONS.flatMap(name =>
        executable.get(name)
          ? []
          : [`${name}: named operation is not executable by the admin runtime`]
      ),
      ...(missingBinding.length === 0
        ? []
        : [
            `native application binding is not applied: ${missingBinding.length} of ` +
              `${signatureNames.length} action routines lack the app-bound signature ` +
              `(${missingBinding.slice(0, 3).join(", ")}${missingBinding.length > 3 ? ", …" : ""}). ` +
              "Apply integration/prepared-security-20261027/004_native_application_binding.sql",
          ]),
      ...nativeIssues.filter(issue => !isReadBoundaryCapabilityIssue(issue)),
    ];
    const selectedSchema = schemaForSourceColumns(
      columnRows.rows,
      enumRows.rows
    );
    const checked = checkedRows.rows[0]?.checked_at;
    const checkedAt =
      checked instanceof Date
        ? checked.toISOString()
        : typeof checked === "string"
          ? checked
          : new Date().toISOString();
    return {
      schema: "circles_app",
      projectRef: MOBILE_SCHEMA.projectRef,
      checkedAt,
      capturedAt: selectedSchema.capturedAt,
      source: "live",
      ready: schemaIssues.length === 0,
      sourceWritesReady: schemaIssues.length === 0 && writeIssues.length === 0,
      issues: [...schemaIssues, ...writeIssues],
      policies:
        selectedSchema.capturedAt === APP_CATALOG_CAPTURED_AT
          ? SOURCE_TABLE_POLICIES
          : TABLE_POLICIES,
      tableCount: selectedSchema.tables.length,
    };
  } catch {
    return {
      schema: "circles_app",
      projectRef: MOBILE_SCHEMA.projectRef,
      checkedAt: null,
      capturedAt: MOBILE_SCHEMA.capturedAt,
      source: "captured",
      ready: false,
      sourceWritesReady: false,
      issues: ["Live source metadata inspection is unavailable"],
      policies: TABLE_POLICIES,
      tableCount: MOBILE_SCHEMA.tables.length,
    };
  }
}

async function requireNativeWriteReadiness(
  client: AdminQueryClient,
  action: ParsedNativeAction
): Promise<void> {
  const unavailable = () =>
    new AdminServiceError(
      503,
      "Native operation is unavailable under the approved capability contract"
    );
  const readiness = await inspectSourceParityStatus(client);
  if (!readiness.ready || !readiness.sourceWritesReady) throw unavailable();
  // Required exact successor bodies/dependencies are freshly checked even on
  // matching receipts. Routine names and draft presence cannot activate writes.
  if ((await nativeActionCapabilityIssues(client, action.type)).length !== 0)
    throw unavailable();

  if (action.type === "stream.removeCohost") {
    try {
      const result = await client.query<Row>(
        `SELECT pg_catalog.to_regprocedure($1::text) IS NOT NULL AS ready`,
        [
          routineIdentity(
            "native_stream_remove_cohost",
            "uuid, text, text, text, uuid, text, text, integer, integer"
          ),
        ]
      );
      if (result.rows[0]?.ready !== true) throw unavailable();
    } catch (error) {
      if (error instanceof AdminServiceError) throw error;
      throw unavailable();
    }
  }
  if (action.type === "post.restore") {
    // Missing optional hold routines are acceptable for the base installation,
    // not for a requested restore. The inspector above validates the owners,
    // paths, ACLs and executor grants if either routine is present.
    try {
      const result = await client.query<Row>(
        `SELECT pg_catalog.to_regprocedure($1::text) AS restore,
                pg_catalog.to_regprocedure($2::text) AS removal_hold`,
        [
          routineIdentity(
            "native_post_restore",
            "uuid, text, text, text, uuid, text, text, integer"
          ),
          routineIdentity("native_post_removal_hold", "integer"),
        ]
      );
      if (
        result.rows[0]?.restore == null ||
        result.rows[0]?.removal_hold == null
      ) {
        throw unavailable();
      }
    } catch {
      throw unavailable();
    }
  }
}

/**
 * Structural source readiness is bounded and single-flight per pool. Actor,
 * session, role, provider, and resource authority remain uncached and are
 * rechecked for every live page by loadDataPage.
 */
export async function sourceParityStatus(
  pool: AdminTransactionalPool,
  _actor: AdminIdentity
): Promise<SourceParityStatus> {
  return cachedSourceReadiness(pool, () => inspectSourceParityStatus(pool));
}
