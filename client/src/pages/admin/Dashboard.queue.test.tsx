// Author: Grok
import * as React from "react";
import { render, screen, within, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createDemo } from "@/admin/demo";
import { api } from "@/admin/useAdmin";
import Dashboard from "./Dashboard";

// Synthetic presentation checks only: no API, customer records, or real layout.
vi.mock("@/admin/useAdmin", () => ({
  api: vi.fn(async () => null),
  AdminApiError: class extends Error {
    status = 0;
  },
}));
vi.mock("recharts", () => {
  const svg = ({ children }: { children?: React.ReactNode }) => (
    <svg>{children}</svg>
  );
  const axis = ({ tick }: { tick?: { fill?: string } }) => (
    <g data-testid="chart-axis" data-tick-fill={tick?.fill} />
  );
  return {
    ResponsiveContainer: ({ children }: { children?: React.ReactNode }) => (
      <div>{children}</div>
    ),
    AreaChart: svg,
    BarChart: svg,
    XAxis: axis,
    YAxis: axis,
    CartesianGrid: ({ stroke }: { stroke?: string }) => (
      <g data-testid="chart-grid" stroke={stroke} />
    ),
    Area: ({ stroke }: { stroke?: string }) => (
      <g data-testid="chart-area" stroke={stroke} />
    ),
    Bar: ({ fill }: { fill?: string }) => (
      <g data-testid="chart-bar" fill={fill} />
    ),
    Tooltip: ({ contentStyle }: { contentStyle?: React.CSSProperties }) => (
      <g
        data-testid="chart-tooltip"
        data-background={contentStyle?.backgroundColor}
        data-color={contentStyle?.color}
        data-border={contentStyle?.border}
      />
    ),
  };
});

function attentionPanel() {
  return screen.getByRole("region", { name: "Needs attention" });
}

describe("Dashboard moderation-first queue", () => {
  it("shows ordered exact-record review links before metrics, with full charts in Analytics only", () => {
    const data = createDemo();
    const now = Date.now();
    const base = data.reports[0];
    data.reports = [
      {
        ...base,
        id: "low-old",
        priority: "low",
        createdAt: new Date(now - 10 * 86_400_000).toISOString(),
      },
      {
        ...base,
        id: "high-new",
        priority: "high",
        createdAt: new Date(now - 86_400_000).toISOString(),
      },
      {
        ...base,
        id: "high-old",
        priority: "high",
        createdAt: new Date(now - 4 * 86_400_000).toISOString(),
      },
    ];
    const { container } = render(<Dashboard data={data} />);
    const panel = attentionPanel();
    const links = within(panel).getAllByRole("link", {
      name: /^Review report/,
    });
    expect(links.map(link => link.getAttribute("href"))).toEqual([
      "/reports?record=high-old",
      "/reports?record=high-new",
      "/reports?record=low-old",
    ]);
    expect(panel.textContent).toContain("2 waiting three days or more");
    expect(panel.textContent).toContain("4 days open · aging");
    const metrics = container.querySelector(".metric-grid")!;
    expect(
      panel.compareDocumentPosition(metrics) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(screen.queryByRole("img", { name: /per day/ })).toBeNull();
    expect(
      screen
        .getByRole("link", { name: "Open full analytics" })
        .getAttribute("href")
    ).toBe("/analytics");
    expect(
      screen.getByText("View community activity chart data as a table")
    ).not.toBeNull();
  });

  it("uses a scoped entry rather than claiming an empty queue for a live admin-local summary", async () => {
    const data = createDemo();
    data.connection.mode = "live";
    data.actor.role = "analyst";
    data.totals = null;
    // Retained sample rows must not leak into a live queue even in an invalid payload.
    render(<Dashboard data={data} />);
    const panel = attentionPanel();
    expect(panel.textContent).toContain("Queue unavailable.");
    expect(panel.textContent).toContain("authorized circle");
    expect(
      within(panel)
        .getByRole("link", { name: "Open scoped Reports" })
        .getAttribute("href")
    ).toBe("/reports");
    expect(
      within(panel).queryByRole("link", { name: /^Review report/ })
    ).toBeNull();
    expect(screen.queryByText("Your queue is clear.")).toBeNull();
    expect(screen.queryByText("Total users")).toBeNull();
    await waitFor(() => expect(api).toHaveBeenCalled());
  });

  it("distinguishes no unresolved demo records from a failed or unloaded demo queue", () => {
    const data = createDemo();
    data.reports = [];
    const { rerender } = render(<Dashboard data={data} />);
    expect(attentionPanel().textContent).toContain(
      "No unresolved reports in this demo workspace."
    );
    data.connection.ready = false;
    data.connection.message = "Synthetic queue request failed.";
    rerender(<Dashboard data={{ ...data }} />);
    expect(attentionPanel().textContent).toContain("Queue not loaded.");
    expect(attentionPanel().textContent).toContain(
      "Synthetic queue request failed."
    );
    expect(screen.queryByText("Your queue is clear.")).toBeNull();
  });

  it("preserves full Analytics charts, accessible tables, and theme token colors", () => {
    const data = createDemo();
    render(<Dashboard data={data} analyticsOnly />);
    expect(
      screen.queryByRole("region", { name: "Needs attention" })
    ).toBeNull();
    expect(screen.getAllByRole("img", { name: /per day/ })).toHaveLength(2);
    expect(
      screen.getByText("View member records chart data as a table")
    ).not.toBeNull();
    expect(
      screen.getByText("View report records chart data as a table")
    ).not.toBeNull();
    for (const axis of screen.getAllByTestId("chart-axis")) {
      expect(axis.getAttribute("data-tick-fill")).toBe("var(--chart-text)");
    }
    for (const grid of screen.getAllByTestId("chart-grid")) {
      expect(grid.getAttribute("stroke")).toBe("var(--chart-grid)");
    }
    for (const tooltip of screen.getAllByTestId("chart-tooltip")) {
      expect(tooltip.getAttribute("data-background")).toBe(
        "var(--chart-tooltip-bg)"
      );
      expect(tooltip.getAttribute("data-color")).toBe("var(--chart-text)");
      expect(tooltip.getAttribute("data-border")).toBe(
        "1px solid var(--border)"
      );
    }
    expect(screen.getByTestId("chart-area").getAttribute("stroke")).toBe(
      "var(--chart-coral)"
    );
    expect(screen.getByTestId("chart-bar").getAttribute("fill")).toBe(
      "var(--chart-sand)"
    );
  });
});

describe("Dashboard queue availability edge cases", () => {
  it("shows an unknown age explicitly rather than inventing an aging signal", () => {
    const data = createDemo();
    data.reports = [{ ...data.reports[0], createdAt: "unknown" }];
    render(<Dashboard data={data} />);
    expect(attentionPanel().textContent).toContain("Age unavailable");
    expect(attentionPanel().textContent).toContain(
      "0 waiting three days or more"
    );
  });

  it("retains the attention availability explanation when demo totals are not loaded", () => {
    const data = createDemo();
    data.totals = null;
    data.connection.ready = false;
    data.connection.message = "Synthetic queue not loaded.";
    render(<Dashboard data={data} />);
    expect(attentionPanel().textContent).toContain("Queue not loaded.");
    expect(
      screen.getByText("Summary metrics are unavailable, not zero.")
    ).not.toBeNull();
    expect(screen.queryByText("Your queue is clear.")).toBeNull();
  });
});
