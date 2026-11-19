import { randomUUID } from "node:crypto";
import { ENV } from "../_core/env";
import { payloadDigest } from "./request-digest";
import {
  isReadBoundaryCapabilityIssue,
  nativeCapabilityIssues,
} from "./parity-capabilities";
import {
  type ScopedReadContext,
  scopedReadAuthorityIssues,
  withScopedReadAuthority,
} from "./scoped-read-authority";
import { cachedSourceReadiness } from "./source-readiness";
import {
  ageSpaceContractIssues,
  assertNativeActionAgeSpace,
  assertReadScopeAgeSpace,
  isAgeSpaceColumn,
  isAgeSpaceConstraint,
} from "./age-space";
import {
  knownSpaceSql,
  postSpaceSql,
  sameSpaceMembershipCountSql,
  sameSpacePostCountSql,
  sameSpaceSql,
  streamSpaceSql,
} from "./age-space-sql";
import {
  MOBILE_SCHEMA,
  type DataPage,
  type MobileTable,
  type NativeAction,
  type NativeResult,
  type SourceParityStatus,
} from "@shared/parity";
import { TABLE_POLICIES } from "@shared/parity-policy";
import { AdminServiceError } from "./service";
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
type ParsedPageQuery = {
  table: MobileTable;
  q: string;
  offset: number;
  limit: number;
  scope: number | null;
};

type ParsedNativeAction = NativeAction & { note: string };

const MAX_OFFSET = 10_000;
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

function codePointLength(value: string): number {
  return Array.from(value).length;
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

function escapeLike(value: string): string {
  return `%${value.replace(/[\\%_]/g, "\\$&")}%`;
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

function nativeError(error: unknown): AdminServiceError {
  if (error instanceof AdminServiceError) return error;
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
     LEFT JOIN circles_app.users source_user ON source_user."openId" = o.open_id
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
  if (!["owner", "admin", "moderator", "analyst"].includes(operatorRole)) {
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

function parsePageQuery(query: Record<string, unknown>): ParsedPageQuery {
  const table = query.table;
  if (
    typeof table !== "string" ||
    !Object.prototype.hasOwnProperty.call(TABLE_POLICIES, table)
  ) {
    throw new AdminServiceError(400, "Unknown mobile source table");
  }
  const q = query.q === undefined ? "" : asString(query.q, "q");
  if (codePointLength(q) > 128)
    throw new AdminServiceError(400, "q must contain at most 128 code points");
  const offset =
    query.offset === undefined
      ? 0
      : decimalQueryInteger(query.offset, "offset", 0, MAX_OFFSET);
  const limit =
    query.limit === undefined
      ? 20
      : decimalQueryInteger(query.limit, "limit", 1, 50);
  return {
    table: table as MobileTable,
    q,
    offset,
    limit,
    scope: optionalScope(query.scope),
  };
}

async function paged(
  client: AdminQueryClient,
  page: ParsedPageQuery,
  rowsSql: string,
  countSql: string,
  values: readonly unknown[]
): Promise<{ rows: Row[]; total: number }> {
  const [rows, countRows] = await Promise.all([
    safeRows(client, rowsSql, [...values, page.limit, page.offset]),
    safeRows(client, countSql, values),
  ]);
  return { rows, total: numeric(countRows[0]?.total) };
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
  const id = randomUUID();
  const note =
    `Scoped source read: ${page.table} for ${context.resource} ${context.resourceId}; ` +
    `offset ${page.offset}, limit ${page.limit}, ${result.rows.length} rows` +
    (page.q ? ", search filter applied" : "");
  await safeRows(
    client,
    `INSERT INTO circles_admin.audit (id, actor_operator_id, actor_name, actor_role, request_id, action, target_kind, target_id, note)
     VALUES ($1::uuid, $2::uuid, $3, $4, $5::uuid, 'source.read', $6, $7, $8)`,
    [
      id,
      actor.operatorId,
      actor.name.slice(0, 120),
      reader.operatorRole,
      id,
      page.table,
      `${context.resource}:${context.resourceId}`,
      note.slice(0, 500),
    ]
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
      const result = await paged(
        client,
        page,
        `SELECT u.id, COALESCE(u.name, '') AS name, u.role::text AS role,
           u."createdAt" AS "createdAt", u."lastSignedIn" AS "lastSignedIn",
           COALESCE(p.name, '') AS "profileName", COALESCE(p.handle, '') AS handle,
           COALESCE(p.avatar, '') AS avatar, p."ageSpace" AS "ageSpace",
           ${sameSpacePostCountSql("u", "p")} AS "postCount",
           ${sameSpaceMembershipCountSql("u", "p")} AS "circleCount"
         FROM circles_app.users u
         LEFT JOIN circles_app.profiles p ON p."userId" = u.id
         WHERE ${knownSpaceSql('p."ageSpace"')}
           AND ($1::text = '' OR COALESCE(p.name, u.name, '') ILIKE $2 ESCAPE '\\' OR COALESCE(p.handle, '') ILIKE $2 ESCAPE '\\')
         ORDER BY u.id ASC LIMIT $3 OFFSET $4`,
        `SELECT count(*)::int AS total
         FROM circles_app.users u LEFT JOIN circles_app.profiles p ON p."userId" = u.id
         WHERE ${knownSpaceSql('p."ageSpace"')}
           AND ($1::text = '' OR COALESCE(p.name, u.name, '') ILIKE $2 ESCAPE '\\' OR COALESCE(p.handle, '') ILIKE $2 ESCAPE '\\')`,
        [page.q, like]
      );
      return pageResult(
        page,
        result.rows,
        result.total,
        "Owner/admin projection; openId and private behavior are omitted."
      );
    }
    case "profiles": {
      const result = await paged(
        client,
        page,
        `SELECT p."userId" AS "userId", p.name, p.handle, p.bio, p.avatar, p.cover,
           p."ageSpace" AS "ageSpace",
           p."createdAt" AS "createdAt", p."updatedAt" AS "updatedAt"
         FROM circles_app.profiles p
         WHERE ${knownSpaceSql('p."ageSpace"')}
           AND ($1::text = '' OR p.name ILIKE $2 ESCAPE '\\' OR p.handle ILIKE $2 ESCAPE '\\')
         ORDER BY p."userId" ASC LIMIT $3 OFFSET $4`,
        `SELECT count(*)::int AS total FROM circles_app.profiles p
         WHERE ${knownSpaceSql('p."ageSpace"')}
           AND ($1::text = '' OR p.name ILIKE $2 ESCAPE '\\' OR p.handle ILIKE $2 ESCAPE '\\')`,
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
      const result = await paged(
        client,
        page,
        `SELECT c.id, c.name, c.description, c.category, c.privacy::text AS privacy, c.image, c.color,
           c."ageSpace" AS "ageSpace",
           c."createdAt" AS "createdAt", c."updatedAt" AS "updatedAt",
           (SELECT count(*)::int FROM circles_app.memberships m
              JOIN circles_app.profiles mp ON mp."userId" = m."userId" AND ${sameSpaceSql('mp."ageSpace"', 'c."ageSpace"')}
            WHERE m."circleId" = c.id AND m.role <> 'pending') AS "memberCount",
           (SELECT count(*)::int FROM circles_app.posts p
              JOIN circles_app.profiles pp ON pp."userId" = p."authorId" AND ${sameSpaceSql('pp."ageSpace"', 'c."ageSpace"')}
            WHERE p."circleId" = c.id) AS "postCount"
         FROM circles_app.circles c
         WHERE ${knownSpaceSql('c."ageSpace"')}
           AND ($1::int IS NULL OR c.id = $1)
           AND ($2::boolean OR c.privacy = 'public')
           AND ($3::text = '' OR c.name ILIKE $4 ESCAPE '\\' OR c.description ILIKE $4 ESCAPE '\\')
         ORDER BY c."createdAt" DESC, c.id DESC LIMIT $5 OFFSET $6`,
        `SELECT count(*)::int AS total FROM circles_app.circles c
         WHERE ${knownSpaceSql('c."ageSpace"')}
           AND ($1::int IS NULL OR c.id = $1)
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
        const home = await safeRows(
          client,
          `SELECT circles_admin.native_circle_home_read($1::uuid,$2::text,$3::text,$4::text,$5::int) AS home`,
          [
            actor.operatorId,
            actor.openId,
            actor.sessionFingerprint,
            appId,
            page.scope,
          ]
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
      const result = await paged(
        client,
        page,
        `SELECT p.id, p."authorId" AS "authorId", p."circleId" AS "circleId", p.text,
           p."mediaType"::text AS "mediaType", p."createdAt" AS "createdAt", p."updatedAt" AS "updatedAt",
           (SELECT count(*)::int FROM circles_app.reactions r WHERE r."postId" = p.id) AS "reactionCount",
           (SELECT count(*)::int FROM circles_app.comments cm WHERE cm."postId" = p.id) AS "commentCount"
         FROM circles_app.posts p
         LEFT JOIN circles_app.circles c ON c.id = p."circleId"
         LEFT JOIN circles_app.profiles ap ON ap."userId" = p."authorId"
         WHERE ${knownSpaceSql(postSpaceSql("p", "c", "ap"))}
           AND ($1::int IS NULL OR p."circleId" = $1)
           AND (p."circleId" IS NULL OR c.privacy = 'public' OR $2::boolean)
           AND ($3::text = '' OR p.text ILIKE $4 ESCAPE '\\')
         ORDER BY p."createdAt" DESC, p.id DESC LIMIT $5 OFFSET $6`,
        `SELECT count(*)::int AS total FROM circles_app.posts p
         LEFT JOIN circles_app.circles c ON c.id = p."circleId"
         LEFT JOIN circles_app.profiles ap ON ap."userId" = p."authorId"
         WHERE ${knownSpaceSql(postSpaceSql("p", "c", "ap"))}
           AND ($1::int IS NULL OR p."circleId" = $1)
           AND (p."circleId" IS NULL OR c.privacy = 'public' OR $2::boolean)
           AND ($3::text = '' OR p.text ILIKE $4 ESCAPE '\\')`,
        [page.scope, allowPrivatePosts, page.q, like]
      );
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
      const result = await paged(
        client,
        page,
        `SELECT s.id, s.title, s."circleId" AS "circleId", s.thumbnail, s.status::text AS status,
           s."createdAt" AS "createdAt", s."endedAt" AS "endedAt",
           (SELECT count(*)::int FROM circles_app."liveViewers" lv
            WHERE lv."streamId" = s.id AND lv."leftAt" IS NULL
              AND lv."lastSeenAt" > now() - interval '30 seconds') AS "activeViewerCount"
         FROM circles_app.streams s
         LEFT JOIN circles_app.circles c ON c.id = s."circleId"
         LEFT JOIN circles_app.profiles hp ON hp."userId" = s."hostId"
         WHERE ${knownSpaceSql(streamSpaceSql("s", "c", "hp"))}
           AND ($1::int IS NULL OR s.id = $1)
           AND (s."circleId" IS NULL OR c.privacy = 'public' OR $2::boolean)
           AND ($3::text = '' OR s.title ILIKE $4 ESCAPE '\\')
         ORDER BY s."createdAt" DESC, s.id DESC LIMIT $5 OFFSET $6`,
        `SELECT count(*)::int AS total FROM circles_app.streams s
         LEFT JOIN circles_app.circles c ON c.id = s."circleId"
         LEFT JOIN circles_app.profiles hp ON hp."userId" = s."hostId"
         WHERE ${knownSpaceSql(streamSpaceSql("s", "c", "hp"))}
           AND ($1::int IS NULL OR s.id = $1)
           AND (s."circleId" IS NULL OR c.privacy = 'public' OR $2::boolean)
           AND ($3::text = '' OR s.title ILIKE $4 ESCAPE '\\')`,
        [page.scope, allowPrivateStreams, page.q, like]
      );
      return pageResult(
        page,
        result.rows,
        result.total,
        `Viewer totals use the native ${VIEWER_LEASE_SECONDS}-second freshness lease.`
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
         JOIN circles_app.circles mc ON mc.id = m."circleId"
         LEFT JOIN circles_app.profiles p ON p."userId" = m."userId"
         WHERE m."circleId" = $1::int
           AND ${sameSpaceSql('p."ageSpace"', 'mc."ageSpace"')}
           AND ($2::text = '' OR COALESCE(p.name, '') ILIKE $3 ESCAPE '\\' OR COALESCE(p.handle, '') ILIKE $3 ESCAPE '\\')
         ORDER BY m."createdAt" ASC, m.id ASC LIMIT $4 OFFSET $5`,
        `SELECT count(*)::int AS total FROM circles_app.memberships m
         JOIN circles_app.circles mc ON mc.id = m."circleId"
         LEFT JOIN circles_app.profiles p ON p."userId" = m."userId"
         WHERE m."circleId" = $1::int
           AND ${sameSpaceSql('p."ageSpace"', 'mc."ageSpace"')}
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
         JOIN circles_app.posts po ON po.id = c."postId"
         LEFT JOIN circles_app.circles pc ON pc.id = po."circleId"
         LEFT JOIN circles_app.profiles pa ON pa."userId" = po."authorId"
         WHERE c."postId" = $1::int
           AND ${knownSpaceSql(postSpaceSql("po", "pc", "pa"))}
           AND ($2::text = '' OR c.text ILIKE $3 ESCAPE '\\')
         ORDER BY c."createdAt" ASC, c.id ASC LIMIT $4 OFFSET $5`,
        `SELECT count(*)::int AS total FROM circles_app.comments c
         JOIN circles_app.posts po ON po.id = c."postId"
         LEFT JOIN circles_app.circles pc ON pc.id = po."circleId"
         LEFT JOIN circles_app.profiles pa ON pa."userId" = po."authorId"
         WHERE c."postId" = $1::int
           AND ${knownSpaceSql(postSpaceSql("po", "pc", "pa"))}
           AND ($2::text = '' OR c.text ILIKE $3 ESCAPE '\\')`,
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
      const result = await paged(
        client,
        page,
        `SELECT r.id, r."postId" AS "postId", r.reason, r."createdAt" AS "createdAt", r."updatedAt" AS "updatedAt"
         FROM circles_app.reports r
         JOIN circles_app.posts po ON po.id = r."postId"
         LEFT JOIN circles_app.circles pc ON pc.id = po."circleId"
         LEFT JOIN circles_app.profiles pa ON pa."userId" = po."authorId"
         WHERE r."postId" = $1::int
           AND ${knownSpaceSql(postSpaceSql("po", "pc", "pa"))}
           AND ($2::text = '' OR r.reason ILIKE $3 ESCAPE '\\')
         ORDER BY r."createdAt" DESC, r.id DESC LIMIT $4 OFFSET $5`,
        `SELECT count(*)::int AS total FROM circles_app.reports r
         JOIN circles_app.posts po ON po.id = r."postId"
         LEFT JOIN circles_app.circles pc ON pc.id = po."circleId"
         LEFT JOIN circles_app.profiles pa ON pa."userId" = po."authorId"
         WHERE r."postId" = $1::int
           AND ${knownSpaceSql(postSpaceSql("po", "pc", "pa"))}
           AND ($2::text = '' OR r.reason ILIKE $3 ESCAPE '\\')`,
        [postId, page.q, like]
      );
      return pageResult(
        page,
        result.rows,
        result.total,
        "Reporter identity is never selected."
      );
    }
    case "moderationCases": {
      const circleId = requireScope(page, "moderationCases");
      const result = await paged(
        client,
        page,
        `SELECT id, "circleId" AS "circleId", "postId" AS "postId", "sourcePostId" AS "sourcePostId",
           status, "reportCount" AS "reportCount", reasons, "createdAt" AS "createdAt",
           "lastReportedAt" AS "lastReportedAt", "resolvedAt" AS "resolvedAt"
         FROM circles_app."moderationCases" mc
         WHERE "circleId" = $1::int
           AND ($2::text = '' OR status ILIKE $3 ESCAPE '\\')
         ORDER BY id DESC LIMIT $4 OFFSET $5`,
        `SELECT count(*)::int AS total FROM circles_app."moderationCases" mc
         WHERE "circleId" = $1::int
           AND ($2::text = '' OR status ILIKE $3 ESCAPE '\\')`,
        [circleId, page.q, like]
      );
      return pageResult(
        page,
        result.rows,
        result.total,
        "Case scope is authorized against the current source-circle membership."
      );
    }
    case "moderationActions": {
      const caseId = requireScope(page, "moderationActions");
      const result = await paged(
        client,
        page,
        `SELECT a.id, a."caseId" AS "caseId", a.decision, a.note, a."createdAt" AS "createdAt",
           COALESCE(CASE WHEN ${sameSpaceSql('p."ageSpace"', 'cc."ageSpace"')} THEN p.name END, '') AS "reviewerName"
         FROM circles_app."moderationActions" a
         JOIN circles_app."moderationCases" mc ON mc.id = a."caseId"
         JOIN circles_app.circles cc ON cc.id = mc."circleId"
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
        `SELECT lc.id, lc."streamId" AS "streamId", lc."userName" AS "userName", lc.avatar, lc.text, lc."createdAt" AS "createdAt"
         FROM circles_app."liveChat" lc
         JOIN circles_app.streams s ON s.id = lc."streamId"
         LEFT JOIN circles_app.circles c ON c.id = s."circleId"
         LEFT JOIN circles_app.profiles hp ON hp."userId" = s."hostId"
         WHERE lc."streamId" = $1::int
           AND ${knownSpaceSql(streamSpaceSql("s", "c", "hp"))}
           AND ($2::text = '' OR lc.text ILIKE $3 ESCAPE '\\')
         ORDER BY lc."createdAt" DESC, lc.id DESC LIMIT $4 OFFSET $5`,
        `SELECT count(*)::int AS total FROM circles_app."liveChat" lc
         JOIN circles_app.streams s ON s.id = lc."streamId"
         LEFT JOIN circles_app.circles c ON c.id = s."circleId"
         LEFT JOIN circles_app.profiles hp ON hp."userId" = s."hostId"
         WHERE lc."streamId" = $1::int
           AND ${knownSpaceSql(streamSpaceSql("s", "c", "hp"))}
           AND ($2::text = '' OR lc.text ILIKE $3 ESCAPE '\\')`,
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
         FROM circles_app.bookmarks b
         JOIN circles_app.posts po ON po.id = b."postId"
         LEFT JOIN circles_app.circles pc ON pc.id = po."circleId"
         LEFT JOIN circles_app.profiles pa ON pa."userId" = po."authorId"
         WHERE b."postId" = $1::int
           AND ${knownSpaceSql(postSpaceSql("po", "pc", "pa"))}`,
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
         FROM circles_app."liveViewers" lv
         JOIN circles_app.streams s ON s.id = lv."streamId"
         LEFT JOIN circles_app.circles c ON c.id = s."circleId"
         LEFT JOIN circles_app.profiles hp ON hp."userId" = s."hostId"
         WHERE lv."streamId" = $1::int AND lv."leftAt" IS NULL
           AND lv."lastSeenAt" > now() - interval '${VIEWER_LEASE_SECONDS} seconds'
           AND ${knownSpaceSql(streamSpaceSql("s", "c", "hp"))}`,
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
        `SELECT $1::int AS "postId", r.type::text AS type, count(*)::int AS total
         FROM circles_app.reactions r
         JOIN circles_app.posts po ON po.id = r."postId"
         LEFT JOIN circles_app.circles pc ON pc.id = po."circleId"
         LEFT JOIN circles_app.profiles pa ON pa."userId" = po."authorId"
         WHERE r."postId" = $1::int
           AND ${knownSpaceSql(postSpaceSql("po", "pc", "pa"))}
         GROUP BY r.type ORDER BY r.type ASC`,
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
      throw new AdminServiceError(
        403,
        "This source relation is protected metadata only"
      );
  }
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
      // Removal permanently deletes the post (and its comments/reactions), so
      // it needs a real written reason; "keep" may stay blank as in the source.
      if (body.value === "remove" && codePointLength(note) < 10)
        throw new AdminServiceError(
          400,
          "removing content needs a written reason of at least 10 characters"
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
    default:
      throw new AdminServiceError(400, "Unsupported native action");
  }
}

function requestDigest(action: ParsedNativeAction): string {
  return payloadDigest(action);
}

function targetId(action: ParsedNativeAction): string {
  switch (action.type) {
    case "circle.home":
    case "circle.pin":
      return action.circleId;
    case "membership.approve":
    case "membership.role":
    case "membership.remove":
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
  const found = await safeRows(
    client,
    `SELECT c.id, c."circleId", c."postId", c.status::text AS status,
            c."reportCount", c.reasons,
            p.id AS "snapshotPostId", p."authorId" AS "postAuthorId", p."circleId" AS "postCircleId",
            p.text AS "postText", p."mediaType"::text AS "postMediaType",
            p."createdAt" AS "postCreatedAt", p."updatedAt" AS "postUpdatedAt"
       FROM circles_app."moderationCases" c
       LEFT JOIN circles_app.posts p ON p.id = c."postId" AND p."circleId" = c."circleId"
      WHERE c.id = $1::int AND c."circleId" = $2::int`,
    [caseId, circleId]
  );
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
  await safeRows(
    client,
    `INSERT INTO circles_admin.moderation_evidence_archive
       (id, request_id, actor_operator_id, case_id, circle_id, post_id, post_author_id,
        post_text, post_media_type, post_created_at, post_updated_at,
        case_report_count, case_reasons, decision_note, snapshot_digest)
     VALUES ($1::uuid, $2::uuid, $3::uuid, $4::int, $5::int, $6::int, $7::int,
             $8::text, $9::text, $10::timestamptz, $11::timestamptz,
             $12::int, $13::jsonb, $14::text, $15::text)`,
    [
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
    ]
  );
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
      return;
  }
}

async function guardNativeActionAgeSpace(
  client: AdminQueryClient,
  action: ParsedNativeAction
): Promise<void> {
  const run = (sql: string, values: readonly unknown[]) =>
    safeRows(client, sql, values);
  switch (action.type) {
    case "profile.correct":
      return assertNativeActionAgeSpace(
        { type: "profile.correct", userId: positiveId(action.id, "user") },
        run
      );
    case "circle.home":
      return assertNativeActionAgeSpace(
        { type: "circle", circleId: positiveId(action.circleId, "circle") },
        run
      );
    case "circle.pin":
      return assertNativeActionAgeSpace(
        {
          type: "circle",
          circleId: positiveId(action.circleId, "circle"),
          pinnedPostId:
            action.value === null ? null : positiveId(action.value, "post"),
        },
        run
      );
    case "membership.approve":
    case "membership.role":
    case "membership.remove":
      return assertNativeActionAgeSpace(
        {
          type: "membership",
          circleId: positiveId(action.circleId, "circle"),
          userId: positiveId(action.userId, "user"),
        },
        run
      );
    case "moderation.resolve":
      return assertNativeActionAgeSpace(
        {
          type: "moderation",
          circleId: positiveId(action.circleId, "circle"),
          caseId: positiveId(action.id, "case"),
        },
        run
      );
    case "stream.forceEnd":
      return assertNativeActionAgeSpace(
        { type: "stream", streamId: positiveId(action.id, "stream") },
        run
      );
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
    // Durable session and active operator are locked before replay lookup and
    // source mutation. The SECURITY DEFINER operation independently rechecks
    // the same facts and derives its source actor from this openId.
    const active = await safeRows(
      client,
      `SELECT o.id::text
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
    const prior = await safeRows(
      client,
      `SELECT action, target_id, request_digest
       FROM circles_admin.audit
       WHERE actor_operator_id = $1::uuid AND request_id = $2::uuid
       LIMIT 1`,
      [actor.operatorId, normalizedRequestId]
    );
    if (prior[0]) {
      if (
        prior[0].action !== action.type ||
        prior[0].request_digest !== digest
      ) {
        throw new AdminServiceError(
          409,
          "request ID was already used for a different operation or payload"
        );
      }
      await nativeRows(
        client,
        `SELECT circles_admin.native_assert_replay($1::uuid,$2::text,$3::text,$4::text,$5::text,$6::int,$7::int)`,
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
      return {
        action: action.type,
        targetId: String(prior[0].target_id),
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
    await client.query("COMMIT");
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

function expectedTableMap() {
  return new Map(MOBILE_SCHEMA.tables.map(table => [table.table_name, table]));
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

function compareSourceContract(rows: {
  tables: Row[];
  columns: Row[];
  constraints: Row[];
  policies: Row[];
  enums: Row[];
  indexes: Row[];
}): string[] {
  const issues: string[] = [];
  const expectedTables = expectedTableMap();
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
    if (!expectedTables.has(name as MobileTable))
      issues.push(`${name}: unexpected relation`);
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
      if (
        !expectedColumns.has(columnName as never) &&
        !isAgeSpaceColumn(name, columnName)
      )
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
      if (
        !expectedConstraints.has(constraintName as never) &&
        !isAgeSpaceConstraint(name, constraintName)
      )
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
    }
    for (const indexName of actualIndexes.keys()) {
      if (!expectedIndexes.has(indexName))
        issues.push(`${name}.${indexName}: unexpected index`);
    }

    // Additive admin policies are expected. Preserve and compare each captured
    // mobile policy, but do not label an extra dedicated admin policy as drift.
    const expectedPolicies = new Map(
      expected.policies.map(policy => [policy.policyname, policy])
    );
    const actualPolicies = new Map(
      rows.policies
        .filter(row => row.tablename === name)
        .map(row => [String(row.policyname), row])
    );
    for (const [policyName, expectedPolicy] of expectedPolicies) {
      const actual = actualPolicies.get(policyName);
      if (!actual) {
        issues.push(`${name}.${policyName}: missing mobile RLS policy`);
        continue;
      }
      if (
        String(actual.cmd) !== expectedPolicy.cmd ||
        String(actual.roles) !== expectedPolicy.roles
      )
        issues.push(
          `${name}.${policyName}: RLS policy command or role differs`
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
    MOBILE_SCHEMA.enums.map(item => [
      `${item.schema_name}.${item.type_name}`,
      item,
    ])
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
  // Teen/Adult separation needs the assumed ageSpace columns (shared/age-space.ts).
  issues.push(...ageSpaceContractIssues(rows.columns));
  return issues;
}

/**
 * Inspects pg_catalog instead of information_schema so the status remains
 * useful without granting raw SELECT on protected relations. No database error
 * is returned to callers; a failed inspection reports an unavailable source.
 */
async function inspectSourceParityStatus(
  pool: AdminTransactionalPool,
  _actor: AdminIdentity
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
      pool.query<Row>("SELECT now() AS checked_at"),
      pool.query<Row>(
        `SELECT c.relname AS table_name, c.relrowsecurity AS rls_enabled, c.relforcerowsecurity AS rls_forced
         FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'circles_app' AND c.relkind IN ('r', 'p') ORDER BY c.relname`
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
         ORDER BY c.relname, a.attnum`
      ),
      pool.query<Row>(
        `SELECT rel.relname AS table_name, con.conname AS constraint_name, con.contype AS constraint_type,
           con.convalidated AS validated, pg_get_constraintdef(con.oid, true) AS definition
         FROM pg_catalog.pg_constraint con
         JOIN pg_catalog.pg_class rel ON rel.oid = con.conrelid
         JOIN pg_catalog.pg_namespace n ON n.oid = rel.relnamespace
         WHERE n.nspname = 'circles_app' ORDER BY rel.relname, con.conname`
      ),
      pool.query<Row>(
        `SELECT schemaname, tablename, policyname, permissive, roles::text AS roles, cmd,
           qual, with_check
         FROM pg_catalog.pg_policies WHERE schemaname = 'circles_app'
         ORDER BY tablename, policyname`
      ),
      pool.query<Row>(
        `SELECT ns.nspname AS schema_name, typ.typname AS type_name,
           array_agg(enum.enumlabel ORDER BY enum.enumsortorder) AS values
         FROM pg_catalog.pg_type typ
         JOIN pg_catalog.pg_namespace ns ON ns.oid = typ.typnamespace
         JOIN pg_catalog.pg_enum enum ON enum.enumtypid = typ.oid
         WHERE ns.nspname = 'circles_app'
         GROUP BY ns.nspname, typ.typname ORDER BY typ.typname`
      ),
      pool.query<Row>(
        `SELECT rel.relname AS table_name, idx.relname AS index_name, ind.indisunique AS is_unique,
           EXISTS (SELECT 1 FROM pg_catalog.pg_constraint con WHERE con.conindid = ind.indexrelid) AS constraint_backed,
           pg_get_indexdef(ind.indexrelid) AS definition
         FROM pg_catalog.pg_index ind
         JOIN pg_catalog.pg_class rel ON rel.oid = ind.indrelid
         JOIN pg_catalog.pg_namespace n ON n.oid = rel.relnamespace
         JOIN pg_catalog.pg_class idx ON idx.oid = ind.indexrelid
         WHERE n.nspname = 'circles_app' ORDER BY rel.relname, idx.relname`
      ),
      pool.query<Row>(
        `SELECT p.proname, has_function_privilege(current_user, p.oid, 'EXECUTE') AS executable
         FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'circles_admin' AND p.proname = ANY($1::text[])
         ORDER BY p.proname`,
        [NATIVE_FUNCTIONS]
      ),
    ]);
    const nativeIssues = await nativeCapabilityIssues(pool);
    const readBoundaryIssues = nativeIssues.filter(
      isReadBoundaryCapabilityIssue
    );
    const schemaIssues = [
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
    const writeIssues = [
      ...NATIVE_FUNCTIONS.flatMap(name =>
        executable.get(name)
          ? []
          : [`${name}: named operation is not executable by the admin runtime`]
      ),
      ...nativeIssues.filter(issue => !isReadBoundaryCapabilityIssue(issue)),
    ];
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
      capturedAt: MOBILE_SCHEMA.capturedAt,
      source: "live",
      ready: schemaIssues.length === 0,
      sourceWritesReady: schemaIssues.length === 0 && writeIssues.length === 0,
      issues: [...schemaIssues, ...writeIssues],
      policies: TABLE_POLICIES,
      tableCount: MOBILE_SCHEMA.tables.length,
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

/**
 * Structural source readiness is bounded and single-flight per pool. Actor,
 * session, role, provider, and resource authority remain uncached and are
 * rechecked for every live page by loadDataPage.
 */
export async function sourceParityStatus(
  pool: AdminTransactionalPool,
  actor: AdminIdentity
): Promise<SourceParityStatus> {
  return cachedSourceReadiness(pool, () =>
    inspectSourceParityStatus(pool, actor)
  );
}
