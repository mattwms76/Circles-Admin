// Author: Grok
import * as React from "react";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminSnapshot } from "@shared/admin";
import { createDemo } from "./demo";

type AdminState = ReturnType<typeof import("./useAdmin").useAdmin>;
const state = vi.hoisted(() => ({ current: null as AdminState | null }));
vi.mock("@/admin/useAdmin", () => ({
  useAdmin: () => state.current,
}));
// These are deliberately presentation-only route seams. No native API, live
// account, source row, backend authority, or source availability is exercised.
vi.mock("@/pages/admin/Dashboard", () => ({
  default: () => <p>Synthetic Overview</p>,
}));
vi.mock("@/pages/admin/Operations", () => ({
  default: ({ page, search }: { page: string; search: string }) => (
    <div data-testid="demo-route" data-page={page} data-search={search}>
      Synthetic demo section
    </div>
  ),
}));
vi.mock("@/pages/admin/DataWorkspace", () => ({
  default: ({
    search,
    title,
    initialTable,
    autoLoad,
  }: {
    search?: string;
    title?: string;
    initialTable?: string;
    autoLoad?: boolean;
  }) => (
    <div
      data-testid="source-route"
      data-search={search}
      data-title={title}
      data-table={initialTable}
      data-auto-load={String(autoLoad)}
    >
      Synthetic source route seam
    </div>
  ),
}));
vi.mock("@/admin/SupabaseLogin", () => ({
  default: () => <p>Synthetic sign-in seam</p>,
}));
vi.mock("@/admin/SessionControls", () => ({ default: () => null }));

import App from "@/App";

function setAdmin(mode: "demo" | "live" = "demo") {
  const data: AdminSnapshot = createDemo();
  data.connection = {
    ...data.connection,
    mode,
    ready: false,
    writesReady: false,
    message: "Synthetic connection details; no live runtime verified.",
  };
  state.current = {
    data,
    busy: false,
    status: { configured: false, message: "Synthetic status; not configured." },
    sessionExpired: false,
    clearSessionExpired: vi.fn(),
    connectLive: vi.fn(async () => {}),
    logout: vi.fn(async () => {}),
    onAction: vi.fn(async () => {}),
    refresh: vi.fn(async () => {}),
    resetDemo: vi.fn(),
    setDemoRole: vi.fn(),
    switchDemo: vi.fn(),
    pendingStepUp: null,
    dismissStepUp: vi.fn(),
    retryStepUp: vi.fn(async () => {}),
  };
  return data;
}

beforeEach(() => {
  window.history.replaceState({}, "", "/reports");
  vi.spyOn(window, "matchMedia").mockImplementation(query => ({
    matches: query.includes("max-width"),
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  }));
});

describe("mobile shell search and mode contracts (synthetic route seams)", () => {
  it.each(["demo", "live"] as const)(
    "keeps %s mode visible and concise with accessible connection details",
    async mode => {
      setAdmin(mode);
      const user = userEvent.setup();
      render(<App />);
      const strip = document.querySelector(".environment-strip") as HTMLElement;
      expect(strip.getAttribute("aria-label")).toBe(
        `Workspace mode: ${mode === "demo" ? "Demo" : "Live"}`
      );
      const modeLabel = strip.querySelector(".environment-mode-label");
      expect(modeLabel?.textContent).toBe(
        mode === "demo" ? "Demo workspace" : "Live workspace"
      );
      // The mobile stylesheet used to hide strong text; the explicit mode label
      // must not depend on the former hidden promotional headline.
      expect(modeLabel?.tagName).toBe("B");
      expect(strip.textContent).toContain(
        mode === "demo"
          ? "Browser-only sample data"
          : "Source permissions apply"
      );
      expect(strip.textContent).not.toContain(
        "Your changes stay here, not in the mobile app"
      );
      const details = within(strip).getByRole("button", {
        name: "Connection details",
      });
      expect(details.getAttribute("aria-haspopup")).toBe("dialog");
      await user.click(details);
      const dialog = screen.getByRole("dialog", {
        name: "Your Circles workspace",
      });
      expect(
        within(dialog).getByText(
          /No production users, content or settings are changed/
        )
      ).toBeTruthy();
      if (mode === "live")
        expect(
          within(dialog).getByText(/no live runtime verified/)
        ).toBeTruthy();
    }
  );

  it("searches demo records and applies the existing record filter on selection", async () => {
    setAdmin();
    const user = userEvent.setup();
    render(<App />);
    const trigger = screen.getByRole("button", {
      name: "Open workspace search",
    });
    await user.click(trigger);
    await user.type(screen.getByRole("combobox"), "Ava");
    expect(
      screen.getByRole("listbox", { name: "Demo record results" })
    ).toBeTruthy();
    await user.click(screen.getByRole("option", { name: /Ava Mitchell/ }));
    const route = await screen.findByTestId("demo-route");
    expect(window.location.pathname).toBe("/users");
    expect(route.getAttribute("data-search")).toBe("Ava Mitchell");
    expect(screen.getByText(/Record filter: Ava Mitchell/)).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("never turns live section search into a cross-circle record search", async () => {
    // The fixture intentionally still contains demo names: live search must
    // not project those rows even when they accidentally exist in a snapshot.
    setAdmin("live");
    const user = userEvent.setup();
    render(<App />);
    await user.click(
      screen.getByRole("button", { name: "Open workspace search" })
    );
    const input = screen.getByRole("combobox");
    await user.type(input, "Ava");
    expect(screen.queryByRole("option", { name: /Ava Mitchell/ })).toBeNull();
    expect(screen.getByText(/No section matches/)).toBeTruthy();
    await user.clear(input);
    await user.type(input, "Reports");
    await user.click(screen.getByRole("option", { name: /Reports/ }));
    const route = await screen.findByTestId("source-route");
    expect(route.getAttribute("data-search")).toBe("");
    expect(route.getAttribute("data-table")).toBe("moderationCases");
    expect(screen.queryByText(/Record filter:/)).toBeNull();
  });

  it.each([
    ["users", "users"],
    ["circles", "circles"],
    ["content", "posts"],
    ["reports", "moderationCases"],
    ["live", "streams"],
  ])(
    "preserves scoped record deep links and source props on /%s",
    async (page, table) => {
      window.history.replaceState(
        {},
        "",
        `/${page}?circle=synthetic-circle&record=synthetic-record`
      );
      setAdmin("live");
      render(<App />);
      const route = await screen.findByTestId("source-route");
      expect(route.getAttribute("data-search")).toBe("synthetic-record");
      expect(route.getAttribute("data-table")).toBe(table);
      expect(route.getAttribute("data-auto-load")).toBe("true");
      expect(route.getAttribute("data-title")).toBeTruthy();
      expect(new URLSearchParams(window.location.search).get("circle")).toBe(
        "synthetic-circle"
      );
      expect(screen.getByText(/Record filter: synthetic-record/)).toBeTruthy();
    }
  );

  it("preserves navigation modal focus then opens mobile search with the shortcut after close", async () => {
    setAdmin();
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: "Open navigation" }));
    const navigation = screen.getByRole("dialog", { name: "Main navigation" });
    const focused = document.activeElement;
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "k", metaKey: true, bubbles: true })
      );
    });
    expect(document.activeElement).toBe(focused);
    expect(navigation.contains(document.activeElement)).toBe(true);
    expect(
      screen.queryByRole("dialog", { name: "Search your workspace" })
    ).toBeNull();
    await user.click(screen.getByRole("button", { name: "Close navigation" }));
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "k",
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
        })
      );
    });
    const search = screen.getByRole("dialog", {
      name: "Search your workspace",
    });
    expect(document.activeElement).toBe(within(search).getByRole("combobox"));
    expect(
      screen.queryByRole("dialog", { name: "Main navigation" })
    ).toBeNull();
  });

  it.each(["account", "mode", "role"] as const)(
    "clears search and record context after a %s change",
    async change => {
      window.history.replaceState({}, "", "/reports?record=synthetic-record");
      const data = setAdmin();
      const user = userEvent.setup();
      const { rerender } = render(<App />);
      await user.click(
        screen.getByRole("button", { name: "Open workspace search" })
      );
      await user.type(screen.getByRole("combobox"), "Ava");
      const next = {
        ...data,
        actor: { ...data.actor },
        connection: { ...data.connection },
      };
      if (change === "account") next.actor.id = "synthetic-second-account";
      else if (change === "mode") next.connection.mode = "live";
      else next.actor.role = "analyst";
      state.current = { ...state.current!, data: next };
      rerender(<App />);
      expect(
        screen.queryByRole("dialog", { name: "Search your workspace" })
      ).toBeNull();
      expect(screen.queryByText(/Record filter:/)).toBeNull();
      await user.click(
        screen.getByRole("button", { name: "Open workspace search" })
      );
      expect((screen.getByRole("combobox") as HTMLInputElement).value).toBe("");
    }
  );

  it("keeps the mobile account entry labeled and restores its focus after details close", async () => {
    setAdmin();
    const user = userEvent.setup();
    render(<App />);
    const profile = screen.getByRole("button", {
      name: "Account and workspace settings",
    });
    expect(profile.getAttribute("aria-haspopup")).toBe("dialog");
    await user.click(profile);
    expect(
      screen.getByRole("dialog", { name: "Your Circles workspace" })
    ).toBeTruthy();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(document.activeElement).toBe(profile));
  });
});
