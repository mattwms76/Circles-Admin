// Author: Grok
import { describe, expect, it } from "vitest";
import { createDemo } from "@/admin/demo";
import type { AdminReport } from "@shared/admin";
import {
  orderOverviewReports,
  overviewAttention,
  overviewReportAgeDays,
  overviewReportLink,
} from "./overview-attention";

const NOW = Date.parse("2026-12-05T12:00:00Z");
function report(
  id: string,
  priority: AdminReport["priority"],
  createdAt: string,
  status: AdminReport["status"] = "open"
): AdminReport {
  return {
    id,
    priority,
    createdAt,
    status,
    postId: "synthetic-post",
    subjectUserId: "synthetic-subject",
    subject: "Synthetic subject",
    reason: "Synthetic report",
    details: "",
    count: 1,
    reviewer: "",
    note: "",
  };
}

describe("Overview attention contract", () => {
  it("orders highest priority, oldest age, and exact ID deterministically without mutation", () => {
    const reports = [
      report("low-old", "low", "2026-11-01T12:00:00Z"),
      report("high-z", "high", "2026-12-01T12:00:00Z"),
      report("high-new", "high", "2026-12-05T12:00:00Z"),
      report("medium-old", "medium", "2026-11-02T12:00:00Z"),
      report("high-a", "high", "2026-12-01T12:00:00Z"),
      report("high-unknown", "high", "not-a-date"),
    ];
    const original = reports.map(row => row.id);
    const expected = [
      "high-a",
      "high-z",
      "high-new",
      "high-unknown",
      "medium-old",
      "low-old",
    ];
    expect(orderOverviewReports(reports).map(row => row.id)).toEqual(expected);
    expect(
      orderOverviewReports([...reports].reverse()).map(row => row.id)
    ).toEqual(expected);
    expect(reports.map(row => row.id)).toEqual(original);
  });

  it("bounds the visible list but counts aging across all unresolved demo records", () => {
    const data = createDemo();
    data.reports = [
      report("closed", "high", "2026-11-01T12:00:00Z", "resolved"),
      report("dismissed", "high", "2026-11-01T12:00:00Z", "dismissed"),
      report("low", "low", "2026-11-01T12:00:00Z"),
      report("high", "high", "2026-12-04T12:00:00Z", "reviewing"),
      report("medium", "medium", "2026-12-02T12:00:00Z"),
      report("another-low", "low", "2026-12-01T12:00:00Z"),
    ];
    const attention = overviewAttention(data, NOW, 2);
    expect(attention.status).toBe("available");
    if (!("reports" in attention)) throw new Error("Expected a demo queue");
    expect(attention.reports.map(row => row.id)).toEqual(["high", "medium"]);
    expect(attention.total).toBe(4);
    expect(attention.agingCount).toBe(3);
  });

  it("distinguishes a loaded empty demo queue from an unloaded one", () => {
    const data = createDemo();
    data.reports = [];
    expect(overviewAttention(data, NOW)).toEqual({
      status: "empty",
      reports: [],
      total: 0,
      agingCount: 0,
    });
    data.connection.ready = false;
    data.connection.message = "Synthetic queue failed to load.";
    expect(overviewAttention(data, NOW)).toEqual({
      status: "not-loaded",
      message: "Synthetic queue failed to load.",
    });
  });

  it.each(["owner", "admin", "moderator", "analyst"] as const)(
    "never derives a source queue from a %s live summary, including legacy-shaped rows",
    role => {
      const data = createDemo();
      data.actor.role = role;
      data.connection.mode = "live";
      const attention = overviewAttention(data, NOW);
      expect(attention.status).toBe("unavailable");
      expect("reports" in attention).toBe(false);
      data.totals = null;
      data.reports = [];
      data.connection.ready = false;
      expect(overviewAttention(data, NOW).status).toBe("unavailable");
    }
  );

  it("does not guess an unknown age and clamps future timestamps to today", () => {
    expect(overviewReportAgeDays({ createdAt: "unknown" }, NOW)).toBeNull();
    expect(
      overviewReportAgeDays({ createdAt: "2026-12-06T12:00:00Z" }, NOW)
    ).toBe(0);
    expect(
      overviewReportAgeDays({ createdAt: "2026-12-02T12:00:00Z" }, NOW)
    ).toBe(3);
  });

  it("encodes an exact report ID without inventing a source scope", () => {
    const id = "report /?&+#123";
    const link = overviewReportLink({ id });
    expect(link.startsWith("/reports?record=")).toBe(true);
    expect(new URL(link, "http://localhost").searchParams.get("record")).toBe(
      id
    );
    expect(new URL(link, "http://localhost").searchParams.has("scope")).toBe(
      false
    );
  });
});
