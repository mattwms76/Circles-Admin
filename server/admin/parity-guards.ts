import { ENV } from "../_core/env";
import { isAdminRole } from "@shared/admin";
import { assertNativeActionAgeSpace } from "./age-space";
import {
  positiveId,
  type ParsedNativeAction,
  type ParsedPageQuery,
} from "./parity-input";
import { CIRCLE_MEMBERSHIP_ROLE_SQL, LIVE_READER_SQL } from "./parity-sql";
import type { ScopedReadContext } from "./scoped-read-authority";
import { AdminServiceError } from "./service";
import type { AdminIdentity, AdminQueryClient } from "./types";

/**
 * Guards for the live source reader and the native executor: error
 * translation, the fresh durable reader/role check, scope requirements and the
 * Teen/Adult guard dispatch. Authority is never cached here.
 */

export type Row = Record<string, unknown>;
export type SourceRole = "user" | "admin" | null;
export type LiveReader = {
  operatorRole: AdminIdentity["role"];
  sourceUserId: number | null;
  sourceUserRole: SourceRole;
};

export function nativeError(error: unknown): AdminServiceError {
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

export function readerError(error: unknown): AdminServiceError {
  if (error instanceof AdminServiceError) return error;
  return new AdminServiceError(
    503,
    "Administrative service is temporarily unavailable"
  );
}

export async function queryRows(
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

export async function safeRows(
  client: AdminQueryClient,
  sql: string,
  values: readonly unknown[] = []
): Promise<Row[]> {
  return queryRows(client, sql, values, readerError);
}

export async function nativeRows(
  client: AdminQueryClient,
  sql: string,
  values: readonly unknown[] = []
): Promise<Row[]> {
  return queryRows(client, sql, values, nativeError);
}

export async function requireLiveReader(
  client: AdminQueryClient,
  actor: AdminIdentity,
  appId: string
): Promise<LiveReader> {
  const rows = await safeRows(client, LIVE_READER_SQL, [
    actor.operatorId,
    actor.openId,
    actor.sessionFingerprint,
    appId,
  ]);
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
    operatorRole,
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

export function canReadPrivateBroadly(reader: LiveReader): boolean {
  return (
    (reader.operatorRole === "owner" || reader.operatorRole === "admin") &&
    reader.sourceUserRole === "admin"
  );
}

export async function circleMembershipRole(
  client: AdminQueryClient,
  reader: LiveReader,
  circleId: number
): Promise<string | null> {
  if (!reader.sourceUserId) return null;
  const rows = await safeRows(client, CIRCLE_MEMBERSHIP_ROLE_SQL, [
    circleId,
    reader.sourceUserId,
  ]);
  return typeof rows[0]?.role === "string" ? rows[0].role : null;
}

export function requireScope(page: ParsedPageQuery, label: string): number {
  if (page.scope === null)
    throw new AdminServiceError(400, `${label} requires a selected scope`);
  return page.scope;
}

export function requireNoAggregateSearch(page: ParsedPageQuery): void {
  if (page.q)
    throw new AdminServiceError(400, "This aggregate does not support q");
}

export function scopedPageContext(
  page: ParsedPageQuery
): ScopedReadContext | null {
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

export function currentAppId(): string {
  const appId = ENV.appId;
  if (!appId) {
    throw new AdminServiceError(503, "Live source data is unavailable");
  }
  return appId;
}

export async function guardNativeActionAgeSpace(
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
