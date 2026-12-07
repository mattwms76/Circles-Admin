// Author: Grok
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

export const ASSIGNMENT_FILTERS = ["all", "mine", "unassigned"] as const;
export type AssignmentFilter = (typeof ASSIGNMENT_FILTERS)[number];

export const ASSIGNMENT_FILTER_LABELS: Record<AssignmentFilter, string> = {
  all: "Any assignee",
  mine: "Assigned to me",
  unassigned: "Unassigned",
};

/**
 * Narrows the queue to the reports the viewing operator holds, or to reports nobody holds. A
 * reviewer is stored as the operator's display name, so matching is on that name. This is a view
 * filter only: it never widens what the operator may act on.
 */
export function matchesAssignment(
  report: Pick<AdminReport, "reviewer">,
  filter: AssignmentFilter,
  actorName: string
): boolean {
  const reviewer = report.reviewer.trim();
  if (filter === "mine") return reviewer !== "" && reviewer === actorName;
  if (filter === "unassigned") return reviewer === "";
  return true;
}

export const REPORT_SLA_APPROACHING_HOURS = 18;
export const REPORT_SLA_BREACH_HOURS = 24;

export type ReportSlaState = {
  state: "closed" | "fresh" | "approaching-sla" | "breached-sla";
  hoursOpen: number;
  label: string;
};

/**
 * Evaluates a report against the 24-hour review SLA. Closed reports (resolved or dismissed)
 * never trigger an SLA warning; open and reviewing reports warn at 18h and breach at 24h.
 */
export function reportSlaState(
  report: Pick<AdminReport, "createdAt" | "status">,
  now: number
): ReportSlaState {
  if (report.status === "resolved" || report.status === "dismissed") {
    return { state: "closed", hoursOpen: 0, label: "" };
  }
  const time = Date.parse(report.createdAt);
  if (Number.isNaN(time)) return { state: "fresh", hoursOpen: 0, label: "" };
  const hoursOpen = Math.max(0, Math.floor((now - time) / 3_600_000));
  if (hoursOpen >= REPORT_SLA_BREACH_HOURS) {
    return {
      state: "breached-sla",
      hoursOpen,
      label: `SLA breached (${hoursOpen}h)`,
    };
  }
  if (hoursOpen >= REPORT_SLA_APPROACHING_HOURS) {
    return {
      state: "approaching-sla",
      hoursOpen,
      label: `Approaching SLA (${hoursOpen}h)`,
    };
  }
  return { state: "fresh", hoursOpen, label: "" };
}

export type ReportCaseContext = {
  samePostReports: AdminReport[];
  sameSubjectReports: AdminReport[];
  openOnPost: number;
  priorResolvedOnSubject: number;
};

/**
 * Cross-report context for the detail drawer: other reports on the same post and other reports
 * involving the same subject account, ordered newest first.
 */
export function reportContextForDetail(
  detail: AdminReport,
  allReports: readonly AdminReport[]
): ReportCaseContext {
  const samePostReports = allReports
    .filter(
      candidate =>
        candidate.id !== detail.id &&
        Boolean(detail.postId) &&
        candidate.postId === detail.postId
    )
    .sort((a, b) => createdTime(b) - createdTime(a));
  const sameSubjectReports = allReports
    .filter(
      candidate =>
        candidate.id !== detail.id &&
        ((Boolean(detail.subjectUserId) &&
          candidate.subjectUserId === detail.subjectUserId) ||
          candidate.subject === detail.subject)
    )
    .sort((a, b) => createdTime(b) - createdTime(a));
  const openOnPost = samePostReports.filter(
    candidate => candidate.status === "open" || candidate.status === "reviewing"
  ).length;
  const priorResolvedOnSubject = sameSubjectReports.filter(
    candidate => candidate.status === "resolved"
  ).length;
  return {
    samePostReports,
    sameSubjectReports,
    openOnPost,
    priorResolvedOnSubject,
  };
}
