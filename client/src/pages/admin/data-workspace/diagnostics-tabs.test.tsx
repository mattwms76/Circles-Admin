// Author: Grok
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { createDemo } from "@/admin/demo";
import type { SourceParityStatus } from "@shared/parity";
import { WorkspaceDiagnosticsTabs } from "./diagnostics-tabs";

// These child seams isolate filter semantics; they do not certify live reads.
vi.mock("@/admin/AppParityPanel", () => ({
  AppParityPanel: () => <section aria-label="App parity panel" />,
}));
vi.mock("@/admin/SchemaDriftPanel", () => ({
  default: () => <section aria-label="Schema drift panel" />,
}));
vi.mock("@/admin/SavedViewsPanel", () => ({
  default: () => <section aria-label="Saved views panel" />,
}));

function setup() {
  const schema: SourceParityStatus = {
    schema: "circles_app",
    projectRef: "synthetic-only",
    checkedAt: null,
    capturedAt: "2026-12-05",
    source: "captured",
    ready: false,
    sourceWritesReady: false,
    issues: [],
    policies: {} as SourceParityStatus["policies"],
    tableCount: 27,
  };
  render(
    <WorkspaceDiagnosticsTabs
      data={createDemo()}
      schema={schema}
      sourceAvailability={{
        schemaState: "ready",
        source: schema.source,
        ready: schema.ready,
        loadPending: false,
      }}
      selectedTable="users"
      query=""
      scope=""
      limit={25}
      onLoadSavedView={vi.fn().mockResolvedValue(undefined)}
    />
  );
  return userEvent.setup();
}

async function open(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByText("Source diagnostics and saved views"));
}

describe("diagnostic panel filters", () => {
  it("uses a labeled native button group, with all panels initially pressed", async () => {
    const user = setup();
    await open(user);
    const group = screen.getByRole("group", { name: "Diagnostic sections" });
    expect(group.querySelectorAll("button")).toHaveLength(4);
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryByRole("tab")).toBeNull();
    expect(
      screen
        .getByRole("button", { name: "All panels" })
        .getAttribute("aria-pressed")
    ).toBe("true");
    expect(screen.getAllByRole("region")).toHaveLength(3);
  });

  it("supports ordinary Tab, Space and Enter without incomplete tab semantics", async () => {
    const user = setup();
    await open(user);
    const all = screen.getByRole("button", { name: "All panels" });
    all.focus();
    await user.tab();
    const parity = screen.getByRole("button", { name: "App parity" });
    expect(document.activeElement).toBe(parity);
    await user.keyboard(" ");
    expect(parity.getAttribute("aria-pressed")).toBe("true");
    expect(all.getAttribute("aria-pressed")).toBe("false");
    expect(screen.getAllByRole("region")).toHaveLength(1);
    expect(
      screen.getByRole("region", { name: "App parity panel" })
    ).not.toBeNull();
    await user.tab();
    const drift = screen.getByRole("button", { name: "Schema drift" });
    expect(document.activeElement).toBe(drift);
    await user.keyboard("{Enter}");
    expect(drift.getAttribute("aria-pressed")).toBe("true");
    expect(
      screen.getByRole("region", { name: "Schema drift panel" })
    ).not.toBeNull();
    await user.tab();
    await user.keyboard("{Enter}");
    expect(
      screen.getByRole("region", { name: "Saved views panel" })
    ).not.toBeNull();
  });

  it("restores all panels with exactly one pressed filter and retains the native disclosure", async () => {
    const user = setup();
    await open(user);
    await user.click(screen.getByRole("button", { name: "Saved views" }));
    expect(
      screen.queryByRole("region", { name: "Schema drift panel" })
    ).toBeNull();
    await user.click(screen.getByRole("button", { name: "All panels" }));
    expect(screen.getAllByRole("region")).toHaveLength(3);
    expect(
      screen
        .getAllByRole("button")
        .filter(button => button.getAttribute("aria-pressed") === "true")
    ).toHaveLength(1);
    const summary = screen.getByText("Source diagnostics and saved views");
    summary.focus();
    expect(document.activeElement).toBe(summary);
    expect(summary.tagName).toBe("SUMMARY");
    // jsdom does not implement summary's native Enter/Space default action.
    await user.click(summary);
    expect(summary.closest("details")?.open).toBe(false);
  });
});
