import {
  DISPLAY_NAME_MAX_LENGTH,
  NOTE_MAX_LENGTH,
  NOTE_MIN_LENGTH,
  SEARCH_MAX_LENGTH,
} from "@shared/limits";
import { TABLE_POLICIES } from "@shared/parity-policy";
import type { MobileTable, NativeAction } from "@shared/parity";
import { payloadDigest } from "./request-digest";
import { isRecord } from "./row-values";
import { AdminServiceError } from "./service";

/**
 * Request parsing and normalisation for the live source reader and the native
 * executor. Pure functions: no database access, no environment. Everything
 * rejects with a 400 AdminServiceError and never echoes caller input.
 */

export type ParsedPageQuery = {
  table: MobileTable;
  q: string;
  offset: number;
  limit: number;
  scope: number | null;
};

export type ParsedNativeAction = NativeAction & { note: string };

const MAX_OFFSET = 10_000;

const MAX_INT_ID = 2_147_483_647;

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const POSITIVE_ID = /^[1-9][0-9]{0,9}$/;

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

export function positiveId(value: unknown, field: string): number {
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

export function assertUuid(value: string | undefined): string {
  if (!value || !UUID.test(value))
    throw new AdminServiceError(400, "A UUID request ID is required");
  return value.toLowerCase();
}

export function numeric(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function parsePageQuery(
  query: Record<string, unknown>
): ParsedPageQuery {
  const table = query.table;
  if (
    typeof table !== "string" ||
    !Object.prototype.hasOwnProperty.call(TABLE_POLICIES, table)
  ) {
    throw new AdminServiceError(400, "Unknown mobile source table");
  }
  const q = query.q === undefined ? "" : asString(query.q, "q");
  if (codePointLength(q) > SEARCH_MAX_LENGTH)
    throw new AdminServiceError(
      400,
      `q must contain at most ${SEARCH_MAX_LENGTH} code points`
    );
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

function normalizedNote(value: unknown): string {
  const note = asString(value, "note").trim();
  const length = codePointLength(note);
  if (length < NOTE_MIN_LENGTH || length > NOTE_MAX_LENGTH) {
    throw new AdminServiceError(
      400,
      `note must contain ${NOTE_MIN_LENGTH} to ${NOTE_MAX_LENGTH} code points`
    );
  }
  return note;
}

/** Source moderation permits a deliberately blank, trimmed decision note. */
function normalizedModerationNote(value: unknown): string {
  const note = asString(value, "note").trim();
  if (codePointLength(note) > NOTE_MAX_LENGTH) {
    throw new AdminServiceError(
      400,
      `moderation note must contain at most ${NOTE_MAX_LENGTH} code points`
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
  if (!name || name.length > DISPLAY_NAME_MAX_LENGTH)
    throw new AdminServiceError(
      400,
      `name must contain 1 to ${DISPLAY_NAME_MAX_LENGTH} characters`
    );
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

export function parseNativeAction(body: unknown): ParsedNativeAction {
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

export function requestDigest(action: ParsedNativeAction): string {
  return payloadDigest(action);
}

export function targetId(action: ParsedNativeAction): string {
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
