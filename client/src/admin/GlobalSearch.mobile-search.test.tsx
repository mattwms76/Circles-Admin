// Author: Grok
import * as React from "react";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  GlobalSearch,
  MOBILE_SEARCH_MEDIA_QUERY,
  type SearchResult,
} from "./GlobalSearch";

const demoResults: SearchResult[] = [
  {
    label: "Sample Ada",
    sub: "@sample.ada",
    route: "/users",
    term: "Sample Ada",
  },
  {
    label: "Sample circle",
    sub: "Circle",
    route: "/circles",
    term: "Sample circle",
  },
];
const liveResults: SearchResult[] = [
  {
    label: "Reports",
    sub: "Workspace section · use local search for records",
    route: "/reports",
    term: "",
  },
];

function viewport(mobile: boolean) {
  const listeners = new Set<() => void>();
  const media = {
    matches: mobile,
    media: MOBILE_SEARCH_MEDIA_QUERY,
    onchange: null,
    addEventListener: vi.fn((_event: string, listener: () => void) =>
      listeners.add(listener)
    ),
    removeEventListener: vi.fn((_event: string, listener: () => void) =>
      listeners.delete(listener)
    ),
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  };
  vi.spyOn(window, "matchMedia").mockReturnValue(
    media as unknown as MediaQueryList
  );
  return {
    resize(next: boolean) {
      act(() => {
        media.matches = next;
        listeners.forEach(listener => listener());
      });
    },
    media,
  };
}

function Harness({
  live = false,
  onSelect = vi.fn(),
}: {
  live?: boolean;
  onSelect?: (result: SearchResult) => void;
}) {
  const [query, setQuery] = React.useState("");
  const results = (live ? liveResults : demoResults).filter(result =>
    result.label.toLowerCase().includes(query.trim().toLowerCase())
  );
  return (
    <GlobalSearch
      live={live}
      query={query}
      setQuery={setQuery}
      results={results}
      onSelect={onSelect}
    />
  );
}

function shortcut(key: "Control" | "Meta") {
  const event = new KeyboardEvent("keydown", {
    key: "k",
    ctrlKey: key === "Control",
    metaKey: key === "Meta",
    bubbles: true,
    cancelable: true,
  });
  act(() => {
    window.dispatchEvent(event);
  });
  return event;
}

describe("responsive global search DOM behavior (synthetic records only)", () => {
  it("replaces the narrow input with a labeled trigger and focuses the modal field", async () => {
    viewport(true);
    const user = userEvent.setup();
    render(<Harness />);
    const trigger = screen.getByRole("button", {
      name: "Open workspace search",
    });
    expect(trigger.classList.contains("mobile-search-trigger")).toBe(true);
    expect(trigger.getAttribute("aria-haspopup")).toBe("dialog");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("combobox")).toBeNull();
    await user.click(trigger);
    const dialog = screen.getByRole("dialog", {
      name: "Search your workspace",
    });
    expect(dialog.classList.contains("global-search-dialog")).toBe(true);
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    const input = within(dialog).getByRole("combobox", {
      name: "Search your workspace",
    });
    expect(document.activeElement).toBe(input);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(
      document.querySelectorAll("[data-global-search-input]")
    ).toHaveLength(1);
    expect(within(dialog).getByText(/demo workspace only/)).toBeTruthy();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("supports mobile results, keyboard selection, and restoration after selecting a record", async () => {
    viewport(true);
    const user = userEvent.setup();
    const selected = vi.fn();
    render(<Harness onSelect={selected} />);
    const trigger = screen.getByRole("button", {
      name: "Open workspace search",
    });
    await user.click(trigger);
    const input = screen.getByRole("combobox");
    await user.type(input, "Ada");
    const results = screen.getByRole("listbox", {
      name: "Demo record results",
    });
    expect(input.getAttribute("aria-controls")).toBe(results.id);
    await user.keyboard("{ArrowDown}");
    const option = screen.getByRole("option", { name: /Sample Ada/ });
    expect(input.getAttribute("aria-activedescendant")).toBe(option.id);
    expect(option.getAttribute("aria-selected")).toBe("true");
    await user.keyboard("{Enter}");
    expect(selected).toHaveBeenCalledExactlyOnceWith(demoResults[0]);
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("keeps the query on dismissal and offers mobile click selection on reopen", async () => {
    viewport(true);
    const user = userEvent.setup();
    const selected = vi.fn();
    render(<Harness onSelect={selected} />);
    const trigger = screen.getByRole("button", {
      name: "Open workspace search",
    });
    await user.click(trigger);
    await user.type(screen.getByRole("combobox"), "circle");
    await user.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    await user.click(trigger);
    expect((screen.getByRole("combobox") as HTMLInputElement).value).toBe(
      "circle"
    );
    await user.click(screen.getByRole("option", { name: /Sample circle/ }));
    expect(selected).toHaveBeenCalledExactlyOnceWith(demoResults[1]);
  });

  it.each(["Control", "Meta"] as const)(
    "opens one mobile dialog with %s K and restores the visible trigger",
    async modifier => {
      viewport(true);
      render(<Harness />);
      expect(shortcut(modifier).defaultPrevented).toBe(true);
      const dialog = screen.getByRole("dialog", {
        name: "Search your workspace",
      });
      expect(document.activeElement).toBe(within(dialog).getByRole("combobox"));
      shortcut(modifier);
      expect(screen.getAllByRole("dialog")).toHaveLength(1);
      expect(
        document.querySelectorAll("[data-global-search-input]")
      ).toHaveLength(1);
      await userEvent.setup().keyboard("{Escape}");
      await waitFor(() =>
        expect(document.activeElement).toBe(
          screen.getByRole("button", { name: "Open workspace search" })
        )
      );
    }
  );

  it.each(["Control", "Meta"] as const)(
    "retains the desktop input and %s K without opening a modal",
    async modifier => {
      viewport(false);
      const user = userEvent.setup();
      const selected = vi.fn();
      render(<Harness onSelect={selected} />);
      expect(
        screen.queryByRole("button", { name: "Open workspace search" })
      ).toBeNull();
      const input = screen.getByRole("combobox");
      expect(shortcut(modifier).defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(input);
      expect(screen.queryByRole("dialog")).toBeNull();
      await user.type(input, "Sample");
      await user.keyboard("{ArrowUp}");
      const option = screen.getByRole("option", { name: /Sample circle/ });
      expect(input.getAttribute("aria-activedescendant")).toBe(option.id);
      fireEvent.blur(input, { relatedTarget: option });
      expect(screen.getByRole("listbox")).toBeTruthy();
      input.focus();
      await user.keyboard("{Enter}");
      expect(selected).toHaveBeenCalledExactlyOnceWith(demoResults[1]);
      expect(screen.queryByRole("listbox")).toBeNull();
    }
  );

  it("labels live results as section navigation, not a source-wide record search", async () => {
    viewport(true);
    const user = userEvent.setup();
    const selected = vi.fn();
    render(<Harness live onSelect={selected} />);
    await user.click(
      screen.getByRole("button", { name: "Open workspace search" })
    );
    const input = screen.getByRole("combobox");
    expect(input.getAttribute("placeholder")).toBe("Find a workspace section…");
    expect(
      screen.getByText(
        /Search inside that section for authorized source records/
      )
    ).toBeTruthy();
    await user.type(input, "reports");
    expect(
      screen.getByRole("listbox", { name: "Workspace sections" })
    ).toBeTruthy();
    expect(screen.queryByText("DEMO RECORD RESULTS")).toBeNull();
    await user.click(screen.getByRole("option", { name: /Reports/ }));
    expect(selected).toHaveBeenCalledExactlyOnceWith(liveResults[0]);
    expect(selected.mock.calls[0][0].term).toBe("");
  });

  it.each([false, true])(
    "announces honest no-match wording in %s live mode",
    async live => {
      viewport(true);
      const user = userEvent.setup();
      render(<Harness live={live} />);
      await user.click(
        screen.getByRole("button", { name: "Open workspace search" })
      );
      await user.type(screen.getByRole("combobox"), "no synthetic match");
      expect(screen.getByRole("status").textContent).toMatch(
        live ? /No section matches/ : /No matches in demo users/
      );
    }
  );

  it("does not steal keyboard focus from another modal or a composing event", () => {
    viewport(true);
    const { rerender } = render(
      <>
        <Harness />
        <div role="dialog" aria-label="Main navigation">
          <button>Navigation focus</button>
        </div>
      </>
    );
    const navigationButton = screen.getByRole("button", {
      name: "Navigation focus",
    });
    navigationButton.focus();
    expect(shortcut("Meta").defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(navigationButton);
    expect(
      screen.queryByRole("dialog", { name: "Search your workspace" })
    ).toBeNull();
    rerender(<Harness />);
    const composing = new KeyboardEvent("keydown", {
      key: "k",
      metaKey: true,
      isComposing: true,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      window.dispatchEvent(composing);
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("uses one shortcut listener and unsubscribes it on unmount", () => {
    viewport(false);
    const add = vi.spyOn(window, "addEventListener");
    const remove = vi.spyOn(window, "removeEventListener");
    const { unmount } = render(<Harness />);
    const handlers = add.mock.calls.filter(([type]) => type === "keydown");
    expect(handlers).toHaveLength(1);
    unmount();
    expect(
      remove.mock.calls.some(
        ([type, handler]) => type === "keydown" && handler === handlers[0][1]
      )
    ).toBe(true);
  });

  it("switches presentation on resize without retaining a queued mobile dialog", async () => {
    const width = viewport(true);
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(
      screen.getByRole("button", { name: "Open workspace search" })
    );
    await user.type(screen.getByRole("combobox"), "Ada");
    width.resize(false);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getAllByRole("combobox")).toHaveLength(1);
    expect((screen.getByRole("combobox") as HTMLInputElement).value).toBe(
      "Ada"
    );
    width.resize(true);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Open workspace search" })
    ).toBeTruthy();
  });
});

describe("mobile search modal keyboard boundary", () => {
  it("traps Tab focus and refocuses its own field on Ctrl K", async () => {
    viewport(true);
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(
      screen.getByRole("button", { name: "Open workspace search" })
    );
    const input = screen.getByRole("combobox");
    await user.type(input, "Ada");
    await user.tab();
    expect(document.activeElement).toBe(
      screen.getByRole("option", { name: /Sample Ada/ })
    );
    await user.tab();
    const close = screen.getByRole("button", { name: "Close" });
    expect(document.activeElement).toBe(close);
    await user.tab();
    expect(document.activeElement).toBe(input);
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(close);
    expect(shortcut("Control").defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(input);
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
  });

  it("does not dismiss mobile search during IME composition", async () => {
    viewport(true);
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(
      screen.getByRole("button", { name: "Open workspace search" })
    );
    fireEvent.keyDown(screen.getByRole("combobox"), {
      key: "Escape",
      isComposing: true,
    });
    expect(
      screen.getByRole("dialog", { name: "Search your workspace" })
    ).toBeTruthy();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
