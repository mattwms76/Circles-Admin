// Author: Grok
import type {
  AdminIdentity,
  AdminQueryClient,
  AdminTransactionalPool,
} from "./types";
import { AdminServiceError } from "./service";

/**
 * The platform safety queue: reports users file about global posts, comments, direct
 * messages, people and live streams.
 *
 * The app has two report sinks and the console read only one. `submitSafetyReport`
 * (app: server/safety-service.ts) is the only path the UI uses — the report control on
 * the chat header, profile screen and live screen all call `trpc.safety.report` — and
 * it writes `circles_app."safetyReports"`. `social.reportPost` writes the older
 * `circles_app.reports` table for circle-scoped posts and has no remaining UI caller.
 *
 * The console's reports page read `reports` only, so every report a user filed was
 * invisible to every operator. That is not a projection-policy question: it was the
 * wrong table. `reports` stays browsable because circle moderation cases are built
 * from it; both sinks are surfaced and neither substitutes for the other.
 *
 * Reporter identity is never selected: it is personal data and is not needed to
 * triage a report.
 */

const MAX_LIMIT = 100;
const DEFAULT_LIMIT = 25;
const SAFETY_QUEUE_ROLES = new Set(["owner", "admin", "moderator"]);
const STATUSES = new Set(["open", "actioned", "dismissed"]);

export type SafetyQueueRow = {
  id: number;
  targetType: string;
  targetId: number;
  subjectUserId: number | null;
  subjectName: string;
  reason: string;
  status: string;
  createdAt: string;
  reviewedAt: string | null;
  openRelated: number;
};

export type SafetyQueuePage = {
  items: SafetyQueueRow[];
  nextCursor: number | null;
  total: number;
  status: string;
  notice: string;
};

type Row = Record<string, unknown>;

function positiveInt(value: unknown, fallback: number, max: number): number {
  if (value === undefined || value === null || value === "") return fallback;
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > max) {
    throw new AdminServiceError(400, "Safety queue paging bounds are invalid");
  }
  return parsed;
}

function statusFilter(value: unknown): string {
  const status = value === undefined || value === null ? "open" : String(value);
  if (!STATUSES.has(status)) {
    throw new AdminServiceError(400, "Unknown safety report status");
  }
  return status;
}

function iso(value: unknown): string | null {
  if (value instanceof Date) return value.toISOString();
  return typeof value === "string" ? value : null;
}

/**
 * Re-reads the operator and requires a live, unrevoked session in the same pass as the
 * read, so a role change or revocation takes effect immediately rather than at the next
 * sign-in.
 */
async function requireQueueReader(
  client: AdminQueryClient,
  actor: AdminIdentity
): Promise<void> {
  const result = await client.query<Row>(
    `SELECT o.role
       FROM circles_admin.operators o
       JOIN circles_admin.sessions s ON s.operator_id = o.id
      WHERE o.id = $1::uuid AND o.open_id = $2
        AND s.fingerprint = $3
        AND s.revoked_at IS NULL AND s.expires_at > now()
        AND o.status = 'active'`,
    [actor.operatorId, actor.openId, actor.sessionFingerprint]
  );
  const role = String(result.rows[0]?.role ?? "");
  if (!SAFETY_QUEUE_ROLES.has(role)) {
    throw new AdminServiceError(
      403,
      "Your role cannot read the platform safety queue"
    );
  }
}

export async function loadSafetyQueue(
  pool: AdminTransactionalPool,
  actor: AdminIdentity,
  query: Record<string, unknown> = {}
): Promise<SafetyQueuePage> {
  const status = statusFilter(query.status);
  const limit = positiveInt(query.limit, DEFAULT_LIMIT, MAX_LIMIT);
  const cursor =
    query.cursor === undefined || query.cursor === null || query.cursor === ""
      ? null
      : positiveInt(query.cursor, 1, Number.MAX_SAFE_INTEGER);

  const client = await pool.connect();
  try {
    await requireQueueReader(client, actor);

    const total = await client.query<Row>(
      `SELECT count(*)::int AS total
         FROM circles_app."safetyReports"
        WHERE status = $1::text`,
      [status]
    );

    // Reporter identity is deliberately not selected.
    const page = await client.query<Row>(
      `SELECT r.id,
              r."targetType" AS target_type,
              r."targetId" AS target_id,
              r."subjectUserId" AS subject_user_id,
              COALESCE(u.name, '') AS subject_name,
              r.reason,
              r.status,
              r."createdAt" AS created_at,
              r."reviewedAt" AS reviewed_at,
              (SELECT count(*)::int FROM circles_app."safetyReports" o
                WHERE o."targetType" = r."targetType"
                  AND o."targetId" = r."targetId"
                  AND o.status = 'open') AS open_related
         FROM circles_app."safetyReports" r
         LEFT JOIN circles_app.users u ON u.id = r."subjectUserId"
        WHERE r.status = $1::text
          AND ($2::int IS NULL OR r.id < $2::int)
        ORDER BY r.id DESC
        LIMIT $3::int`,
      [status, cursor, limit + 1]
    );

    const rows = page.rows.slice(0, limit);
    const nextCursor =
      page.rows.length > limit ? Number(rows.at(-1)?.id ?? 0) || null : null;

    return {
      items: rows.map(row => ({
        id: Number(row.id),
        targetType: String(row.target_type),
        targetId: Number(row.target_id),
        subjectUserId:
          row.subject_user_id === null ? null : Number(row.subject_user_id),
        subjectName: String(row.subject_name ?? ""),
        reason: String(row.reason ?? ""),
        status: String(row.status),
        createdAt: iso(row.created_at) ?? "",
        reviewedAt: iso(row.reviewed_at),
        openRelated: Number(row.open_related ?? 0),
      })),
      nextCursor,
      total: Number(total.rows[0]?.total ?? 0),
      status,
      notice:
        "Platform safety reports. Reporter identity is never selected; subject name is the account a report is about.",
    };
  } finally {
    client.release();
  }
}
