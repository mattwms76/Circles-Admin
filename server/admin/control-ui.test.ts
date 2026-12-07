// Author: Grok
import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Dashboard from "../../client/src/pages/admin/Dashboard";
import Operations from "../../client/src/pages/admin/Operations";
import { applyDemoAction, createDemo } from "../../client/src/admin/demo";

function renderOperations(
  page: "team" | "audit" | "settings",
  data = createDemo()
) {
  return renderToStaticMarkup(
    createElement(Operations, {
      page,
      data,
      search: "",
      onAction: async () => {},
      refresh: async () => {},
    })
  );
}

describe("scoped control page behavior", () => {
  it("keeps raw audit pages private from live analysts without a fake empty result", () => {
    const data = createDemo();
    data.connection.mode = "live";
    data.actor.role = "analyst";

    const html = renderOperations("audit", data);
    expect(html).toContain(
      "Raw audit entries can identify operators and targets"
    );
    expect(html).toContain("no raw audit page was requested");
    expect(html).not.toContain("Search audit actor, action, target, or note");
    expect(html).not.toContain("No audit entries match");
    expect(html).not.toContain("Export loaded page CSV");
  });

  it("keeps the live operator directory owner/admin-only without a fake empty result", () => {
    const data = createDemo();
    data.connection.mode = "live";
    data.actor.role = "moderator";

    const html = renderOperations("team", data);
    expect(html).toContain(
      "The live operator directory is available only to owner and admin roles"
    );
    expect(html).toContain("No operator records were requested");
    expect(html).not.toContain("No operators match");
  });

  it("protects the current operator by OpenID even when its source ID differs", () => {
    const data = createDemo();
    data.actor.id = "unrelated-session-id";
    data.actor.openId = "demo-alex";

    const html = renderOperations("team", data);
    const alexStart = html.indexOf("Alex Morgan");
    const alexEnd = html.indexOf("</tr>", alexStart);
    expect(html.slice(alexStart, alexEnd)).toContain('disabled=""');
  });

  it("uses the fresh liveNow lease rather than legacy stream status on the overview", () => {
    const data = createDemo();
    data.streams[0] = { ...data.streams[0], status: "ended", liveNow: true };
    data.streams[1] = { ...data.streams[1], status: "live", liveNow: false };

    vi.stubGlobal("location", new URL("https://admin.example.test/"));
    try {
      const html = renderToStaticMarkup(createElement(Dashboard, { data }));
      const liveStat = html.slice(
        html.indexOf("Live right now"),
        html.indexOf("Live right now") + 250
      );
      expect(liveStat).toContain("<strong>1</strong>");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("does not render empty source metrics, analytics export, or legacy report controls for a live private projection", () => {
    const data = createDemo();
    data.connection = {
      mode: "live",
      ready: true,
      writesReady: true,
      message: "Admin-local control plane only.",
    };
    data.analytics = [];
    data.totals = null;
    data.source = {
      status: "unavailable",
      projection: "private-projection",
      readReady: false,
      writesReady: false,
      message: "Source records are intentionally outside this snapshot.",
      workspacePath: "/data",
    };

    vi.stubGlobal("location", new URL("https://admin.example.test/"));
    try {
      const dashboard = renderToStaticMarkup(
        createElement(Dashboard, { data, analyticsOnly: true })
      );
      const reports = renderToStaticMarkup(
        createElement(Operations, {
          page: "reports",
          data,
          search: "",
          onAction: async () => {},
          refresh: async () => {},
        })
      );

      expect(dashboard).toContain("Community analytics");
      expect(dashboard).toContain("retained measurements");
      expect(dashboard).toContain("Open Mobile data workspace");
      expect(dashboard).not.toContain("Platform safety reports");
      expect(dashboard).not.toContain("Export report");
      expect(dashboard).not.toContain("No activity in this date range");
      expect(reports).toContain("Use the Mobile data workspace");
      expect(reports).toContain("moderation.resolve");
      expect(reports).not.toContain("Mark reviewing");
      expect(reports).not.toContain("Remove and resolve");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("edits only the demo threshold and labels human-review-only source semantics", () => {
    const data = createDemo();
    const next = applyDemoAction(data, {
      type: "settings.update",
      value: { ...data.settings, reportThreshold: 99 },
      note: "Update the source-free demo threshold",
    });

    expect(next.settings.reportThreshold).toBe(99);
    expect(data.settings.reportThreshold).toBe(5);
    expect(next.reports).toEqual(data.reports);
    expect(next.posts).toEqual(data.posts);
    expect(next.users).toEqual(data.users);
    const html = renderOperations("settings", next);
    expect(html).toContain(
      "Demo threshold changes do not apply to source reports"
    );
    expect(html).toContain("human review only");
    expect(html).toContain("No automatic removal");
    expect(html).toContain('aria-readonly="false"');
    expect(html).not.toContain("Report threshold is not implemented");
  });

  it.each([0, 101, 1.5, Number.NaN, Infinity])(
    "rejects the invalid demo threshold %s without changing source-free data",
    reportThreshold => {
      const data = createDemo();
      expect(() =>
        applyDemoAction(data, {
          type: "settings.update",
          value: { ...data.settings, reportThreshold },
          note: "Validate the source-free demo threshold",
        })
      ).toThrow("Report threshold must be an integer between 1 and 100");
      expect(data.settings.reportThreshold).toBe(5);
    }
  );
});

describe("report queue staleness", () => {
  it("flags reports that have been open for three days or more", () => {
    const data = createDemo();
    const now = Date.now();
    const openReport = data.reports.find(report =>
      ["open", "reviewing"].includes(report.status)
    );
    expect(openReport).toBeTruthy();
    openReport!.createdAt = new Date(now - 6 * 86_400_000).toISOString();

    vi.stubGlobal("location", new URL("https://admin.example.test/"));
    try {
      const html = renderToStaticMarkup(createElement(Dashboard, { data }));
      // The queue itself carries the age, and the panel summary calls it out so
      // a rotting queue cannot hide behind a healthy-looking count.
      expect(html).toContain("6 days");
      expect(html).toContain("Needs attention");
      expect(html).toContain("1 waiting three days or more");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
