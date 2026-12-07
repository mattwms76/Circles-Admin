// Author: Grok
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDemo } from "@/admin/demo";
import type { useAdmin } from "@/admin/useAdmin";
import { Console } from "@/App";

let admin: ReturnType<typeof useAdmin>;
vi.mock("@/admin/useAdmin", async importOriginal => ({
  ...(await importOriginal<typeof import("@/admin/useAdmin")>()),
  useAdmin: () => admin,
}));
vi.mock("@/admin/SupabaseLogin", () => ({
  default: () => <div>Sign-in unavailable in this synthetic test</div>,
}));
vi.mock("@/pages/admin/DataWorkspace", () => ({
  default: () => <h2>Synthetic source workspace</h2>,
}));

const dataFetches = () =>
  vi
    .mocked(fetch)
    .mock.calls.filter(
      ([url]) => !String(url).startsWith("/api/admin/workflow/")
    );

beforeEach(() => {
  window.history.replaceState({}, "", "/settings");
  admin = {
    data: createDemo(),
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
      .mockRejectedValue(new Error("Network forbidden in this UI regression"))
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
async function mountConsole() {
  let view: ReturnType<typeof render>;
  await act(async () => {
    view = render(<Console />);
  });
  return view!;
}
async function dirtySettings(user: ReturnType<typeof userEvent.setup>) {
  const field = await screen.findByRole("textbox", {
    name: "Application name",
  });
  await user.clear(field);
  await user.type(field, "Uncommitted branding draft");
  return field as HTMLInputElement;
}
async function choose(
  user: ReturnType<typeof userEvent.setup>,
  decision: "Keep editing" | "Discard and leave"
) {
  const dialog = await screen.findByRole("dialog", {
    name: "Discard unsaved settings?",
  });
  await user.click(within(dialog).getByRole("button", { name: decision }));
}

describe("Console guarded navigation", () => {
  it.each(["mouse", "Enter"])(
    "holds %s global search navigation; cancellation preserves the mounted draft and approval commits the captured record filter",
    async source => {
      const nativeConfirm = vi.spyOn(window, "confirm");
      const user = userEvent.setup();
      window.history.replaceState({}, "", "/settings?record=previous");
      await mountConsole();
      const field = await dirtySettings(user);
      const target = admin.data.users[0];
      const search = screen.getByRole("combobox", {
        name: "Search your workspace",
      });
      await user.type(search, target.name);
      if (source === "mouse")
        await user.click(
          screen.getByRole("option", { name: new RegExp(target.name) })
        );
      else await user.keyboard("{ArrowDown}{Enter}");
      await choose(user, "Keep editing");
      expect(window.location.pathname).toBe("/settings");
      expect(screen.getByRole("textbox", { name: "Application name" })).toBe(
        field
      );
      expect(field.value).toBe("Uncommitted branding draft");
      expect(nativeConfirm).not.toHaveBeenCalled();
      expect(screen.getByText(/Record filter: previous/)).toBeTruthy();
      // Mouse selection and Enter both retain a connected search opener.
      await waitFor(() => expect(document.activeElement).toBe(search));
      await user.click(search);
      await user.keyboard("{ArrowDown}{Enter}");
      await choose(user, "Discard and leave");
      await screen.findByRole("heading", { name: "Users" });
      expect(window.location.pathname).toBe("/users");
      expect(screen.getByRole("status", { name: "" }).textContent).toContain(
        `Record filter: ${target.name}`
      );
      expect(admin.onAction).not.toHaveBeenCalled();
      expect(dataFetches()).toEqual([]);
    }
  );

  it("retains a resolved anchor destination even if the clicked link changes while the dialog is open", async () => {
    const user = userEvent.setup();
    window.history.replaceState({}, "", "/settings?record=previous");
    await mountConsole();
    const field = await dirtySettings(user);
    const link = document.createElement("a");
    link.href = "/audit?record=original";
    link.textContent = "External-to-page audit link";
    document.body.appendChild(link);
    await user.click(link);
    expect(screen.getByText(/Record filter: previous/)).toBeTruthy();
    expect(screen.queryByText(/Record filter: original/)).toBeNull();
    link.href = "/users?record=changed";
    await choose(user, "Discard and leave");
    await screen.findByRole("heading", { name: "Audit log" });
    expect(window.location.pathname + window.location.search).toBe(
      "/audit?record=original"
    );
    expect(field.isConnected).toBe(false);
    expect(screen.getByText(/Record filter: original/)).toBeTruthy();
    expect(screen.queryByText(/Record filter: changed/)).toBeNull();
    link.remove();
  });

  it("guards sidebar Links without clearing a cancelled draft, then uses their intended section", async () => {
    const user = userEvent.setup();
    await mountConsole();
    const field = await dirtySettings(user);
    const link = within(
      screen.getByRole("navigation", { name: "Main navigation" })
    ).getByRole("link", { name: "Users" });
    await user.click(link);
    await choose(user, "Keep editing");
    expect(field.isConnected).toBe(true);
    expect(field.value).toBe("Uncommitted branding draft");
    await user.click(link);
    await choose(user, "Discard and leave");
    await screen.findByRole("heading", { name: "Users" });
    expect(window.location.pathname).toBe("/users");
    expect(screen.queryByText(/Record filter:/)).toBeNull();
  });

  it.each(["pushState", "replaceState"] as const)(
    "guards direct programmatic %s and preserves state until confirmation",
    async method => {
      const user = userEvent.setup();
      window.history.replaceState({}, "", "/settings?record=previous");
      await mountConsole();
      const field = await dirtySettings(user);
      await act(async () =>
        window.history[method]({ source: "synthetic" }, "", "/users?record=42")
      );
      await choose(user, "Keep editing");
      expect(window.location.pathname).toBe("/settings");
      expect(field.value).toBe("Uncommitted branding draft");
      expect(screen.getByText(/Record filter: previous/)).toBeTruthy();
      await act(async () =>
        window.history[method]({ source: "synthetic" }, "", "/users?record=42")
      );
      await choose(user, "Discard and leave");
      await screen.findByRole("heading", { name: "Users" });
      expect(window.location.search).toBe("?record=42");
      expect(window.history.state.source).toBe("synthetic");
      expect(screen.getByText(/Record filter: 42/)).toBeTruthy();
    }
  );

  it("guards real Back navigation without unmounting the draft, restores the entry on cancel, and confirms the original history destination", async () => {
    const user = userEvent.setup();
    window.history.replaceState({}, "", "/users?record=history");
    await mountConsole();
    await screen.findByRole("heading", { name: "Users" });
    const settings = within(
      screen.getByRole("navigation", { name: "Management navigation" })
    ).getByRole("link", { name: "Settings" });
    await user.click(settings);
    const field = await dirtySettings(user);
    await act(async () => window.history.back());
    await screen.findByRole("dialog", { name: "Discard unsaved settings?" });
    expect(field.isConnected).toBe(true);
    expect(screen.queryByText(/Record filter:/)).toBeNull();
    await choose(user, "Keep editing");
    await waitFor(() => expect(window.location.pathname).toBe("/settings"));
    expect(screen.getByRole("textbox", { name: "Application name" })).toBe(
      field
    );
    await act(async () => window.history.back());
    await choose(user, "Discard and leave");
    await screen.findByRole("heading", { name: "Users" });
    expect(window.location.pathname).toBe("/users");
    expect(screen.getByText(/Record filter: history/)).toBeTruthy();
    await act(async () => window.history.forward());
    await screen.findByRole("textbox", { name: "Application name" });
    expect(window.location.pathname).toBe("/settings");
    expect(screen.queryByText(/Record filter:/)).toBeNull();
  });

  it("guards Forward from a dirty Settings entry and restores its mounted draft on cancellation", async () => {
    const user = userEvent.setup();
    window.history.replaceState({}, "", "/settings?record=previous");
    await mountConsole();
    await screen.findByRole("textbox", { name: "Application name" });
    await act(async () =>
      window.history.pushState(
        { source: "forward-target" },
        "",
        "/users?record=42"
      )
    );
    await screen.findByRole("heading", { name: "Users" });
    await act(async () => window.history.back());
    const field = await dirtySettings(user);
    await act(async () => window.history.forward());
    await choose(user, "Keep editing");
    await waitFor(() => expect(window.location.pathname).toBe("/settings"));
    expect(screen.getByRole("textbox", { name: "Application name" })).toBe(
      field
    );
    expect(field.value).toBe("Uncommitted branding draft");
    expect(screen.getByText(/Record filter: previous/)).toBeTruthy();
    await act(async () => window.history.forward());
    await choose(user, "Discard and leave");
    await screen.findByRole("heading", { name: "Users" });
    expect(window.history.state.source).toBe("forward-target");
    expect(screen.getByText(/Record filter: 42/)).toBeTruthy();
  });

  it.each(["/settings?record=next", "/settings?tab=branding"])(
    "holds a same-route query destination %s without changing the cancelled draft or filter",
    async destination => {
      const user = userEvent.setup();
      window.history.replaceState({}, "", "/settings?record=previous");
      await mountConsole();
      const field = await dirtySettings(user);
      await act(async () => window.history.pushState({}, "", destination));
      expect(screen.getByText(/Record filter: previous/)).toBeTruthy();
      await choose(user, "Keep editing");
      expect(window.location.search).toBe("?record=previous");
      expect(screen.getByRole("textbox", { name: "Application name" })).toBe(
        field
      );
      expect(field.value).toBe("Uncommitted branding draft");
      await act(async () => window.history.pushState({}, "", destination));
      await choose(user, "Discard and leave");
      expect(window.location.pathname + window.location.search).toBe(
        destination
      );
      if (destination.includes("record="))
        expect(screen.getByText(/Record filter: next/)).toBeTruthy();
      else expect(screen.queryByText(/Record filter:/)).toBeNull();
      expect(admin.onAction).not.toHaveBeenCalled();
    }
  );

  it("does not adopt a pending pre-shell history URL's record filter before approval", async () => {
    const user = userEvent.setup();
    const replace = window.history.replaceState;
    window.history.replaceState({}, "", "/settings?record=previous");
    await mountConsole();
    const field = await dirtySettings(user);
    const pop = async () => {
      await act(async () => {
        replace.call(
          window.history,
          { source: "pre-shell" },
          "",
          "/users?record=42"
        );
        expect(screen.getByText(/Record filter: previous/)).toBeTruthy();
        fireEvent(window, new PopStateEvent("popstate"));
      });
    };
    await pop();
    await choose(user, "Keep editing");
    expect(window.location.search).toBe("?record=previous");
    expect(screen.getByRole("textbox", { name: "Application name" })).toBe(
      field
    );
    expect(field.value).toBe("Uncommitted branding draft");
    expect(screen.getByText(/Record filter: previous/)).toBeTruthy();
    await pop();
    await choose(user, "Discard and leave");
    await screen.findByRole("heading", { name: "Users" });
    expect(window.location.search).toBe("?record=42");
    expect(screen.getByText(/Record filter: 42/)).toBeTruthy();
    expect(dataFetches()).toEqual([]);
  });

  it("cancels an old draft's pending navigation when the account owner changes", async () => {
    const user = userEvent.setup();
    const view = await mountConsole();
    const field = await dirtySettings(user);
    const search = screen.getByRole("combobox", {
      name: "Search your workspace",
    });
    await user.type(search, admin.data.users[0].name);
    await user.keyboard("{ArrowDown}{Enter}");
    await screen.findByRole("dialog", { name: "Discard unsaved settings?" });
    const next = createDemo();
    next.actor.id = "synthetic-other-operator";
    next.actor.operatorId = "synthetic-other-operator";
    admin.data = next;
    await act(async () => view.rerender(<Console />));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(window.location.pathname).toBe("/settings");
    expect(field.isConnected).toBe(false);
    expect(
      (
        screen.getByRole("textbox", {
          name: "Application name",
        }) as HTMLInputElement
      ).value
    ).toBe(next.settings.appName);
    expect(screen.queryByText(/Record filter:/)).toBeNull();
  });

  it("retains beforeunload protection only while dirty and avoids guarding same-page fragment links", async () => {
    const user = userEvent.setup();
    await mountConsole();
    const field = await dirtySettings(user);
    const fragment = document.createElement("a");
    fragment.href = "#main-content";
    fragment.textContent = "Same-page fragment";
    document.body.appendChild(fragment);
    await user.click(fragment);
    await waitFor(() => expect(window.location.hash).toBe("#main-content"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(field.isConnected).toBe(true);
    fragment.remove();
    const unload = new Event("beforeunload", { cancelable: true });
    fireEvent(window, unload);
    expect(unload.defaultPrevented).toBe(true);
    await user.click(screen.getByRole("button", { name: "Reset changes" }));
    const cleanUnload = new Event("beforeunload", { cancelable: true });
    fireEvent(window, cleanUnload);
    expect(cleanUnload.defaultPrevented).toBe(false);
  });

  it("keeps live section search distinct from demo record search and discards only after approval", async () => {
    const user = userEvent.setup();
    admin.data.connection.mode = "live";
    await mountConsole();
    await dirtySettings(user);
    const search = screen.getByRole("combobox", {
      name: "Search your workspace",
    });
    await user.type(search, "Users");
    await user.keyboard("{ArrowDown}{Enter}");
    await choose(user, "Discard and leave");
    await screen.findByRole("heading", { name: "Synthetic source workspace" });
    expect(window.location.pathname).toBe("/users");
    expect(screen.queryByText(/Record filter:/)).toBeNull();
    expect(dataFetches()).toEqual([]);
  });

  it("names the visible Account control descriptively, uses a decorative icon instead of initials, and retains connection dialog focus restoration", async () => {
    const user = userEvent.setup();
    await mountConsole();
    await screen.findByRole("textbox", { name: "Application name" });
    const account = screen.getByRole("button", {
      name: "Account and workspace settings",
    });
    expect(within(account).getByText("Account")).toBeTruthy();
    expect(account.textContent).toBe("Account");
    const decorativeIcon = account.querySelector('svg[aria-hidden="true"]');
    expect(decorativeIcon).not.toBeNull();
    expect(decorativeIcon?.textContent).toBe("");
    await user.click(account);
    const dialog = await screen.findByRole("dialog", {
      name: "Your Circles workspace",
    });
    expect(dialog.contains(document.activeElement)).toBe(true);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(document.activeElement).toBe(account));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
