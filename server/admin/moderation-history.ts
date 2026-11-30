import type { AdminRole } from "@shared/admin";
import { AdminServiceError } from "./service";
import type {
  AdminIdentity,
  AdminTransactionClient,
  AdminTransactionalPool,
} from "./types";

/**
 * Moderation throughput over time.
 *
 * The overview could only ever show a snapshot, so it could not answer the
 * question that matters for a safety queue: is the backlog growing because more
 * reports arrive, or because fewer get decided? `circles_admin.report_reviews`
 * already records every moderation decision with a timestamp, so the history
 * exists without reading source tables or adding a rollup job.
 *
 * Counts are decisions, not reports: one report can be reviewed more than once
 * (returned to review, then dismissed), and `reports` de-duplicates by report.
 */
export type ModerationDay = {
  day: string;
  resolved: number;
  dismissed: number;
  reviewing: number;
  /** Distinct reports touched that day. */
  reports: number;
};

export type ModerationHistory = {
  days: ModerationDay[];
  windowDays: number;
  totals: {
    resolved: number;
    dismissed: number;
    reviewing: number;
    reports: number;
  };
};

export const MODERATION_HISTORY_MAX_DAYS = 90;
export const MODERATION_HISTORY_DEFAULT_DAYS = 14;

/** Roles that may read decision history. Same rule as the audit log. */
const HISTORY_ROLES: readonly AdminRole[] = ["owner", "admin", "moderator"];

export function parseHistoryDays(raw: unknown): number {
  if (raw === undefined || raw === null || raw === "") {
    return MODERATION_HISTORY_DEFAULT_DAYS;
  }
  const value = typeof raw === "string" ? Number(raw) : Number(raw);
  if (
    !Number.isInteger(value) ||
    value < 1 ||
    value > MODERATION_HISTORY_MAX_DAYS
  )
    throw new AdminServiceError(
      400,
      `History is available for 1 to ${MODERATION_HISTORY_MAX_DAYS} days`
    );
  return value;
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function count(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export async function loadModerationHistory(
  pool: AdminTransactionalPool,
  actor: AdminIdentity,
  rawDays: unknown
): Promise<ModerationHistory> {
  const windowDays = parseHistoryDays(rawDays);
  if (!HISTORY_ROLES.includes(actor.role))
    throw new AdminServiceError(
      403,
      "Moderation history is not available to analysts"
    );

  const client: AdminTransactionClient = await pool.connect();
  try {
    const result = await client.query(
      `SELECT to_char(date_trunc('day', created_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day,
              count(*) FILTER (WHERE status = 'resolved')::int   AS resolved,
              count(*) FILTER (WHERE status = 'dismissed')::int  AS dismissed,
              count(*) FILTER (WHERE status = 'reviewing')::int  AS reviewing,
              count(DISTINCT report_id)::int                     AS reports
         FROM circles_admin.report_reviews
        WHERE created_at >= pg_catalog.now() - ($1::int || ' days')::interval
        GROUP BY 1
        ORDER BY 1 ASC`,
      [windowDays]
    );
    const days: ModerationDay[] = result.rows.map(row => ({
      day: text(row.day),
      resolved: count(row.resolved),
      dismissed: count(row.dismissed),
      reviewing: count(row.reviewing),
      reports: count(row.reports),
    }));
    return {
      days,
      windowDays,
      totals: days.reduce(
        (sum, day) => ({
          resolved: sum.resolved + day.resolved,
          dismissed: sum.dismissed + day.dismissed,
          reviewing: sum.reviewing + day.reviewing,
          reports: sum.reports + day.reports,
        }),
        { resolved: 0, dismissed: 0, reviewing: 0, reports: 0 }
      ),
    };
  } finally {
    client.release();
  }
}

/**
 * A day-by-day series with empty days filled in, so a quiet weekend reads as
 * quiet rather than as missing data.
 */
export function fillHistoryDays(
  history: ModerationHistory,
  now = new Date()
): ModerationDay[] {
  const byDay = new Map(history.days.map(day => [day.day, day]));
  const filled: ModerationDay[] = [];
  for (let offset = history.windowDays - 1; offset >= 0; offset -= 1) {
    const date = new Date(
      Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate() - offset
      )
    );
    const key = date.toISOString().slice(0, 10);
    filled.push(
      byDay.get(key) ?? {
        day: key,
        resolved: 0,
        dismissed: 0,
        reviewing: 0,
        reports: 0,
      }
    );
  }
  return filled;
}
