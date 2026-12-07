// @vitest-environment jsdom
// Author: Grok
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createElement, type ComponentProps } from "react";
import SavedViewsPanel from "../../client/src/admin/SavedViewsPanel";
import {
  type SavedView,
  type SavedViewIdentity,
} from "../../shared/enhancements/saved-views";
import {
  savedViewsStorageKey,
  writeSavedViews,
} from "../../client/src/admin/saved-views";

const owner: SavedViewIdentity = {
  mode: "live",
  operatorId: "operator-one",
  role: "owner",
};

const current = {
  table: "circles" as const,
  q: "open",
  scope: "42",
  limit: 25,
};

function storedView(overrides: Partial<SavedView> = {}): SavedView {
  return {
    id: "saved-circle-view",
    name: "Circle triage",
    ...current,
    ...overrides,
  };
}

function panel(
  overrides: Partial<ComponentProps<typeof SavedViewsPanel>> = {}
) {
  return createElement(SavedViewsPanel, {
    identity: owner,
    current,
    onLoad: async () => {},
    ...overrides,
  });
}

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe("SavedViewsPanel", () => {
  it("saves, loads through the parent callback, renames, and deletes a local view", async () => {
    const user = userEvent.setup();
    const onLoad = vi.fn(async () => {});
    render(panel({ onLoad }));

    await user.type(
      screen.getByLabelText("Save current view"),
      "Morning circles"
    );
    await user.click(screen.getByRole("button", { name: "Save current view" }));

    await screen.findByText("Morning circles");
    const serialized = window.localStorage.getItem(savedViewsStorageKey(owner));
    expect(serialized).not.toBeNull();
    expect(Object.keys(JSON.parse(serialized!)[0]).sort()).toEqual([
      "id",
      "limit",
      "name",
      "q",
      "scope",
      "table",
    ]);

    await user.click(screen.getByRole("button", { name: "Load" }));
    await waitFor(() => {
      expect(onLoad).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "Morning circles",
          table: "circles",
          q: "open",
          scope: "42",
          limit: 25,
        })
      );
    });
    expect(
      screen.getByText(/Pagination was reset by the data workspace/)
    ).toBeTruthy();

    await user.click(
      screen.getByRole("button", { name: "Rename Morning circles" })
    );
    const renameInput = screen.getByLabelText("Rename Morning circles");
    await user.clear(renameInput);
    await user.type(renameInput, "Escalated circles");
    await user.click(screen.getByRole("button", { name: "Save name" }));
    await screen.findByText("Escalated circles");

    await user.click(
      screen.getByRole("button", { name: "Delete Escalated circles" })
    );
    await waitFor(() => {
      expect(screen.queryByText("Escalated circles")).toBeNull();
    });
    expect(window.localStorage.getItem(savedViewsStorageKey(owner))).toBeNull();
  });

  it("refreshes only the active scoped state from storage events and keeps another account isolated", async () => {
    const rendered = render(panel());
    const first = storedView({ name: "From another tab" });
    window.localStorage.setItem(
      savedViewsStorageKey(owner),
      JSON.stringify([first])
    );
    window.dispatchEvent(
      new StorageEvent("storage", { key: savedViewsStorageKey(owner) })
    );
    await screen.findByText("From another tab");

    const other: SavedViewIdentity = {
      ...owner,
      operatorId: "operator-two",
    };
    rendered.rerender(panel({ identity: other }));
    expect(screen.queryByText("From another tab")).toBeNull();
    expect(screen.getByText(/No local saved views/)).toBeTruthy();

    window.dispatchEvent(
      new StorageEvent("storage", { key: savedViewsStorageKey(owner) })
    );
    await waitFor(() => {
      expect(screen.queryByText("From another tab")).toBeNull();
    });
  });

  it("keeps a stale locally injected view unavailable after a role downgrade", () => {
    const analyst: SavedViewIdentity = { ...owner, role: "analyst" };
    writeSavedViews(
      analyst,
      [
        storedView({
          id: "profiles-view",
          name: "Restricted profiles",
          table: "profiles",
        }),
      ],
      window.localStorage
    );
    render(panel({ identity: analyst }));

    expect(
      screen.getByText(
        /Unavailable with the current role\. Not loadable with your current role or table policy\. A saved scope never grants source access\./
      )
    ).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Load" }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
  });

  it("shows malformed local storage errors without rendering malformed view data", () => {
    window.localStorage.setItem(savedViewsStorageKey(owner), "{broken");
    render(panel());

    expect(screen.getByRole("alert").textContent).toContain("malformed");
    expect(screen.queryByRole("button", { name: "Load" })).toBeNull();
  });

  it("shows the local ten-view quota instead of silently dropping a save", async () => {
    const user = userEvent.setup();
    writeSavedViews(
      owner,
      Array.from({ length: 10 }, (_, index) =>
        storedView({ id: `quota-${index}`, name: `Saved ${index}` })
      ),
      window.localStorage
    );
    render(panel());

    await user.type(screen.getByLabelText("Save current view"), "One too many");
    await user.click(screen.getByRole("button", { name: "Save current view" }));
    expect(screen.getByRole("alert").textContent).toContain("at most 10");
  });

  it("clears an old account's views immediately and ignores its late load completion", async () => {
    const user = userEvent.setup();
    writeSavedViews(owner, [storedView()], window.localStorage);
    let resolveLoad: (() => void) | undefined;
    const onLoad = vi.fn(
      () =>
        new Promise<void>(resolve => {
          resolveLoad = resolve;
        })
    );
    const rendered = render(panel({ onLoad }));

    await user.click(screen.getByRole("button", { name: "Load" }));
    expect(onLoad).toHaveBeenCalledTimes(1);

    const changed: SavedViewIdentity = { ...owner, role: "admin" };
    rendered.rerender(panel({ identity: changed, onLoad }));
    expect(screen.queryByText("Circle triage")).toBeNull();
    expect(screen.getByText(/No local saved views/)).toBeTruthy();

    await act(async () => {
      resolveLoad?.();
      await Promise.resolve();
    });
    expect(screen.queryByText(/Loaded “Circle triage”/)).toBeNull();
  });
});
