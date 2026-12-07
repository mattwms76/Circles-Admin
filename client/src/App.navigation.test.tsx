// Author: Grok
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Console } from "@/App";
import { createDemo } from "@/admin/demo";
import type { useAdmin } from "@/admin/useAdmin";

let admin: ReturnType<typeof useAdmin>;
vi.mock("@/admin/useAdmin", async importOriginal => ({
  ...(await importOriginal<typeof import("@/admin/useAdmin")>()),
  useAdmin: () => admin,
}));
// Diagnostic children expose the real search prop supplied by the shell.
vi.mock("@/pages/admin/DataWorkspace", () => ({
  default: ({ search }: { search: string }) => (
    <h2>Source record filter: {search || "EMPTY"}</h2>
  ),
}));
vi.mock("@/pages/admin/Operations", () => ({
  default: ({ search }: { search: string }) => (
    <h2>Demo record filter: {search || "EMPTY"}</h2>
  ),
}));
vi.mock("@/pages/admin/Dashboard", () => ({
  default: () => <h2>Synthetic dashboard</h2>,
}));
vi.mock("@/admin/SupabaseLogin", () => ({
  default: () => <div>Synthetic sign-in unavailable</div>,
}));

const dataFetches = () =>
  vi
    .mocked(fetch)
    .mock.calls.filter(
      ([url]) => !String(url).startsWith("/api/admin/workflow/")
    );

beforeEach(() => {
  const data = createDemo();
  data.connection.mode = "live";
  admin = {
    data,
    onAction: vi.fn().mockResolvedValue(undefined),
    status: { configured: false, message: "Synthetic offline status" },
    busy: false,
    sessionExpired: false,
    clearSessionExpired: vi.fn(),
    connectLive: vi.fn().mockResolvedValue(undefined),
    switchDemo: vi.fn(),
    resetDemo: vi.fn(),
    setDemoRole: vi.fn(),
    refresh: vi.fn().mockResolvedValue(undefined),
    logout: vi.fn().mockResolvedValue(undefined),
    pendingStepUp: null,
    dismissStepUp: vi.fn(),
    retryStepUp: vi.fn().mockResolvedValue(undefined),
  };
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockRejectedValue(new Error("Network forbidden in App navigation test"))
  );
});
afterEach(() => {
  expect(dataFetches()).toEqual([]);
  expect(admin.onAction).not.toHaveBeenCalled();
  cleanup();
  document
    .querySelectorAll("[data-navigation-test]")
    .forEach(link => link.remove());
  vi.unstubAllGlobals();
});
async function mountConsole(start: string) {
  window.history.replaceState({}, "", start);
  await act(async () => {
    render(<Console />);
  });
}
async function rawLink(to: string) {
  const link = document.createElement("a");
  link.href = to;
  link.textContent = "Open exact record";
  link.dataset.navigationTest = "true";
  document.body.appendChild(link);
  await act(async () => {
    fireEvent.click(link);
  });
  link.remove();
}
async function expectSourceFilter(value: string) {
  expect(
    await screen.findByRole("heading", {
      name: `Source record filter: ${value || "EMPTY"}`,
    })
  ).toBeTruthy();
}

describe("App accepted navigation record filters", () => {
  // Preserve the two original private integration-seam cases as regressions.
  it.each(["/settings", "/reports?record=first"])(
    "propagates an accepted raw record link from %s to the live source workspace",
    async start => {
      await mountConsole(start);
      if (start.startsWith("/reports")) await expectSourceFilter("first");
      await rawLink("/reports?record=7120");
      expect(window.location.pathname + window.location.search).toBe(
        "/reports?record=7120"
      );
      await expectSourceFilter("7120");
    }
  );

  it("initializes a decoded record filter for the direct Data workspace route", async () => {
    await mountConsole("/data?record=case%20%2F%207120");
    await expectSourceFilter("case / 7120");
  });

  it.each(["/data", "/users", "/reports"])(
    "updates and clears the source filter on accepted raw links to %s",
    async route => {
      await mountConsole("/reports?record=previous");
      await expectSourceFilter("previous");
      await rawLink(`${route}?record=next%20record`);
      await expectSourceFilter("next record");
      await rawLink(`${route}?tab=all`);
      expect(window.location.pathname + window.location.search).toBe(
        `${route}?tab=all`
      );
      await expectSourceFilter("");
      expect(screen.queryByText(/Record filter:/)).toBeNull();
    }
  );

  it.each(["pushState", "replaceState"] as const)(
    "updates and clears same-route record queries at accepted %s commits",
    async method => {
      await mountConsole("/reports?record=previous");
      await expectSourceFilter("previous");
      await act(async () => {
        window.history[method](
          { source: "accepted" },
          "",
          "/reports?record=next"
        );
      });
      await expectSourceFilter("next");
      expect(window.history.state.source).toBe("accepted");
      await act(async () => {
        window.history[method]({}, "", "/reports");
      });
      await expectSourceFilter("");
    }
  );

  it("restores and clears same-route URL filters on real Back and Forward commits", async () => {
    await mountConsole("/reports?record=first");
    await rawLink("/reports?record=second");
    await rawLink("/reports");
    await expectSourceFilter("");
    await act(async () => window.history.back());
    await expectSourceFilter("second");
    expect(window.location.search).toBe("?record=second");
    await act(async () => window.history.back());
    await expectSourceFilter("first");
    expect(window.location.search).toBe("?record=first");
    await act(async () => window.history.forward());
    await expectSourceFilter("second");
    await act(async () => window.history.forward());
    await expectSourceFilter("");
    expect(window.location.search).toBe("");
  });

  it("retains an explicit GlobalSearch term after commit and clears it only on later accepted navigation", async () => {
    admin.data.connection.mode = "demo";
    const user = userEvent.setup();
    await mountConsole("/settings?record=previous");
    const target = admin.data.users[0];
    const search = screen.getByRole("combobox", {
      name: "Search your workspace",
    });
    await user.type(search, target.name);
    await user.keyboard("{ArrowDown}{Enter}");
    expect(window.location.pathname + window.location.search).toBe("/users");
    await screen.findByRole("heading", {
      name: `Demo record filter: ${target.name}`,
    });
    // An unrelated shell render must not derive an empty filter from the URL.
    await user.type(search, "unrelated query");
    await waitFor(() =>
      expect(
        screen.getByRole("heading", {
          name: `Demo record filter: ${target.name}`,
        })
      ).toBeTruthy()
    );
    await rawLink("/users?tab=all");
    await screen.findByRole("heading", { name: "Demo record filter: EMPTY" });
  });
});
