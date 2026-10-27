import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
  randomUUID,
} from "node:crypto";
import {
  SESSION_TEAM_PAGE_LIMIT,
  normalizeSessionPostureInput,
  type RevokeOtherSessionsResult,
  type SessionPosture,
  type SessionPostureInput,
  type SessionTeamOperatorPosture,
} from "@shared/enhancements/sessions";
import type { AdminRole } from "@shared/admin";
import { ENV } from "../_core/env";
import { enhancementTransaction } from "./enhancement-auth";
import { AdminServiceError } from "./service";
import type {
  AdminIdentity,
  AdminQueryClient,
  AdminTransactionalPool,
} from "./types";

const TEAM_QUERY_LIMIT = SESSION_TEAM_PAGE_LIMIT + 1;
/** Canonical PostgreSQL UUID text. Version and variant nibbles are not restricted. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CURSOR_VERSION = 1;
const CURSOR_NONCE_BYTES = 12;
const CURSOR_TAG_BYTES = 16;
const CURSOR_PLAINTEXT_BYTES = 36;
const CURSOR_PAYLOAD_BYTES =
  1 + CURSOR_NONCE_BYTES + CURSOR_PLAINTEXT_BYTES + CURSOR_TAG_BYTES;
const CURSOR_MAX_ENCODED_BYTES = 100;
const CURSOR_DOMAIN = Buffer.from(
  "circladmin/session-posture/team-cursor/v1",
  "utf8"
);
const CURSOR_KEY_INFO = Buffer.from(
  "circladmin/session-posture/team-cursor/aes-256-gcm",
  "utf8"
);

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function nonNegativeCount(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;
  return Math.min(Math.floor(parsed), Number.MAX_SAFE_INTEGER);
}

function isoDate(value: unknown, required: boolean): string | null {
  if (value == null && !required) return null;
  const parsed =
    value instanceof Date
      ? value
      : new Date(
          typeof value === "string" || typeof value === "number" ? value : ""
        );
  if (Number.isNaN(parsed.getTime())) {
    if (!required) return null;
    throw new AdminServiceError(
      503,
      "Session posture is temporarily unavailable"
    );
  }
  return parsed.toISOString();
}

function parseInput(value: unknown): SessionPostureInput {
  const input = normalizeSessionPostureInput(value);
  if (!input)
    throw new AdminServiceError(400, "Session posture request is invalid");
  return input;
}

function invalidCursor(): never {
  throw new AdminServiceError(400, "Session posture cursor is invalid");
}

/**
 * Derives a per-durable-session cursor key from the existing server-only JWT
 * signing secret. Both the operator and session fingerprint are included so a
 * cursor cannot move between operators or concurrently valid sessions.
 */
function cursorKey(operatorId: string, sessionFingerprint: string): Buffer {
  const secret = ENV.cookieSecret;
  if (Buffer.byteLength(secret, "utf8") < 32)
    throw new AdminServiceError(
      503,
      "Session posture is temporarily unavailable"
    );

  const sessionContext = Buffer.concat([
    Buffer.from(operatorId, "utf8"),
    Buffer.from([0]),
    Buffer.from(sessionFingerprint, "utf8"),
  ]);
  return Buffer.from(
    hkdfSync(
      "sha256",
      Buffer.from(secret, "utf8"),
      sessionContext,
      CURSOR_KEY_INFO,
      32
    )
  );
}

/**
 * The cursor carries only the stable provisioned-operator ordering key. Its
 * version, nonce, ciphertext and authentication tag are base64url encoded, so
 * the UUID is opaque at the API boundary and bound to one durable session.
 */
function encodeCursor(
  operatorId: string,
  actorOperatorId: string,
  sessionFingerprint: string
): string {
  if (!UUID.test(operatorId))
    throw new AdminServiceError(
      503,
      "Session posture is temporarily unavailable"
    );

  const nonce = randomBytes(CURSOR_NONCE_BYTES);
  const cipher = createCipheriv(
    "aes-256-gcm",
    cursorKey(actorOperatorId, sessionFingerprint),
    nonce,
    { authTagLength: CURSOR_TAG_BYTES }
  );
  cipher.setAAD(CURSOR_DOMAIN);
  const ciphertext = Buffer.concat([
    cipher.update(Buffer.from(operatorId, "utf8")),
    cipher.final(),
  ]);
  const payload = Buffer.concat([
    Buffer.from([CURSOR_VERSION]),
    nonce,
    ciphertext,
    cipher.getAuthTag(),
  ]);
  const cursor = payload.toString("base64url");
  if (
    ciphertext.length !== CURSOR_PLAINTEXT_BYTES ||
    payload.length !== CURSOR_PAYLOAD_BYTES ||
    cursor.length > CURSOR_MAX_ENCODED_BYTES
  )
    throw new AdminServiceError(
      503,
      "Session posture is temporarily unavailable"
    );
  return cursor;
}

function decodeCursor(
  cursor: string | null,
  actorOperatorId: string,
  sessionFingerprint: string
): string | null {
  if (!cursor) return null;

  let payload: Buffer;
  try {
    payload = Buffer.from(cursor, "base64url");
  } catch {
    return invalidCursor();
  }
  if (
    payload.toString("base64url") !== cursor ||
    payload.length !== CURSOR_PAYLOAD_BYTES ||
    payload[0] !== CURSOR_VERSION
  )
    return invalidCursor();

  try {
    const nonce = payload.subarray(1, 1 + CURSOR_NONCE_BYTES);
    const ciphertext = payload.subarray(
      1 + CURSOR_NONCE_BYTES,
      1 + CURSOR_NONCE_BYTES + CURSOR_PLAINTEXT_BYTES
    );
    const tag = payload.subarray(
      1 + CURSOR_NONCE_BYTES + CURSOR_PLAINTEXT_BYTES
    );
    const decipher = createDecipheriv(
      "aes-256-gcm",
      cursorKey(actorOperatorId, sessionFingerprint),
      nonce,
      { authTagLength: CURSOR_TAG_BYTES }
    );
    decipher.setAAD(CURSOR_DOMAIN);
    decipher.setAuthTag(tag);
    const operatorId = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString("utf8");
    if (!UUID.test(operatorId)) return invalidCursor();
    return operatorId;
  } catch (error) {
    if (error instanceof AdminServiceError) throw error;
    return invalidCursor();
  }
}

function validRole(value: unknown): AdminRole {
  if (["owner", "admin", "moderator", "analyst"].includes(String(value)))
    return value as AdminRole;
  throw new AdminServiceError(
    503,
    "Session posture is temporarily unavailable"
  );
}

type SessionControlActor = {
  operatorId: string;
  name: string;
  openId: string;
  role: AdminRole;
};

function applicationId(): string {
  const appId = ENV.appId;
  if (!appId)
    throw new AdminServiceError(
      503,
      "Session posture is temporarily unavailable"
    );
  return appId;
}

/**
 * Rechecks the durable session at the application boundary before session
 * posture or revocation work. The app ID is server-derived: request input can
 * neither select another application nor make a foreign durable session live.
 * Session RLS still supplies the existing current-provider validity check.
 */
async function requireSessionControlActor(
  client: AdminQueryClient,
  actor: AdminIdentity,
  appId: string,
  lock = false
): Promise<SessionControlActor> {
  const result = await client.query(
    `SELECT o.id::text AS operator_id, o.name, o.open_id, o.role
       FROM circles_admin.operators o
       JOIN circles_admin.sessions s ON s.operator_id = o.id
      WHERE o.id = $1::uuid AND o.open_id = $2
        AND o.status = 'active' AND s.fingerprint = $3
        AND s.app_id = $4
        AND s.revoked_at IS NULL AND s.expires_at > now()
      LIMIT 1 ${lock ? "FOR UPDATE OF o, s" : ""}`,
    [actor.operatorId, actor.openId, actor.sessionFingerprint, appId]
  );
  const row = result.rows[0];
  if (
    !row ||
    !["owner", "admin", "moderator", "analyst"].includes(String(row.role))
  ) {
    throw new AdminServiceError(
      403,
      "Administrative session is no longer authorized"
    );
  }
  return {
    operatorId: String(row.operator_id),
    name: String(row.name),
    openId: String(row.open_id),
    role: row.role as AdminRole,
  };
}

async function loadSelfPosture(
  client: AdminQueryClient,
  operatorId: string,
  currentFingerprint: string,
  appId: string
): Promise<SessionPosture["self"]> {
  // The runtime role is deliberately limited to the durable-session columns
  // named here. In particular, created_at is never selected by this feature.
  const result = await client.query(
    `SELECT s.expires_at AS current_session_expires_at,
        (
          SELECT count(*)::int
          FROM circles_admin.sessions other_session
          WHERE other_session.operator_id = $1::uuid
            AND other_session.fingerprint <> $2
            AND other_session.app_id = $3
            AND other_session.revoked_at IS NULL
            AND other_session.expires_at > now()
        ) AS other_active_session_count
       FROM circles_admin.sessions s
      WHERE s.operator_id = $1::uuid
        AND s.fingerprint = $2
        AND s.app_id = $3
        AND s.revoked_at IS NULL
        AND s.expires_at > now()
      LIMIT 1`,
    [operatorId, currentFingerprint, appId]
  );
  const row = result.rows[0];
  if (!row)
    throw new AdminServiceError(
      403,
      "Administrative session is no longer authorized"
    );
  const currentSessionExpiresAt = isoDate(row.current_session_expires_at, true);
  return {
    currentSessionExpiresAt: currentSessionExpiresAt!,
    otherActiveSessionCount: nonNegativeCount(row.other_active_session_count),
    currentSessionPreserved: true,
  };
}

async function loadTeamPosture(
  client: AdminQueryClient,
  afterOperatorId: string | null,
  actorOperatorId: string,
  sessionFingerprint: string,
  appId: string
): Promise<SessionPosture["team"]> {
  // One look-ahead row determines whether another page exists while the public
  // response remains capped at SESSION_TEAM_PAGE_LIMIT provisioned operators.
  const result = await client.query(
    `SELECT o.id::text AS operator_id, o.name AS operator_name, o.role,
        count(s.fingerprint)::int AS active_session_count,
        min(s.expires_at) AS next_session_expiry_at
       FROM circles_admin.operators o
       LEFT JOIN circles_admin.sessions s
         ON s.operator_id = o.id
        AND s.app_id = $3
        AND s.revoked_at IS NULL
        AND s.expires_at > now()
      WHERE o.status = 'active'
        AND ($1::uuid IS NULL OR o.id > $1::uuid)
      GROUP BY o.id, o.name, o.role
      ORDER BY o.id ASC
      LIMIT $2`,
    [afterOperatorId, TEAM_QUERY_LIMIT, appId]
  );

  const rows = result.rows.slice(0, SESSION_TEAM_PAGE_LIMIT);
  const operators: SessionTeamOperatorPosture[] = rows.map(row => ({
    operatorName: text(row.operator_name),
    role: validRole(row.role),
    activeSessionCount: nonNegativeCount(row.active_session_count),
    nextSessionExpiryAt: isoDate(row.next_session_expiry_at, false),
  }));
  const lastOperatorId = text(rows.at(-1)?.operator_id);
  const hasNext = result.rows.length > SESSION_TEAM_PAGE_LIMIT;
  return {
    operators,
    ...(hasNext && UUID.test(lastOperatorId)
      ? {
          nextCursor: encodeCursor(
            lastOperatorId,
            actorOperatorId,
            sessionFingerprint
          ),
        }
      : {}),
  };
}

/**
 * Returns the caller's session posture for every current admin role. A team
 * aggregate is opt-in and re-authorized from the durable operator/session state.
 * Provider-invalid session rows remain hidden by the existing database RLS.
 */
export async function loadSessionPosture(
  pool: AdminTransactionalPool,
  actor: AdminIdentity,
  input: unknown = {}
): Promise<SessionPosture> {
  const request = parseInput(input);
  const appId = applicationId();

  return enhancementTransaction(pool, async client => {
    const liveActor = await requireSessionControlActor(client, actor, appId);
    const self = await loadSelfPosture(
      client,
      liveActor.operatorId,
      actor.sessionFingerprint,
      appId
    );

    if (!request.team) return { self };
    if (liveActor.role !== "owner" && liveActor.role !== "admin")
      throw new AdminServiceError(
        403,
        "Team session posture requires owner or admin role"
      );

    const afterOperatorId = decodeCursor(
      request.cursor,
      liveActor.operatorId,
      actor.sessionFingerprint
    );
    return {
      self,
      team: await loadTeamPosture(
        client,
        afterOperatorId,
        liveActor.operatorId,
        actor.sessionFingerprint,
        appId
      ),
    };
  });
}

/**
 * Revokes only other active durable sessions for the freshly authorized caller.
 * There is intentionally no request target: operator identity and current
 * fingerprint come from the trusted SDK AdminIdentity rather than request JSON.
 */
export async function revokeOtherSessions(
  pool: AdminTransactionalPool,
  actor: AdminIdentity
): Promise<RevokeOtherSessionsResult> {
  const appId = applicationId();
  return enhancementTransaction(pool, async client => {
    // Locks both the current operator and the current durable session. It also
    // rechecks current role, expiry and provider-backed RLS visibility.
    const liveActor = await requireSessionControlActor(
      client,
      actor,
      appId,
      true
    );
    const updated = await client.query(
      `UPDATE circles_admin.sessions
          SET revoked_at = now()
        WHERE operator_id = $1::uuid
          AND fingerprint <> $2
          AND app_id = $3
          AND revoked_at IS NULL
          AND expires_at > now()`,
      [liveActor.operatorId, actor.sessionFingerprint, appId]
    );
    const revokedSessionCount = nonNegativeCount(updated.rowCount);

    // The append-only audit insert remains inside this transaction. Any audit
    // error rolls back the session update, and no provider binding is touched.
    await client.query(
      `INSERT INTO circles_admin.audit
        (id, actor_operator_id, actor_name, actor_role, request_id, action, target_kind, target_id, note)
       VALUES ($1::uuid, $2::uuid, $3, $4, $5::uuid, $6, $7, $8, $9)`,
      [
        randomUUID(),
        liveActor.operatorId,
        liveActor.name,
        liveActor.role,
        randomUUID(),
        "session.revoke-others",
        "operator",
        liveActor.operatorId,
        `Revoked ${revokedSessionCount} other active durable session(s); current session preserved.`,
      ]
    );

    return { revokedSessionCount, currentSessionPreserved: true };
  });
}
