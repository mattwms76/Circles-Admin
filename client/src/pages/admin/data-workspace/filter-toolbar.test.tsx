// Author: Grok
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from "./model";
import {
  WorkspaceFilterToolbar,
  type WorkspaceFilterToolbarProps,
} from "./filter-toolbar";

function props(
  overrides: Partial<WorkspaceFilterToolbarProps> = {}
): WorkspaceFilterToolbarProps {
  return {
    domain: undefined,
    selectedTable: "users",
    isAggregate: false,
    query: "",
    onQueryChange: vi.fn(),
    limit: DEFAULT_PAGE_SIZE,
    onLimitChange: vi.fn(),
    scope: "",
    loading: false,
    readDisabledReason: undefined,
    onBrowse: vi.fn(),
    onReset: vi.fn(),
    exportRows: [],
    exportDisabled: true,
    ...overrides,
  };
}

describe("workspace filter toolbar", () => {
  it("loads, edits the query and clamps the row limit", async () => {
    const p = props();
    render(<WorkspaceFilterToolbar {...p} />);
    await userEvent.click(
      screen.getByRole("button", { name: "Browse source" })
    );
    expect(p.onBrowse).toHaveBeenCalledTimes(1);
    await userEvent.type(screen.getByRole("searchbox"), "a");
    expect(p.onQueryChange).toHaveBeenCalledWith("a");
    const rows = screen.getByRole("spinbutton", { name: "Rows" });
    await userEvent.clear(rows);
    expect(p.onLimitChange).toHaveBeenLastCalledWith(DEFAULT_PAGE_SIZE);
    await userEvent.type(rows, "99999");
    expect(
      Math.max(...vi.mocked(p.onLimitChange).mock.calls.map(([value]) => value))
    ).toBe(MAX_PAGE_SIZE);
  });

  it("disables load with a described reason and keeps reset off until filters change", () => {
    render(
      <WorkspaceFilterToolbar
        {...props({ readDisabledReason: "Role cannot read this table." })}
      />
    );
    const load = screen.getByRole("button", { name: "Browse source" });
    expect(load.hasAttribute("disabled")).toBe(true);
    expect(load.getAttribute("aria-describedby")).toBe("workspace-read-reason");
    expect(
      screen
        .getByRole("button", { name: "Reset filters" })
        .hasAttribute("disabled")
    ).toBe(true);
  });

  it("enables reset once a filter differs and calls the reset handler", async () => {
    const p = props({ query: "ada" });
    render(<WorkspaceFilterToolbar {...p} />);
    await userEvent.click(
      screen.getByRole("button", { name: "Reset filters" })
    );
    expect(p.onReset).toHaveBeenCalledTimes(1);
  });

  it("does not accept a query for an aggregate projection", () => {
    render(
      <WorkspaceFilterToolbar {...props({ isAggregate: true, query: "x" })} />
    );
    const input = screen.getByRole("searchbox") as HTMLInputElement;
    expect(input.disabled).toBe(true);
    expect(input.value).toBe("");
    expect(
      screen.getByRole("button", { name: "Load aggregates" })
    ).not.toBeNull();
  });
});
