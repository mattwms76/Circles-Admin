import type { AdminReport } from "@shared/admin";

/**
 * Queue sort orders. Priority remains the default, so an operator who never touches the control
 * sees the queue exactly as before. The others answer the questions a moderator asks: what has
 * waited longest, and what is being reported most.
 */
export const REPORT_SORTS = [
  "priority",
  "oldest",
  "newest",
  "most-reported",
] as const;
export type ReportSort = (typeof REPORT_SORTS)[number];

export const REPORT_SORT_LABELS: Record<ReportSort, string> = {
  priority: "Priority",
  oldest: "Oldest first",
  newest: "Newest first",
  "most-reported": "Most reported",
};

const PRIORITY_RANK: Record<AdminReport["priority"], number> = {
  high: 0,
  medium: 1,
  low: 2,
};

function createdTime(report: AdminReport): number {
  const time = Date.parse(report.createdAt);
  return Number.isNaN(time) ? 0 : time;
}

/**
 * Returns a new array in the requested order. Ties are broken by id so the order is stable across
 * renders, which keeps keyboard focus from jumping when the data refreshes.
 */
export function sortReports(
  reports: readonly AdminReport[],
  sort: ReportSort
): AdminReport[] {
  const byId = (a: AdminReport, b: AdminReport) => Number(a.id) - Number(b.id);
  const copy = [...reports];
  switch (sort) {
    case "oldest":
      return copy.sort((a, b) => createdTime(a) - createdTime(b) || byId(a, b));
    case "newest":
      return copy.sort((a, b) => createdTime(b) - createdTime(a) || byId(b, a));
    case "most-reported":
      return copy.sort((a, b) => b.count - a.count || byId(a, b));
    case "priority":
    default:
      return copy.sort(
        (a, b) =>
          PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] ||
          createdTime(a) - createdTime(b) ||
          byId(a, b)
      );
  }
}
