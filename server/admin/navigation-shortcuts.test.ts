// @vitest-environment jsdom
// Author: Grok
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
import type { useAdmin } from "../../client/src/admin/useAdmin";

let admin: ReturnType<typeof useAdmin>;
const apiMock = vi.hoisted(() => vi.fn(async () => ({})));

vi.mock("@/admin/useAdmin", () => ({
  api: apiMock,
  authHeaders: () => ({}),
  useAdmin: () => admin,
}));
// Only the unrelated route fallback is replaced. The shell, navigation,
// GlobalSearch, workspace dialogs and Radix focus scopes render real code.
vi.mock("@/pages/NotFound", () => ({
  default: () => React.createElement("p", null, "Synthetic route fallback"),
}));

import App from "../../client/src/App";
import { GlobalSearch } from "../../client/src/admin/GlobalSearch";
import { createDemo } from "../../client/src/admin/demo";

const shortcuts = [
  ["Meta+K", { metaKey: true }],
  ["Ctrl+K", { ctrlKey: true }],
] as const;

const imeEvents = [
  ["composition flag", { isComposing: true }],
  ["legacy key-code 229", { isComposing: false, keyCode: 229 }],
] as const;

beforeEach(() => {
  admin = {
    data: createDemo(),
    busy: false,
    status: { configured: false, message: "Synthetic offline status" },
    sessionExpired: false,
    clearSessionExpired: vi.fn(),
    connectLive: vi.fn().mockResolvedValue(undefined),
    logout: vi.fn().mockResolvedValue(undefined),
    onAction: vi.fn().mockResolvedValue(undefined),
    refresh: vi.fn().mockResolvedValue(undefined),
    resetDemo: vi.fn(),
    setDemoRole: vi.fn(),
    switchDemo: vi.fn(),
    pendingStepUp: null,
    dismissStepUp: vi.fn(),
    retryStepUp: vi.fn().mockResolvedValue(undefined),
  };
  apiMock.mockReset();
  apiMock.mockResolvedValue({
    enabled: false,
    url: null,
    publishableKey: null,
    requireMfa: true,
  });
  window.history.replaceState({}, "", "/missing");
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal(
    "fetch",
    vi.fn().mockRejectedValue(new Error("Network forbidden in G17 DOM tests"))
  );
});

afterEach(() => {
  cleanup();
  expect(fetch).not.toHaveBeenCalled();
  expect(admin.onAction).not.toHaveBeenCalled();
  expect(admin.connectLive).not.toHaveBeenCalled();
  expect(admin.logout).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function keyDown(
  target: Element | Window,
  init: KeyboardEventInit & { keyCode?: number }
) {
  const { keyCode, ...nativeInit } = init;
  const event = new KeyboardEvent("keydown", {
    bubbles: true,
    cancelable: true,
    ...nativeInit,
  });
  // Explicitly supply the deprecated native field: DOM constructors need not
  // accept keyCode in KeyboardEventInit, but real legacy IMEs still emit it.
  if (keyCode !== undefined)
    Object.defineProperty(event, "keyCode", { value: keyCode });
  fireEvent(target, event);
  return event;
}

function SearchHarness({ onSelect }: { onSelect: () => void }) {
  const [query, setQuery] = React.useState("ava");
  return React.createElement(GlobalSearch, {
    query,
    setQuery,
    onSelect,
    results: [
      {
        label: "Ava Mitchell",
        sub: "Synthetic user",
        route: "/users",
        term: "Ava Mitchell",
      },
    ],
  });
}

describe("G17 rendered global shortcut ownership", () => {
  it.each(imeEvents)(
    "keeps compact navigation open during %s Escape from its focused control",
    async (_, ime) => {
      vi.stubGlobal("matchMedia", (query: string) => ({
        matches: query.includes("max-width"),
        media: query,
        onchange: null,
        addEventListener() {},
        removeEventListener() {},
      }));
      const user = userEvent.setup();
      render(React.createElement(App));
      await user.click(screen.getByRole("button", { name: "Open navigation" }));
      const dialog = screen.getByRole("dialog", { name: "Main navigation" });
      const focused = document.activeElement!;
      const composing = keyDown(focused, { key: "Escape", ...ime });
      expect(composing.defaultPrevented).toBe(false);
      expect(dialog.getAttribute("role")).toBe("dialog");
      expect(document.activeElement).toBe(focused);
      await user.keyboard("{Escape}");
      expect(
        screen.queryByRole("dialog", { name: "Main navigation" })
      ).toBeNull();
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Open navigation" })
      );
    }
  );

  it.each(imeEvents)(
    "does not let the App global Escape listener dismiss a %s-owned compact drawer",
    async (_, ime) => {
      vi.stubGlobal("matchMedia", (query: string) => ({
        matches: query.includes("max-width"),
        media: query,
        onchange: null,
        addEventListener() {},
        removeEventListener() {},
      }));
      const user = userEvent.setup();
      render(React.createElement(App));
      await user.click(screen.getByRole("button", { name: "Open navigation" }));
      const dialog = screen.getByRole("dialog", { name: "Main navigation" });
      const focused = document.activeElement;
      // Dispatch directly to isolate App's listener from the helper's own trap.
      keyDown(window, { key: "Escape", ...ime });
      expect(dialog.getAttribute("role")).toBe("dialog");
      expect(document.activeElement).toBe(focused);
      keyDown(window, { key: "Escape" });
      expect(
        screen.queryByRole("dialog", { name: "Main navigation" })
      ).toBeNull();
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Open navigation" })
      );
    }
  );

  it.each(shortcuts)(
    "%s focuses workspace search when no modal owns focus",
    async (_, modifier) => {
      const user = userEvent.setup();
      render(React.createElement(App));
      const opener = screen.getByRole("button", {
        name: "Account and workspace settings",
      });
      await user.tab();
      opener.focus();
      const search = screen.getByRole("combobox", {
        name: "Search your workspace",
      });
      for (const [, ime] of imeEvents) {
        const composing = keyDown(opener, { key: "k", ...modifier, ...ime });
        expect(composing.defaultPrevented).toBe(false);
        expect(document.activeElement).toBe(opener);
      }
      const event = keyDown(opener, { key: "k", ...modifier });
      expect(event.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(search);
      expect(screen.queryByRole("dialog")).toBeNull();
    }
  );

  describe.each([
    ["Help", "Help & resources", "Thoughtful care, clear controls."],
    ["Connection", "Account and workspace settings", "Your Circles workspace"],
  ])("%s Radix dialog", (_, openerName, dialogName) => {
    it.each(shortcuts)(
      "retains focus on %s and restores its connected opener after Escape",
      async (_, modifier) => {
        const user = userEvent.setup();
        render(React.createElement(App));
        const opener = screen.getByRole("button", { name: openerName });
        await user.click(opener);
        const dialog = await screen.findByRole("dialog", { name: dialogName });
        await waitFor(() =>
          expect(dialog.contains(document.activeElement)).toBe(true)
        );
        const close = within(dialog).getByRole("button", { name: "Close" });
        close.focus();
        const event = keyDown(close, { key: "k", ...modifier });
        expect(event.defaultPrevented).toBe(false);
        expect(document.activeElement).toBe(close);
        expect(dialog.isConnected).toBe(true);
        expect(screen.queryByRole("listbox")).toBeNull();
        expect(document.querySelectorAll("[role='dialog']")).toHaveLength(1);

        for (const [, ime] of imeEvents) {
          const composing = keyDown(close, { key: "Escape", ...ime });
          expect(composing.defaultPrevented).toBe(true);
          expect(dialog.isConnected).toBe(true);
          expect(document.activeElement).toBe(close);
        }
        await user.keyboard("{Escape}");
        await waitFor(() => {
          expect(screen.queryByRole("dialog", { name: dialogName })).toBeNull();
          expect(document.activeElement).toBe(opener);
        });
        expect(
          keyDown(opener, { key: "k", ...modifier }).defaultPrevented
        ).toBe(true);
        expect(document.activeElement).toBe(
          screen.getByRole("combobox", { name: "Search your workspace" })
        );
      }
    );
  });
});

describe("G17 rendered search Escape and result focus", () => {
  it.each(imeEvents)(
    "leaves %s Escape to composition, then dismisses on ordinary Escape without moving focus",
    async (_, ime) => {
      const user = userEvent.setup();
      const onSelect = vi.fn();
      render(React.createElement(SearchHarness, { onSelect }));
      const input = screen.getByRole("combobox", {
        name: "Search your workspace",
      });
      await user.click(input);
      await user.keyboard("{ArrowDown}");
      const option = screen.getByRole("option", { name: /Ava Mitchell/ });
      expect(input.getAttribute("aria-activedescendant")).toBe(option.id);
      fireEvent.compositionStart(input);
      const composing = keyDown(input, { key: "Escape", ...ime });
      expect(composing.defaultPrevented).toBe(false);
      expect(screen.getByRole("listbox")).toBeTruthy();
      expect(input.getAttribute("aria-expanded")).toBe("true");
      expect(input.getAttribute("aria-activedescendant")).toBe(option.id);
      expect(document.activeElement).toBe(input);
      expect(onSelect).not.toHaveBeenCalled();
      fireEvent.compositionEnd(input);
      await user.keyboard("{Escape}");
      expect(screen.queryByRole("listbox")).toBeNull();
      expect(input.getAttribute("aria-expanded")).toBe("false");
      expect(input.getAttribute("aria-activedescendant")).toBeNull();
      expect(document.activeElement).toBe(input);
      expect((input as HTMLInputElement).value).toBe("ava");
      expect(onSelect).not.toHaveBeenCalled();
    }
  );

  it.each(imeEvents)(
    "does not select an active search result on %s Enter",
    async (_, ime) => {
      const user = userEvent.setup();
      const onSelect = vi.fn();
      render(React.createElement(SearchHarness, { onSelect }));
      const input = screen.getByRole("combobox", {
        name: "Search your workspace",
      });
      await user.click(input);
      await user.keyboard("{ArrowDown}");
      const active = input.getAttribute("aria-activedescendant");
      for (const key of ["ArrowDown", "ArrowUp", "Enter"]) {
        expect(keyDown(input, { key, ...ime }).defaultPrevented).toBe(false);
        expect(input.getAttribute("aria-activedescendant")).toBe(active);
        expect(input.getAttribute("aria-expanded")).toBe("true");
        expect(onSelect).not.toHaveBeenCalled();
      }
      await user.keyboard("{Enter}");
      expect(onSelect).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole("listbox")).toBeNull();
      expect(document.activeElement).toBe(input);
    }
  );

  it("returns focus from a disappearing result button to its connected search input", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(React.createElement(SearchHarness, { onSelect }));
    const input = screen.getByRole("combobox", {
      name: "Search your workspace",
    });
    await user.click(input);
    const option = screen.getByRole("option", { name: /Ava Mitchell/ });
    await user.tab();
    expect(document.activeElement).toBe(option);
    expect(screen.getByRole("listbox")).toBeTruthy();
    await user.keyboard("{Enter}");
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(option.isConnected).toBe(false);
    expect(document.activeElement).toBe(input);
  });
});
