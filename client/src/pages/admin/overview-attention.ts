// Author: Grok
import type { AdminReport, AdminSnapshot } from "@shared/admin";

export type OverviewAttention =
  | { status: "unavailable" | "not-loaded"; message: string }
  | {
      status: "available" | "empty";
      reports: AdminReport[];
      total: number;
      agingCount: number;
    };

const PRIORITY_RANK: Record<AdminReport["priority"], number> = {
  high: 0,
  medium: 1,
  low: 2,
};

export function overviewReportAgeDays(
  report: Pick<AdminReport, "createdAt">,
  now: number
): number | null {
  const created = Date.parse(report.createdAt);
  if (!Number.isFinite(created)) return null;
  return Math.max(0, Math.floor((now - created) / 86_400_000));
}

/** Priority first, oldest within priority, exact ID last; never mutate the snapshot. */
export function orderOverviewReports(
  reports: readonly AdminReport[]
): AdminReport[] {
  const createdTime = (report: AdminReport) => {
    const time = Date.parse(report.createdAt);
    return Number.isFinite(time) ? time : Number.POSITIVE_INFINITY;
  };
  return [...reports].sort((a, b) => {
    const priority = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
    if (priority) return priority;
    const aTime = createdTime(a);
    const bTime = createdTime(b);
    if (aTime !== bTime) return aTime < bTime ? -1 : 1;
    return a.id === b.id ? 0 : a.id < b.id ? -1 : 1;
  });
}

/**
 * Current live summaries do not authorize any source report rows, even if an old
 * or synthetic snapshot carries them. Only isolated, ready demo records can be
 * summarized here. Native live queues require a separately authorized circle.
 */
export function overviewAttention(
  data: AdminSnapshot,
  now: number,
  limit = 3
): OverviewAttention {
  if (data.connection.mode === "live") {
    return {
      status: "unavailable",
      message:
        "Source reports are unavailable in this admin-local summary. Open Reports and select an authorized circle; an unavailable queue is not an empty queue.",
    };
  }
  if (!data.connection.ready) {
    return {
      status: "not-loaded",
      message:
        data.connection.message ||
        "The demo queue is not loaded. Its absence does not mean there is no work.",
    };
  }
  const unresolved = orderOverviewReports(
    data.reports.filter(
      report => report.status === "open" || report.status === "reviewing"
    )
  );
  return {
    status: unresolved.length ? "available" : "empty",
    reports: unresolved.slice(0, Math.max(0, limit)),
    total: unresolved.length,
    agingCount: unresolved.filter(report => {
      const age = overviewReportAgeDays(report, now);
      return age !== null && age >= 3;
    }).length,
  };
}

export function overviewReportLink(report: Pick<AdminReport, "id">): string {
  return `/reports?record=${encodeURIComponent(report.id)}`;
}
