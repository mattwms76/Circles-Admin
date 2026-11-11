// @vitest-environment jsdom
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const adminState = vi.hoisted(() => ({ current: null as any }));
const apiMock = vi.hoisted(() => vi.fn());

vi.mock("@/admin/useAdmin", () => ({
  api: apiMock,
  authHeaders: () => ({}),
  useAdmin: () => adminState.current,
}));

vi.mock("recharts", async () => {
  const react = await import("react");
  const Container = ({ children }: { children?: React.ReactNode }) =>
    react.createElement(
      "div",
      { "data-chart-measurement-stub": "true" },
      children
    );
  const Empty = () => null;
  return {
    Area: Empty,
    AreaChart: Empty,
    Bar: Empty,
    BarChart: Empty,
    CartesianGrid: Empty,
    ResponsiveContainer: Container,
    Tooltip: Empty,
    XAxis: Empty,
    YAxis: Empty,
  };
});

vi.mock("../../client/src/components/ErrorBoundary", async () => {
  const react = await import("react");
  return {
    default: ({ children }: { children: React.ReactNode }) =>
      react.createElement(react.Fragment, null, children),
  };
});

vi.mock("../../client/src/pages/NotFound", async () => {
  const react = await import("react");
  return {
    default: () => react.createElement("p", null, "Synthetic route fallback"),
  };
});

import Operations from "../../client/src/pages/admin/Operations";
import App, { GlobalSearch } from "../../client/src/App";
import { AccessibleNavigation } from "../../client/src/admin/AccessibleNavigation";
import SupabaseLogin from "../../client/src/admin/SupabaseLogin";
import { createDemo } from "../../client/src/admin/demo";
import Dashboard from "../../client/src/pages/admin/Dashboard";

function NavigationHarness() {
  const [open, setOpen] = React.useState(false);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  return React.createElement(
    React.Fragment,
    null,
    React.createElement(
      "button",
      { ref: triggerRef, type: "button", onClick: () => setOpen(true) },
      "Open navigation"
    ),
    React.createElement(AccessibleNavigation, {
      compact: true,
      open,
      onOpenChange: setOpen,
      triggerRef,
      children: React.createElement(
        React.Fragment,
        null,
        React.createElement("a", { href: "#destination" }, "First destination"),
        React.createElement(
          "button",
          { type: "button" },
          "Last navigation control"
        )
      ),
    })
  );
}

function SearchHarness({ onSelect }: { onSelect: (label: string) => void }) {
  const [query, setQuery] = React.useState("ava");
  return React.createElement(GlobalSearch, {
    query,
    setQuery,
    onSelect: result => onSelect(result.label),
    results: [
      {
        label: "Ava Mitchell",
        sub: "@ava.mitchell",
        route: "/users",
        term: "Ava Mitchell",
      },
      {
        label: "Ava Circle",
        sub: "Circle",
        route: "/circles",
        term: "Ava Circle",
      },
    ],
  });
}

function setAdmin(mode: "demo" | "live" = "demo") {
  const data = createDemo();
  data.connection = {
    ...data.connection,
    mode,
    ready: mode === "live",
    writesReady: mode === "live",
    message:
      mode === "live" ? "Synthetic test connection." : data.connection.message,
  };
  const logout = vi.fn().mockResolvedValue(undefined);
  adminState.current = {
    data,
    busy: false,
    status: { configured: false, message: "Synthetic test status." },
    connectLive: vi.fn(),
    logout,
    onAction: vi.fn(),
    refresh: vi.fn(),
    resetDemo: vi.fn(),
    setDemoRole: vi.fn(),
    switchDemo: vi.fn(),
  };
  return { data, logout };
}

beforeEach(() => {
  apiMock.mockReset();
  apiMock.mockResolvedValue({
    enabled: false,
    url: null,
    publishableKey: null,
    requireMfa: true,
  });
  window.history.replaceState({}, "", "/missing");
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  adminState.current = null;
});

describe("accessibility enhancement DOM seams", () => {
  it("renders a disclosure table from the selected overview chart points", async () => {
    const user = userEvent.setup();
    const data = createDemo();
    data.analytics = [
      {
        date: "2026-10-24",
        users: 7,
        posts: 11,
        circles: 2,
        engagement: 42,
        reports: 3,
      },
      {
        date: "2026-10-25",
        users: 8,
        posts: 13,
        circles: 1,
        engagement: 46,
        reports: 4,
      },
    ];

    render(React.createElement(Dashboard, { data }));
    expect(
      document.querySelector("[data-chart-measurement-stub='true']")
    ).not.toBeNull();
    expect(
      screen.getByRole("button", { name: "Member records", pressed: true })
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Post records", pressed: false })
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Likes recorded", pressed: false })
    ).toBeTruthy();

    const summary = screen.getByText(
      "View member records chart data as a table"
    );
    await user.click(summary);
    const table = summary.closest("details")?.querySelector("table");
    expect(table).not.toBeNull();
    expect(
      within(table as HTMLTableElement).getByText("2026-10-24")
    ).not.toBeNull();
    expect(within(table as HTMLTableElement).getByText("7")).not.toBeNull();
    expect(
      within(table as HTMLTableElement).getByText(/selected 30-day period/)
    ).not.toBeNull();

    await user.click(screen.getByRole("button", { name: "Post records" }));
    expect(
      screen.getByText("View post records chart data as a table")
    ).not.toBeNull();
    expect(
      screen.getByRole("button", { name: "Post records", pressed: true })
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Member records", pressed: false })
    ).toBeTruthy();
  });

  it.each([false, true])(
    "keeps metric buttons keyboard-operable with one pressed metric (analyticsOnly=%s)",
    async analyticsOnly => {
      const user = userEvent.setup();
      render(
        React.createElement(Dashboard, { data: createDemo(), analyticsOnly })
      );
      const members = screen.getByRole("button", { name: "Member records" });
      const posts = screen.getByRole("button", { name: "Post records" });
      const likes = screen.getByRole("button", { name: "Likes recorded" });
      const expectSelected = (selected: HTMLElement) => {
        for (const button of [members, posts, likes]) {
          expect(button.getAttribute("aria-pressed")).toBe(
            String(button === selected)
          );
          expect(button.classList.contains("active")).toBe(button === selected);
        }
      };

      members.focus();
      expectSelected(members);
      await user.tab();
      expect(document.activeElement).toBe(posts);
      expectSelected(members);
      await user.keyboard("{Enter}");
      expectSelected(posts);
      expect(
        screen.getByRole("img", { name: /^Post records per day/ })
      ).toBeTruthy();

      await user.tab();
      expect(document.activeElement).toBe(likes);
      expectSelected(posts);
      await user.keyboard(" ");
      expectSelected(likes);
      expect(
        screen.getByRole("img", { name: /^Likes recorded per day/ })
      ).toBeTruthy();

      await user.tab({ shift: true });
      await user.tab({ shift: true });
      expect(document.activeElement).toBe(members);
      await user.keyboard("{Enter}");
      expectSelected(members);
    }
  );

  it("renders the analytics report-chart disclosure from the same selected points", async () => {
    const user = userEvent.setup();
    const data = createDemo();
    data.analytics = [
      {
        date: "2026-10-25",
        users: 8,
        posts: 13,
        circles: 1,
        engagement: 46,
        reports: 4,
      },
    ];

    render(React.createElement(Dashboard, { data, analyticsOnly: true }));
    const summary = screen.getByText(
      "View report records chart data as a table"
    );
    await user.click(summary);
    const table = summary.closest("details")?.querySelector("table");
    expect(
      within(table as HTMLTableElement).getByText("2026-10-25")
    ).not.toBeNull();
    expect(within(table as HTMLTableElement).getByText("4")).not.toBeNull();
  });

  it("keeps search results open while focus moves within the result region and supports keyboard selection", async () => {
    const user = userEvent.setup();
    const select = vi.fn();
    render(React.createElement(SearchHarness, { onSelect: select }));

    const input = screen.getByRole("combobox", {
      name: "Search your workspace",
    });
    await user.click(input);
    const listbox = screen.getByRole("listbox");
    expect(input.getAttribute("aria-controls")).toBe(listbox.id);

    await user.keyboard("{ArrowDown}");
    const first = screen.getByRole("option", { name: /Ava Mitchell/ });
    expect(input.getAttribute("aria-activedescendant")).toBe(first.id);
    expect(first.getAttribute("aria-selected")).toBe("true");

    fireEvent.blur(input, { relatedTarget: first });
    expect(screen.getByRole("listbox")).not.toBeNull();

    input.focus();
    await user.keyboard("{Enter}");
    expect(select).toHaveBeenCalledWith("Ava Mitchell");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("makes compact navigation modal, traps focus, closes on Escape, and restores the trigger", async () => {
    const user = userEvent.setup();
    render(React.createElement(NavigationHarness));

    const trigger = screen.getByRole("button", { name: "Open navigation" });
    await user.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Main navigation" });
    const first = within(dialog).getByRole("link", {
      name: "First destination",
    });
    const last = within(dialog).getByRole("button", {
      name: "Last navigation control",
    });
    expect(document.activeElement).toBe(first);

    await user.keyboard("{Shift>}{Tab}{/Shift}");
    expect(document.activeElement).toBe(last);
    await user.keyboard("{Escape}");
    expect(
      screen.queryByRole("dialog", { name: "Main navigation" })
    ).toBeNull();
    expect(document.activeElement).toBe(trigger);

    const navigation = document.getElementById(
      "main-navigation"
    ) as HTMLElement;
    expect(navigation.getAttribute("inert")).not.toBeNull();
  });

  it("keeps compact navigation focus when the global search shortcut is pressed", async () => {
    const user = userEvent.setup();
    window.matchMedia = ((query: string) => ({
      matches: query.includes("max-width"),
      media: query,
      onchange: null,
      addListener() {},
      removeListener() {},
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() {
        return false;
      },
    })) as typeof window.matchMedia;
    setAdmin();
    render(React.createElement(App));
    await user.click(screen.getByRole("button", { name: "Open navigation" }));
    const dialog = screen.getByRole("dialog", { name: "Main navigation" });
    const search = document.querySelector("[data-global-search-input]");
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "k", metaKey: true, bubbles: true })
    );
    expect(document.activeElement).not.toBe(search);
    expect(dialog.isConnected).toBe(true);

    await user.click(screen.getByRole("button", { name: "Close navigation" }));
    expect(
      screen.queryByRole("dialog", { name: "Main navigation" })
    ).toBeNull();
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "k", metaKey: true, bubbles: true })
    );
    expect(document.activeElement).toBe(search);
  });

  it("closes the compact drawer before Help or Connection takes focus", async () => {
    const user = userEvent.setup();
    window.matchMedia = ((query: string) => ({
      matches: query.includes("max-width"),
      media: query,
      onchange: null,
      addListener() {},
      removeListener() {},
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() {
        return false;
      },
    })) as typeof window.matchMedia;
    setAdmin();
    render(React.createElement(App));
    await user.click(screen.getByRole("button", { name: "Open navigation" }));
    await user.click(screen.getByRole("button", { name: "Help & resources" }));

    const guide = await screen.findByRole("dialog", {
      name: "Thoughtful care, clear controls.",
    });
    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Main navigation" })
      ).toBeNull();
      expect(
        screen.queryByRole("button", { name: "Close navigation" })
      ).toBeNull();
      expect(guide.contains(document.activeElement)).toBe(true);
    });
    expect(document.querySelectorAll("[role='dialog']")).toHaveLength(1);
    expect(
      screen.getByText("A quick guide to the Circles admin workspace.")
    ).toBeTruthy();
    const composing = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(composing, "isComposing", { value: true });
    guide.dispatchEvent(composing);
    expect(guide.isConnected).toBe(true);
    expect(document.activeElement).not.toBe(
      document.querySelector("[aria-label='Open navigation']")
    );
  });

  it("closes compact navigation after a route selection", async () => {
    const user = userEvent.setup();
    render(React.createElement(NavigationHarness));

    await user.click(screen.getByRole("button", { name: "Open navigation" }));
    await user.click(screen.getByRole("link", { name: "First destination" }));
    expect(
      screen.queryByRole("dialog", { name: "Main navigation" })
    ).toBeNull();
  });

  it("focuses the main landmark when the skip link is activated", async () => {
    const user = userEvent.setup();
    setAdmin();
    render(React.createElement(App));

    await user.click(screen.getByRole("link", { name: "Skip to content" }));
    expect(document.activeElement).toBe(
      document.getElementById("main-content")
    );
  });

  it("invokes the existing durable logout interaction from the live workspace dialog", async () => {
    const user = userEvent.setup();
    const { logout } = setAdmin("live");
    render(React.createElement(App));

    await user.click(
      screen.getByRole("button", { name: "Account and workspace settings" })
    );
    const signOut = await screen.findByRole("button", { name: "Sign out" });
    await user.click(signOut);
    await waitFor(() => expect(logout).toHaveBeenCalledTimes(1));
  });

  it("exposes required, labeled native validation for the synthetic MFA form seam", async () => {
    const user = userEvent.setup();
    apiMock.mockResolvedValue({
      enabled: true,
      url: "https://example.supabase.co",
      publishableKey: "public-test-key",
      requireMfa: true,
    });
    render(
      React.createElement(SupabaseLogin, {
        onSuccess: async () => undefined,
      })
    );

    const email = await screen.findByLabelText("Administrator email");
    const password = screen.getByLabelText("Password");
    expect((email as HTMLInputElement).required).toBe(true);
    expect((password as HTMLInputElement).required).toBe(true);
    await user.type(email, "not-an-email");
    expect((email as HTMLInputElement).validity.typeMismatch).toBe(true);
    expect((email as HTMLInputElement).checkValidity()).toBe(false);
  });
});

describe("audit workflow regressions", () => {
  it("keeps an unassessed live queue distinct from an empty queue", async () => {
    const user = userEvent.setup();
    const { data } = setAdmin("live");
    data.reports = [];
    render(React.createElement(App));
    await user.click(
      screen.getByRole("button", {
        name: "Moderation queue status unavailable",
      })
    );
    expect(screen.queryByText("All caught up.")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Open scoped reports" })
    ).toBeTruthy();
  });
  it("closes mobile navigation for a dialog-launching action", async () => {
    const user = userEvent.setup();
    render(React.createElement(NavigationHarness));
    await user.click(screen.getByRole("button", { name: "Open navigation" }));
    await user.click(
      screen.getByRole("button", { name: "Last navigation control" })
    );
    expect(
      screen.queryByRole("dialog", { name: "Main navigation" })
    ).toBeNull();
  });
  it("clears a hidden bulk selection when the filter changes", async () => {
    const user = userEvent.setup();
    const data = createDemo();
    render(
      React.createElement(Operations, {
        page: "users",
        data,
        search: "",
        onAction: async () => {},
      })
    );
    await user.click(
      screen.getByRole("checkbox", { name: "Select Noah Carter" })
    );
    expect(
      screen.getByRole("button", { name: "Suspend selected (1)" })
    ).toBeTruthy();
    await user.type(screen.getByRole("searchbox"), "Maya");
    expect(
      screen.queryByRole("button", { name: "Suspend selected (1)" })
    ).toBeNull();
  });
  it("returns focus to the record opener after closing details", async () => {
    const user = userEvent.setup();
    render(
      React.createElement(Operations, {
        page: "users",
        data: createDemo(),
        search: "",
        onAction: async () => {},
      })
    );
    const opener = screen.getAllByRole("button", { name: "View" })[0];
    await user.click(opener);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });
  it("renders settings read-only when the role cannot save", () => {
    const data = createDemo();
    data.actor.role = "analyst";
    render(
      React.createElement(Operations, {
        page: "settings",
        data,
        search: "",
        onAction: async () => {},
      })
    );
    expect(
      (screen.getByLabelText("Application name") as HTMLInputElement).readOnly
    ).toBe(true);
    expect(
      (
        screen.getByRole("checkbox", {
          name: /Open registrations/,
        }) as HTMLInputElement
      ).disabled
    ).toBe(true);
  });
});

it("preserves a report deep link through initial view setup", async () => {
  window.history.replaceState({}, "", "/reports?record=1041");
  render(
    React.createElement(Operations, {
      page: "reports",
      data: createDemo(),
      search: "",
      onAction: async () => {},
    })
  );
  const dialog = await screen.findByRole("dialog", { name: "Report review" });
  expect(within(dialog).getAllByText("Sofia Rivera").length).toBeGreaterThan(0);
});
