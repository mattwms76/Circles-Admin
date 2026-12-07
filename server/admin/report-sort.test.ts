// Author: Grok
import { describe, expect, it } from "vitest";
import type { AdminReport } from "../../shared/admin";
import {
  matchesAssignment,
  reportContextForDetail,
  reportSlaState,
  sortReports,
} from "../../client/src/pages/admin/operations/report-sort";

function report(id: string, overrides: Partial<AdminReport>): AdminReport {
  return {
    id,
    postId: "p",
    subjectUserId: "u",
    subject: "s",
    reason: "r",
    details: "",
    priority: "low",
    status: "open",
    count: 1,
    createdAt: "2026-11-01T00:00:00.000Z",
    reviewer: "",
    note: "",
    ...overrides,
  };
}

const ids = (list: AdminReport[]) => list.map(r => r.id);

describe("report queue sort", () => {
  const reports = [
    report("1", {
      createdAt: "2026-11-03T00:00:00.000Z",
      priority: "low",
      count: 1,
    }),
    report("2", {
      createdAt: "2026-11-01T00:00:00.000Z",
      priority: "high",
      count: 2,
    }),
    report("3", {
      createdAt: "2026-11-02T00:00:00.000Z",
      priority: "medium",
      count: 9,
    }),
  ];

  it("keeps priority first by default, then oldest within a priority", () => {
    expect(ids(sortReports(reports, "priority"))).toEqual(["2", "3", "1"]);
  });

  it("orders oldest first, so what has waited longest rises to the top", () => {
    expect(ids(sortReports(reports, "oldest"))).toEqual(["2", "3", "1"]);
  });

  it("orders newest first", () => {
    expect(ids(sortReports(reports, "newest"))).toEqual(["1", "3", "2"]);
  });

  it("orders by how many times a report was filed", () => {
    expect(ids(sortReports(reports, "most-reported"))).toEqual(["3", "2", "1"]);
  });

  it("breaks ties by id so the order is stable across refreshes", () => {
    const tied = [report("9", { count: 4 }), report("4", { count: 4 })];
    expect(ids(sortReports(tied, "most-reported"))).toEqual(["4", "9"]);
  });

  it("does not mutate the input", () => {
    const copy = [...reports];
    sortReports(reports, "oldest");
    expect(reports).toEqual(copy);
  });
});

describe("assignment view filter", () => {
  const mine = { reviewer: "Ana" } as Pick<AdminReport, "reviewer">;
  const theirs = { reviewer: "Ben" } as Pick<AdminReport, "reviewer">;
  const free = { reviewer: "" } as Pick<AdminReport, "reviewer">;

  it("shows only the viewing operator's reports for mine", () => {
    expect(
      [mine, theirs, free].filter(r => matchesAssignment(r, "mine", "Ana"))
    ).toEqual([mine]);
  });

  it("shows only reports nobody holds for unassigned", () => {
    expect(
      [mine, theirs, free].filter(r =>
        matchesAssignment(r, "unassigned", "Ana")
      )
    ).toEqual([free]);
  });

  it("never matches an unassigned report to a blank viewer name as mine", () => {
    expect(matchesAssignment(free, "mine", "")).toBe(false);
  });

  it("leaves everything in for any assignee", () => {
    expect(
      [mine, theirs, free].every(r => matchesAssignment(r, "all", "Ana"))
    ).toBe(true);
  });
});

describe("report SLA aging and cross-report case context", () => {
  const baseTime = Date.parse("2026-11-10T00:00:00.000Z");

  it("flags open reports approaching (18h) and breaching (24h) SLA, and ignores closed reports", () => {
    const r = report("1", {
      createdAt: "2026-11-10T00:00:00.000Z",
      status: "open",
    });
    expect(reportSlaState(r, baseTime + 5 * 3_600_000).state).toBe("fresh");
    expect(reportSlaState(r, baseTime + 19 * 3_600_000)).toEqual({
      state: "approaching-sla",
      hoursOpen: 19,
      label: "Approaching SLA (19h)",
    });
    expect(reportSlaState(r, baseTime + 26 * 3_600_000)).toEqual({
      state: "breached-sla",
      hoursOpen: 26,
      label: "SLA breached (26h)",
    });
    expect(
      reportSlaState({ ...r, status: "resolved" }, baseTime + 50 * 3_600_000)
        .state
    ).toBe("closed");
  });

  it("summarizes other reports on the same post and subject account for the detail drawer", () => {
    const r1 = report("1", {
      postId: "p10",
      subjectUserId: "u5",
      subject: "Alex",
      status: "open",
    });
    const r2 = report("2", {
      postId: "p10",
      subjectUserId: "u5",
      subject: "Alex",
      status: "reviewing",
    });
    const r3 = report("3", {
      postId: "p99",
      subjectUserId: "u5",
      subject: "Alex",
      status: "resolved",
    });
    const r4 = report("4", {
      postId: "p88",
      subjectUserId: "u9",
      subject: "Other",
      status: "open",
    });

    const ctx = reportContextForDetail(r1, [r1, r2, r3, r4]);
    expect(ctx.samePostReports.map(x => x.id)).toEqual(["2"]);
    expect(ctx.openOnPost).toBe(1);
    expect(ctx.sameSubjectReports.map(x => x.id).sort()).toEqual(["2", "3"]);
    expect(ctx.priorResolvedOnSubject).toBe(1);
  });
});
