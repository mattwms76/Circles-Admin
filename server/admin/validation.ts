import type { AdminAction, AdminRole, PlatformSettings } from "@shared/admin";
import { SETTINGS_FIELDS } from "@shared/settings-concurrency";
import type { ParsedActionRequest } from "./types";

export class AdminValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AdminValidationError";
  }
}

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ENTITY_ID = /^[1-9][0-9]{0,9}$/;
const ROLES: readonly AdminRole[] = ["owner", "admin", "moderator", "analyst"];

function record(
  value: unknown,
  message = "Request body must be a JSON object"
): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new AdminValidationError(message);
  return value as Record<string, unknown>;
}

function string(value: unknown, field: string, max: number, min = 0): string {
  if (typeof value !== "string")
    throw new AdminValidationError(`Invalid ${field}`);
  const normalized = value.trim();
  if (normalized.length < min || normalized.length > max)
    throw new AdminValidationError(`Invalid ${field}`);
  return normalized;
}

function snapshotString(
  value: unknown,
  field: string,
  max: number,
  min = 0
): string {
  // A precondition is an opaque snapshot, not a new desired value. Preserve
  // legacy whitespace/casing so validation cannot turn a stale baseline fresh.
  if (typeof value !== "string" || value.length < min || value.length > max)
    throw new AdminValidationError(`Invalid ${field}`);
  return value;
}

function entityId(value: unknown): string {
  const id = string(value, "target identifier", 10, 1);
  if (!ENTITY_ID.test(id))
    throw new AdminValidationError("Invalid target identifier");
  return id;
}

function uuid(value: unknown, field: string): string {
  const id = string(value, field, 36, 36);
  if (!UUID.test(id)) throw new AdminValidationError(`Invalid ${field}`);
  return id.toLowerCase();
}

function note(value: unknown): string {
  // Every state-changing request has a bounded reason. This is stricter than the
  // UI and prevents an untraceable privileged mutation if another caller is added.
  return string(value, "administrative reason", 500, 1);
}

function boolean(value: unknown, field: string): boolean {
  if (typeof value !== "boolean")
    throw new AdminValidationError(`Invalid ${field}`);
  return value;
}

function enumValue<T extends string>(
  value: unknown,
  field: string,
  values: readonly T[]
): T {
  if (typeof value !== "string" || !values.includes(value as T)) {
    throw new AdminValidationError(`Invalid ${field}`);
  }
  return value as T;
}

function platformSettings(value: unknown, snapshot = false): PlatformSettings {
  const input = record(value, "Invalid settings");
  const keys: readonly string[] = SETTINGS_FIELDS;
  if (
    Object.keys(input).some(key => !keys.includes(key)) ||
    Object.keys(input).length !== keys.length
  ) {
    throw new AdminValidationError("Invalid settings");
  }
  const supportEmail = snapshot
    ? snapshotString(input.supportEmail, "support email snapshot", 320)
    : string(input.supportEmail, "support email", 320, 3).toLowerCase();
  if (!snapshot && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(supportEmail))
    throw new AdminValidationError("Invalid support email");
  const maxUploadMb = input.maxUploadMb;
  const reportThreshold = input.reportThreshold;
  if (
    typeof maxUploadMb !== "number" ||
    !Number.isInteger(maxUploadMb) ||
    maxUploadMb < 1 ||
    maxUploadMb > 20
  ) {
    throw new AdminValidationError("Invalid maximum upload size");
  }
  if (
    typeof reportThreshold !== "number" ||
    !Number.isInteger(reportThreshold) ||
    reportThreshold < 1 ||
    reportThreshold > 100
  ) {
    throw new AdminValidationError("Invalid report threshold");
  }
  const settingsString = snapshot ? snapshotString : string;
  return {
    appName: settingsString(input.appName, "application name", 160, 1),
    supportEmail,
    description: settingsString(input.description, "description", 10_000),
    registrationsOpen: boolean(
      input.registrationsOpen,
      "registrations setting"
    ),
    circleCreationEnabled: boolean(
      input.circleCreationEnabled,
      "circle setting"
    ),
    liveStreamingEnabled: boolean(input.liveStreamingEnabled, "live setting"),
    maintenanceMode: boolean(input.maintenanceMode, "maintenance setting"),
    maxUploadMb,
    reportThreshold,
  };
}

function operatorValue(value: unknown): {
  name: string;
  email: string;
  openId: string;
  role: AdminRole;
} {
  const input = record(value, "Invalid operator");
  if (
    Object.keys(input).some(
      key => !["name", "email", "openId", "role"].includes(key)
    )
  ) {
    throw new AdminValidationError("Invalid operator");
  }
  const email = string(input.email, "operator email", 320, 3).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    throw new AdminValidationError("Invalid operator email");
  const openId = string(input.openId, "operator identity", 64, 1);
  if (!/^[A-Za-z0-9._:@/-]+$/.test(openId))
    throw new AdminValidationError("Invalid operator identity");
  return {
    name: string(input.name, "operator name", 120, 1),
    email,
    openId,
    role: enumValue(input.role, "operator role", ROLES),
  };
}

export function parseAdminAction(value: unknown): AdminAction {
  const input = record(value, "Invalid administrative action");
  const type = enumValue(input.type, "action type", [
    "user.status",
    "user.verify",
    "circle.status",
    "post.status",
    "report.resolve",
    "stream.end",
    "settings.update",
    "operator.save",
    "operator.revoke",
  ] as const);
  const actionNote = note(input.note);
  switch (type) {
    case "user.status":
      return {
        type,
        id: entityId(input.id),
        value: enumValue(input.value, "user status", [
          "active",
          "suspended",
        ] as const),
        note: actionNote,
      };
    case "user.verify":
      return {
        type,
        id: entityId(input.id),
        value: boolean(input.value, "verification state"),
        note: actionNote,
      };
    case "circle.status":
      return {
        type,
        id: entityId(input.id),
        value: enumValue(input.value, "circle status", [
          "active",
          "paused",
        ] as const),
        note: actionNote,
      };
    case "post.status":
      return {
        type,
        id: entityId(input.id),
        value: enumValue(input.value, "post status", [
          "published",
          "removed",
        ] as const),
        note: actionNote,
      };
    case "report.resolve":
      return {
        type,
        id: entityId(input.id),
        value: enumValue(input.value, "report status", [
          "reviewing",
          "resolved",
          "dismissed",
        ] as const),
        note: actionNote,
      };
    case "stream.end":
      // Preserve the shared legacy action type for existing demo UI data, but
      // never admit it to the live REST/control-plane path. Source stream
      // termination is available only through the sealed native action.
      throw new AdminValidationError(
        "Legacy stream ending is unavailable; use the native stream force-end operation"
      );
    case "settings.update":
      if (input.expectedSettings === undefined) {
        throw new AdminValidationError(
          "An expected settings snapshot is required; refresh settings and review your changes"
        );
      }
      return {
        type,
        value: platformSettings(input.value),
        expectedSettings: platformSettings(input.expectedSettings, true),
        note: actionNote,
      };
    case "operator.save": {
      const id =
        input.id === undefined
          ? undefined
          : uuid(input.id, "operator identifier");
      return {
        type,
        ...(id ? { id } : {}),
        value: operatorValue(input.value),
        note: actionNote,
      };
    }
    case "operator.revoke":
      return {
        type,
        id: uuid(input.id, "operator identifier"),
        note: actionNote,
      };
  }
}

/** Accept a request ID in either header or body, but reject conflicts rather than choosing one. */
export function parseActionRequest(
  value: unknown,
  headerRequestId: string | undefined
): ParsedActionRequest {
  const root = record(value);
  const bodyRequestId = root.requestId;
  const fromBody =
    bodyRequestId === undefined
      ? undefined
      : uuid(bodyRequestId, "request identifier");
  const fromHeader =
    headerRequestId === undefined
      ? undefined
      : uuid(headerRequestId, "request identifier");
  if (!fromBody && !fromHeader)
    throw new AdminValidationError("A UUID request identifier is required");
  if (fromBody && fromHeader && fromBody !== fromHeader) {
    throw new AdminValidationError("Request identifiers do not match");
  }
  const actionValue = root.action === undefined ? root : root.action;
  return {
    action: parseAdminAction(actionValue),
    requestId: fromHeader ?? fromBody!,
  };
}

export function actionTarget(action: AdminAction): {
  kind: string;
  id: string;
} {
  switch (action.type) {
    case "user.status":
    case "user.verify":
      return { kind: "user", id: action.id };
    case "circle.status":
      return { kind: "circle", id: action.id };
    case "post.status":
      return { kind: "post", id: action.id };
    case "report.resolve":
      return { kind: "report", id: action.id };
    case "stream.end":
      return { kind: "stream", id: action.id };
    case "settings.update":
      return { kind: "settings", id: "platform" };
    case "operator.save":
      return { kind: "operator", id: action.id ?? "new" };
    case "operator.revoke":
      return { kind: "operator", id: action.id };
  }
}

export function requiresMobileEnforcement(action: AdminAction): boolean {
  return (
    action.type === "user.status" ||
    action.type === "user.verify" ||
    action.type === "circle.status" ||
    action.type === "post.status" ||
    action.type === "stream.end"
  );
}
