// Author: Grok
import type { AdminRole } from "@shared/admin";

/** Maximum number of provisioned operators returned by one team posture page. */
export const SESSION_TEAM_PAGE_LIMIT = 100;

/** An opaque, server-issued cursor. It is never a durable-session identifier. */
export type SessionTeamCursor = string;

export interface SessionPostureInput {
  /** Requests the owner/admin-only aggregate team posture. */
  team: boolean;
  /** Opaque cursor from a preceding team posture response. */
  cursor: SessionTeamCursor | null;
}

export interface SessionSelfPosture {
  /** Expiry of the requester’s current durable admin session. */
  currentSessionExpiresAt: string;
  /** Active durable sessions belonging to the requester other than the current one. */
  otherActiveSessionCount: number;
  /** Explicitly records the invariant of the revoke-other-sessions control. */
  currentSessionPreserved: true;
}

/**
 * Aggregate posture for an already-provisioned, currently active operator.
 * No session/browser/provider identifiers are included.
 */
export interface SessionTeamOperatorPosture {
  operatorName: string;
  role: AdminRole;
  activeSessionCount: number;
  /** The soonest expiry among currently active sessions, or null when none exist. */
  nextSessionExpiryAt: string | null;
}

export interface SessionTeamPosture {
  operators: SessionTeamOperatorPosture[];
  /** Omitted when no further bounded page was observed. */
  nextCursor?: SessionTeamCursor;
}

/** The GET /api/admin/sessions response. */
export interface SessionPosture {
  self: SessionSelfPosture;
  /** Present only after an authorized owner/admin requested team=1. */
  team?: SessionTeamPosture;
}

/** The POST /api/admin/sessions/revoke-others response. */
export interface RevokeOtherSessionsResult {
  revokedSessionCount: number;
  currentSessionPreserved: true;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/**
 * Normalizes the deliberately small GET query surface. Null signals malformed or
 * unsupported input so the HTTP seam can return a bounded 400 response.
 */
export function normalizeSessionPostureInput(
  value: unknown
): SessionPostureInput | null {
  if (value == null) return { team: false, cursor: null };
  if (!isPlainRecord(value)) return null;
  if (Object.keys(value).some(key => key !== "team" && key !== "cursor"))
    return null;

  const rawTeam = value.team;
  const team =
    rawTeam == null ||
    rawTeam === false ||
    rawTeam === "0" ||
    rawTeam === "false"
      ? false
      : rawTeam === true || rawTeam === "1" || rawTeam === "true"
        ? true
        : null;
  if (team == null) return null;

  const rawCursor = value.cursor;
  if (rawCursor != null && typeof rawCursor !== "string") return null;
  const cursor = rawCursor == null || rawCursor === "" ? null : rawCursor;
  if (
    cursor &&
    (!team || cursor.length > 128 || !/^[A-Za-z0-9_-]+$/.test(cursor))
  )
    return null;

  return { team, cursor };
}

/** POST body is intentionally empty: target/operator identity is server-derived. */
export function isEmptySessionRevocationRequest(value: unknown): boolean {
  return isPlainRecord(value) && Object.keys(value).length === 0;
}
