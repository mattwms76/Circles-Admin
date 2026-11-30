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
 * question a safety queue actually turns on: is the backlog growing because
 * more reports arrive, or because fewer get decided? `circles_admin.report_reviews`
 * already records every moderation decision with a timestamp, so the history
 * exists without reading source tables or adding a rollup job.
 *
 * Counts are decisions, not reports: one report can be reviewed more than once
 * (returned to review, then dismissed), and `reports` de-duplicates by report.
 *
 * Buckets are UTC. A quarter is read as monthly or weekly buckets, so the
 * window can span a year without a day-level series of 365 bars.
 */
export type ModerationBucket = "day" | "week" | "month";

export type ModerationDay = {
  /** Bucket start, YYYY-MM-DD (UTC). Monday for weeks, the 1st for months. */
  day: string;
  resolved: number;
  dismissed: number;
  reviewing: number;
  /** Distinct reports touched in the bucket. */
  reports: number;
};

export type ModerationTotals = {
  resolved: number;
  dismissed: number;
  reviewing: number;
  reports: number;
};

export type ModerationTrendDirection = "up" | "down" | "flat" | "new";

export type ModerationComparison = {
  previous: ModerationTotals;
  /** Change in distinct reports touched, current window against the one before. */
  reportsChange: number;
  /** Percentage change, or null when the previous window had no reports. */
  reportsChangePercent: number | null;
  direction: ModerationTrendDirection;
};

export type ModerationHistory = {
  days: ModerationDay[];
  bucket: ModerationBucket;
  windowDays: number;
  totals: ModerationTotals;
  comparison: ModerationComparison;
};

/**
 * Compares the current window with the same-length window before it. A backlog that
 * is growing shows as "up" even when the bars look similar in height.
 */
export function compareWindows(
  current: ModerationTotals,
  previous: ModerationTotals
): ModerationComparison {
  const change = current.reports - previous.reports;
  const percent =
    previous.reports === 0
      ? null
      : Math.round((change / previous.reports) * 1000) / 10;
  let direction: ModerationTrendDirection;
  if (previous.reports === 0 && current.reports === 0) direction = "flat";
  else if (previous.reports === 0) direction = "new";
  else if (change > 0) direction = "up";
  else if (change < 0) direction = "down";
  else direction = "flat";
  return {
    previous,
    reportsChange: change,
    reportsChangePercent: percent,
    direction,
  };
}

export type ModerationDecision = {
  reportId: string;
  status: "resolved" | "dismissed" | "reviewing";
  decidedAt: string;
  reviewerName: string;
};

export type ModerationDecisionsForBucket = {
  bucketStart: string;
  bucket: ModerationBucket;
  decisions: ModerationDecision[];
  /** True when the bucket holds more decisions than the list shows. */
  truncated: boolean;
};

export const MODERATION_HISTORY_MAX_DAYS = 365;
export const MODERATION_HISTORY_DEFAULT_DAYS = 14;
/** Daily bars stop being readable past this; longer windows use weeks or months. */
export const MODERATION_DAY_BUCKET_MAX_DAYS = 120;
export const MODERATION_DRILL_LIMIT = 100;

/** Roles that may read decision history. Same rule as the audit log. */
const HISTORY_ROLES: readonly AdminRole[] = ["owner", "admin", "moderator"];

/** Fixed SQL unit per bucket. Only these literals ever reach the query. */
const BUCKET_SQL: Record<ModerationBucket, "day" | "week" | "month"> = {
  day: "day",
  week: "week",
  month: "month",
};

export function parseHistoryDays(raw: unknown): number {
  if (raw === undefined || raw === null || raw === "") {
    return MODERATION_HISTORY_DEFAULT_DAYS;
  }
  const value = Number(raw);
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

export function parseBucket(
  raw: unknown,
  windowDays: number
): ModerationBucket {
  const bucket =
    raw === undefined || raw === null || raw === ""
      ? windowDays > MODERATION_DAY_BUCKET_MAX_DAYS
        ? "week"
        : "day"
      : raw;
  if (bucket !== "day" && bucket !== "week" && bucket !== "month")
    throw new AdminServiceError(400, "Bucket must be day, week or month");
  if (bucket === "day" && windowDays > MODERATION_DAY_BUCKET_MAX_DAYS)
    throw new AdminServiceError(
      400,
      `Daily buckets are available for up to ${MODERATION_DAY_BUCKET_MAX_DAYS} days; use weeks or months for longer windows`
    );
  return bucket;
}

export function parseBucketDay(raw: unknown): string {
  if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw))
    throw new AdminServiceError(400, "Day must be a YYYY-MM-DD date");
  const date = new Date(`${raw}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== raw)
    throw new AdminServiceError(400, "Day must be a real calendar date");
  return raw;
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function count(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function requireHistoryRole(actor: AdminIdentity): void {
  if (!HISTORY_ROLES.includes(actor.role))
    throw new AdminServiceError(
      403,
      "Moderation history is not available to analysts"
    );
}

export async function loadModerationHistory(
  pool: AdminTransactionalPool,
  actor: AdminIdentity,
  rawDays: unknown,
  rawBucket?: unknown
): Promise<ModerationHistory> {
  requireHistoryRole(actor);
  const windowDays = parseHistoryDays(rawDays);
  const bucket = parseBucket(rawBucket, windowDays);
  const unit = BUCKET_SQL[bucket];

  const client: AdminTransactionClient = await pool.connect();
  try {
    // Both windows are read in one statement, so the comparison is taken from a
    // single snapshot rather than two reads that can straddle a new decision.
    const result = await client.query(
      `SELECT to_char(date_trunc('${unit}', created_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day,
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
    const previousResult = await client.query(
      `SELECT count(*) FILTER (WHERE status = 'resolved')::int   AS resolved,
              count(*) FILTER (WHERE status = 'dismissed')::int  AS dismissed,
              count(*) FILTER (WHERE status = 'reviewing')::int  AS reviewing,
              count(DISTINCT report_id)::int                     AS reports
         FROM circles_admin.report_reviews
        WHERE created_at >= pg_catalog.now() - ($1::int * 2 || ' days')::interval
          AND created_at <  pg_catalog.now() - ($1::int || ' days')::interval`,
      [windowDays]
    );
    const days: ModerationDay[] = result.rows.map(row => ({
      day: text(row.day),
      resolved: count(row.resolved),
      dismissed: count(row.dismissed),
      reviewing: count(row.reviewing),
      reports: count(row.reports),
    }));
    const totals = days.reduce(
      (sum, day) => ({
        resolved: sum.resolved + day.resolved,
        dismissed: sum.dismissed + day.dismissed,
        reviewing: sum.reviewing + day.reviewing,
        reports: sum.reports + day.reports,
      }),
      { resolved: 0, dismissed: 0, reviewing: 0, reports: 0 }
    );
    const prior = previousResult.rows[0] ?? {};
    const previous: ModerationTotals = {
      resolved: count(prior.resolved),
      dismissed: count(prior.dismissed),
      reviewing: count(prior.reviewing),
      reports: count(prior.reports),
    };
    return {
      days,
      bucket,
      windowDays,
      totals,
      comparison: compareWindows(totals, previous),
    };
  } finally {
    client.release();
  }
}

/** Start of the UTC bucket that contains `date`. */
export function bucketStart(date: Date, bucket: ModerationBucket): Date {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const day = date.getUTCDate();
  if (bucket === "month") return new Date(Date.UTC(year, month, 1));
  if (bucket === "week") {
    const weekday = (date.getUTCDay() + 6) % 7; // Monday = 0
    return new Date(Date.UTC(year, month, day - weekday));
  }
  return new Date(Date.UTC(year, month, day));
}

function nextBucket(date: Date, bucket: ModerationBucket): Date {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const day = date.getUTCDate();
  if (bucket === "month") return new Date(Date.UTC(year, month + 1, 1));
  if (bucket === "week") return new Date(Date.UTC(year, month, day + 7));
  return new Date(Date.UTC(year, month, day + 1));
}

/**
 * A bucket series with empty buckets filled in, so a quiet week reads as quiet
 * rather than as missing data. The first bucket is the one that contains the
 * start of the window, matching how the database groups rows.
 */
export function fillHistoryDays(
  history: ModerationHistory,
  now = new Date()
): ModerationDay[] {
  const byKey = new Map(history.days.map(day => [day.day, day]));
  const windowStart = new Date(
    now.getTime() - history.windowDays * 24 * 60 * 60 * 1000
  );
  const filled: ModerationDay[] = [];
  for (
    let cursor = bucketStart(windowStart, history.bucket);
    cursor.getTime() <= now.getTime();
    cursor = nextBucket(cursor, history.bucket)
  ) {
    const key = cursor.toISOString().slice(0, 10);
    filled.push(
      byKey.get(key) ?? {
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

/**
 * The reports decided inside one bucket, for drill-down. Notes are never
 * returned: the moderation note can carry driver text, and this list only needs
 * to say which report, what happened, when and by whom.
 */
export async function loadModerationDecisions(
  pool: AdminTransactionalPool,
  actor: AdminIdentity,
  rawDay: unknown,
  rawBucket: unknown,
  rawDays?: unknown
): Promise<ModerationDecisionsForBucket> {
  requireHistoryRole(actor);
  const day = parseBucketDay(rawDay);
  // The same window the chart was drawn with. A partly visible bucket at the
  // edge must not list decisions the chart's totals do not count.
  const windowDays = parseHistoryDays(rawDays);
  const bucket = parseBucket(rawBucket, windowDays);
  const unit = BUCKET_SQL[bucket];

  const client: AdminTransactionClient = await pool.connect();
  try {
    const result = await client.query(
      `SELECT r.report_id, r.status, r.created_at, o.name AS reviewer_name
         FROM circles_admin.report_reviews r
         LEFT JOIN circles_admin.operators o ON o.id = r.reviewer_operator_id
        WHERE date_trunc('${unit}', r.created_at AT TIME ZONE 'UTC')
              = $1::date::timestamp
          AND r.created_at >= pg_catalog.now() - ($3::int || ' days')::interval
        ORDER BY r.created_at DESC, r.id DESC
        LIMIT $2::int`,
      [day, MODERATION_DRILL_LIMIT + 1, windowDays]
    );
    const rows = result.rows.slice(0, MODERATION_DRILL_LIMIT);
    return {
      bucketStart: day,
      bucket,
      truncated: result.rows.length > MODERATION_DRILL_LIMIT,
      decisions: rows.map(row => ({
        reportId: text(row.report_id),
        status: text(row.status) as ModerationDecision["status"],
        decidedAt:
          row.created_at instanceof Date
            ? row.created_at.toISOString()
            : text(row.created_at),
        reviewerName: text(row.reviewer_name) || "Former operator",
      })),
    };
  } finally {
    client.release();
  }
}
