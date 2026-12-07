// Author: Grok
import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import {
  RETAINED_METRIC_KEYS,
  parseRetainedMetricsProjection,
  parseRetainedMetricsWindow,
  retainedMetricsBuckets,
  unavailableRetainedMetrics,
  type RetainedMetrics,
} from "@shared/retained-metrics";
import {
  RetainedMetricsPanel,
  type RetainedMetricsLoader,
} from "./RetainedMetricsPanel";
import Dashboard from "./Dashboard";
import { createDemo } from "@/admin/demo";
import { retainedMetricsCsv } from "@/admin/retained-metrics-csv";

function measured(window: { from: string; to: string }): RetainedMetrics {
  const interval = parseRetainedMetricsWindow(window);
  return parseRetainedMetricsProjection(
    {
      schemaVersion: 1,
      generatedAt: "2026-12-05T13:00:00.000Z",
      from: interval.from,
      to: interval.to,
      operatorRole: "analyst",
      ageBand: "adult",
      metrics: Object.fromEntries(RETAINED_METRIC_KEYS.map(key => [key, 0])),
      buckets: retainedMetricsBuckets(interval).map(b => ({
        ...b,
        publicCircles: 0,
        publicPosts: 0,
      })),
    },
    interval
  );
}
const loader = (): RetainedMetricsLoader =>
  vi.fn(async window => measured(window));
describe("retained metrics rendered panel and export (mock transport)", () => {
  it("shows not-integrated distinctly and never auto-requests or invents totals", () => {
    render(<RetainedMetricsPanel />);
    expect(screen.getByRole("status").textContent).toContain(
      "No source measurement was requested"
    );
    expect(
      screen
        .getByRole("button", { name: "Export retained metrics CSV" })
        .hasAttribute("disabled")
    ).toBe(true);
    expect(screen.queryByText("Signed-in users")).toBeNull();
  });
  it("renders successful zero, fixed definitions, UTC scope and actual CSV rows", async () => {
    const load = loader();
    const onExport = vi.fn();
    render(<RetainedMetricsPanel load={load} onExport={onExport} />);
    await screen.findByText("Public posts retained");
    expect(screen.getByText(/Generated at:/).textContent).toContain(
      "2026-12-05T13:00:00.000Z"
    );
    expect(screen.getByText(/Generated at:/).textContent).toContain("analyst");
    expect(screen.getAllByText("0").length).toBeGreaterThan(1);
    fireEvent.click(
      screen.getByRole("button", { name: "Export retained metrics CSV" })
    );
    expect(onExport).toHaveBeenCalledOnce();
    const csv = retainedMetricsCsv(onExport.mock.calls[0]![0]);
    expect(csv).toContain('"publicPosts","measured","0"');
    expect(csv).toContain('"retained-created"');
    expect(csv).toContain('"UTC"');
    expect(csv.split("\r\n")).toHaveLength(71); // header + 9 totals + 60 bucket records + terminal newline
    expect(csv).not.toContain("sessionFingerprint");
    expect(csv).not.toContain("authorId");
  });
  it("keeps unavailable cells blank in CSV, never fake zero", async () => {
    const load = vi.fn(async window =>
      unavailableRetainedMetrics(
        parseRetainedMetricsWindow(window),
        "capability"
      )
    );
    render(<RetainedMetricsPanel load={load} />);
    await screen.findByText(/Some or all measurements/);
    expect(screen.getAllByText("Unavailable").length).toBeGreaterThan(1);
    expect(
      screen
        .getByRole("button", { name: "Export retained metrics CSV" })
        .hasAttribute("disabled")
    ).toBe(true);
    const csv = retainedMetricsCsv(await load.mock.results[0]!.value);
    expect(csv).toContain('"publicPosts","unavailable",""');
    expect(csv).not.toContain('"measured","0"');
  });
  it("hides stale results immediately on range changes and ignores a superseded completion", async () => {
    const pending: {
      window: { from: string; to: string };
      resolve: (value: unknown) => void;
    }[] = [];
    const load: RetainedMetricsLoader = window =>
      new Promise(resolve => pending.push({ window, resolve }));
    render(<RetainedMetricsPanel load={load} />);
    fireEvent.change(screen.getByLabelText("Retained metrics UTC range"), {
      target: { value: "7" },
    });
    expect(pending).toHaveLength(2);
    pending[0]!.resolve(measured(pending[0]!.window));
    await waitFor(() =>
      expect(screen.queryByText("Public posts retained")).toBeNull()
    );
    pending[1]!.resolve(measured(pending[1]!.window));
    await screen.findByText("Public posts retained");
    expect(
      screen.getByText(/UTC retained-created daily buckets/).textContent
    ).toContain("(7)");
  });
  it("removes old loader/account measurements before next loader resolves", async () => {
    const first = loader();
    const view = render(<RetainedMetricsPanel load={first} />);
    await screen.findByText("Public posts retained");
    const second: RetainedMetricsLoader = () => new Promise(() => undefined);
    view.rerender(<RetainedMetricsPanel load={second} />);
    expect(screen.queryByText("Public posts retained")).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("Loading");
  });
  it("renders errors with refresh, rejecting private DTO additions", async () => {
    const load = vi.fn(async window => ({ ...measured(window), users: 42 }));
    render(<RetainedMetricsPanel load={load} />);
    await screen.findByRole("alert");
    expect(screen.queryByText("42")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Refresh retained metrics" })
    );
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  });
  it("integrates into private live Dashboard but requires parent account/session epoch", async () => {
    const data = createDemo();
    data.connection.mode = "live";
    data.totals = null;
    data.analytics = [];
    data.source = {
      status: "unavailable",
      projection: "private-projection",
      readReady: false,
      writesReady: false,
      message: "Outside snapshot",
      workspacePath: "/data",
    };
    const load = loader();
    const view = render(<Dashboard data={data} retainedMetricsLoader={load} />);
    expect(screen.getByText("Public-directory retained metrics")).toBeTruthy();
    expect(load).not.toHaveBeenCalled();
    view.rerender(
      <Dashboard
        data={data}
        retainedMetricsLoader={load}
        retainedMetricsAccountKey="fixture-session-epoch-1"
      />
    );
    await screen.findByText("Public posts retained");
    expect(screen.queryByText("Signed-in users")).toBeNull();
  });
});
