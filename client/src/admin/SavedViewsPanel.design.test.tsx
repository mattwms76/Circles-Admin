// Author: Grok
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  SavedView,
  SavedViewIdentity,
} from "@shared/enhancements/saved-views";
import {
  SavedViewsPanel,
  type SavedViewsPanelProps,
  type SharedSavedViewRow,
} from "./SavedViewsPanel";
import { savedViewsStorageKey, writeSavedViews } from "./saved-views";
import { api } from "./useAdmin";

vi.mock("./useAdmin", () => ({ api: vi.fn() }));
const apiMock = vi.mocked(api);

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

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function row(overrides: Partial<SharedSavedViewRow> = {}): SharedSavedViewRow {
  return {
    id: "team-view",
    name: "Team circle triage",
    ...current,
    shared: true,
    ownerOperatorId: "operator-two",
    ownerName: "Synthetic colleague",
    updatedAt: "2026-12-05T12:00:00Z",
    ...overrides,
  };
}

function localView(overrides: Partial<SavedView> = {}): SavedView {
  return {
    id: "local-view",
    name: "Local circle triage",
    ...current,
    ...overrides,
  };
}

function panel(overrides: Partial<SavedViewsPanelProps> = {}) {
  return (
    <SavedViewsPanel
      identity={owner}
      current={current}
      onLoad={async () => {}}
      {...overrides}
    />
  );
}

function team() {
  return within(screen.getByRole("region", { name: "Team saved views" }));
}

async function settle<T>(request: ReturnType<typeof deferred<T>>, value: T) {
  await act(async () => {
    request.resolve(value);
    await request.promise;
  });
}

beforeEach(() => {
  window.localStorage.clear();
  apiMock.mockReset();
  apiMock.mockResolvedValue({ views: [] });
});

describe("SavedViewsPanel design — synthetic API responses only", () => {
  it("shows pending team loading, not an empty library, while local emptiness stays independent", async () => {
    const request = deferred<{ views: SharedSavedViewRow[] }>();
    apiMock.mockReturnValueOnce(request.promise);
    render(panel());

    expect(team().getByText("Loading team saved views…")).toBeTruthy();
    expect(team().queryByText(/No team-shared views/)).toBeNull();
    expect(screen.getByText(/No local saved views/)).toBeTruthy();
    expect(
      team()
        .getByText("Loading team saved views…")
        .parentElement?.getAttribute("aria-busy")
    ).toBe("true");

    await settle(request, { views: [] });
    expect(team().queryByText("Loading team saved views…")).toBeNull();
    expect(
      team().getByText(
        "No team-shared views are available to this account and role."
      )
    ).toBeTruthy();
  });

  it("distinguishes list failure from empty and retries through loading to a populated library", async () => {
    apiMock.mockRejectedValueOnce(new Error("Synthetic list unavailable"));
    const retry = deferred<{ views: SharedSavedViewRow[] }>();
    apiMock.mockReturnValueOnce(retry.promise);
    const user = userEvent.setup();
    render(panel());

    expect(
      await screen.findByText(
        /Team saved views could not be loaded. Synthetic list unavailable/
      )
    ).toBeTruthy();
    expect(team().queryByText(/No team-shared views/)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    await user.click(
      team().getByRole("button", { name: "Retry team saved views" })
    );
    expect(team().getByText("Loading team saved views…")).toBeTruthy();
    expect(team().queryByText(/Synthetic list unavailable/)).toBeNull();
    await settle(retry, { views: [row()] });
    expect(team().getByText("Team circle triage")).toBeTruthy();
    expect(
      team().queryByRole("button", { name: "Retry team saved views" })
    ).toBeNull();
  });

  it("makes browser and team scope, shared fields, and authority explicit", async () => {
    render(panel());
    await screen.findByText(/No team-shared views/);
    expect(
      screen.getByRole("heading", { name: "Browser-local views" })
    ).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: "Team-shared views" })
    ).toBeTruthy();
    expect(
      screen.getByText(/not team-shared or synchronized to another browser/)
    ).toBeTruthy();
    expect(
      team().getByText(
        /view name, table, query, scope ID, and page limit on the admin server, with owner and update metadata/
      )
    ).toBeTruthy();
    expect(
      team().getByText(/sharing never grants record access or circle authority/)
    ).toBeTruthy();
    expect(
      team().getByText(
        /Server-view renaming is not supported by the current API/
      )
    ).toBeTruthy();
  });

  it("never calls the team API in demo and local save persists only bounded preference fields", async () => {
    const user = userEvent.setup();
    const identity: SavedViewIdentity = { ...owner, mode: "demo" };
    const withExtras = {
      ...current,
      rows: [{ private: "not persisted" }],
      notes: "not persisted",
    };
    render(panel({ identity, current: withExtras }));
    expect(apiMock).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("region", { name: "Team saved views" })
    ).toBeNull();
    expect(
      screen.getByText(/Demo mode uses browser-local views only/)
    ).toBeTruthy();
    await user.type(
      screen.getByLabelText("Save current view"),
      "Personal shortcut"
    );
    await user.click(screen.getByRole("button", { name: "Save current view" }));
    expect(screen.getByRole("status").textContent).toContain(
      "only in this browser. It was not shared with the team"
    );
    const persisted = JSON.parse(
      window.localStorage.getItem(savedViewsStorageKey(identity))!
    );
    expect(Object.keys(persisted[0]).sort()).toEqual([
      "id",
      "limit",
      "name",
      "q",
      "scope",
      "table",
    ]);
    expect(JSON.stringify(persisted)).not.toContain("not persisted");
    expect(apiMock).not.toHaveBeenCalled();
  });

  it("keeps browser rename/delete feedback local and makes no server mutations", async () => {
    writeSavedViews(owner, [localView()]);
    const user = userEvent.setup();
    render(panel());
    await screen.findByText(/No team-shared views/);
    await user.click(
      screen.getByRole("button", { name: "Rename Local circle triage" })
    );
    const input = screen.getByLabelText("Rename Local circle triage");
    await user.clear(input);
    await user.type(input, "Renamed locally");
    await user.click(screen.getByRole("button", { name: "Save name" }));
    expect(screen.getByRole("status").textContent).toContain(
      "Renamed browser-local view"
    );
    expect(screen.getByRole("status").textContent).toContain(
      "Team-shared views are unchanged"
    );
    await user.click(
      screen.getByRole("button", { name: "Delete Renamed locally" })
    );
    expect(screen.getByRole("status").textContent).toContain(
      "Deleted browser-local view"
    );
    expect(apiMock).toHaveBeenCalledTimes(1);
  });

  it("shares only exact existing payload fields and reloads with loading after successful share", async () => {
    const mutation = deferred<SharedSavedViewRow>();
    const refresh = deferred<{ views: SharedSavedViewRow[] }>();
    apiMock
      .mockResolvedValueOnce({ views: [row()] })
      .mockReturnValueOnce(mutation.promise)
      .mockReturnValueOnce(refresh.promise);
    const user = userEvent.setup();
    render(panel());
    await screen.findByText("Team circle triage");
    await user.type(
      screen.getByLabelText("Save current view"),
      "Shared shortcut"
    );
    await user.click(
      screen.getByRole("button", { name: "Share with the team" })
    );
    expect(
      screen.getByRole("button", { name: "Sharing…" }).getAttribute("disabled")
    ).not.toBeNull();
    const [path, options] = apiMock.mock.calls[1];
    expect(path).toBe("/api/admin/saved-views");
    expect(options?.method).toBe("POST");
    expect(options?.headers).toEqual({
      "Content-Type": "application/json",
      "x-circles-admin": "1",
    });
    expect(JSON.parse(String(options?.body))).toEqual({
      name: "Shared shortcut",
      ...current,
      shared: true,
    });
    await settle(
      mutation,
      row({ name: "Shared shortcut", ownerOperatorId: owner.operatorId })
    );
    expect(team().getByText("Loading team saved views…")).toBeTruthy();
    expect(team().queryByText("Team circle triage")).toBeNull();
    expect(team().queryByText(/No team-shared views/)).toBeNull();
    expect(
      screen.getByText(
        /Only view preferences were shared; record access is unchanged/
      )
    ).toBeTruthy();
    expect(
      (screen.getByLabelText("Save current view") as HTMLInputElement).value
    ).toBe("");
    await settle(refresh, { views: [row({ name: "Shared shortcut" })] });
    expect(team().getByText("Shared shortcut")).toBeTruthy();
    expect(apiMock).toHaveBeenCalledTimes(3);
  });

  it("does not confuse successful sharing with a failed post-share list refresh", async () => {
    apiMock
      .mockResolvedValueOnce({ views: [] })
      .mockResolvedValueOnce(row({ name: "Shared shortcut" }))
      .mockRejectedValueOnce(new Error("Synthetic refresh failed"));
    const user = userEvent.setup();
    render(panel());
    await screen.findByText(/No team-shared views/);
    await user.type(
      screen.getByLabelText("Save current view"),
      "Shared shortcut"
    );
    await user.click(
      screen.getByRole("button", { name: "Share with the team" })
    );
    expect(
      await screen.findByText(/Shared “Shared shortcut” with the team/)
    ).toBeTruthy();
    expect(team().getByText(/Synthetic refresh failed/)).toBeTruthy();
    expect(
      team().getByRole("button", { name: "Retry team saved views" })
    ).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("deletes only owned server views through the existing endpoint, then reloads with loading", async () => {
    const owned = row({
      id: "owned-team",
      name: "Owned team shortcut",
      ownerOperatorId: owner.operatorId,
    });
    const deletion = deferred<{ ok: true }>();
    const refresh = deferred<{ views: SharedSavedViewRow[] }>();
    apiMock
      .mockResolvedValueOnce({ views: [owned, row()] })
      .mockReturnValueOnce(deletion.promise)
      .mockReturnValueOnce(refresh.promise);
    const user = userEvent.setup();
    render(panel());
    await screen.findByText("Owned team shortcut");
    expect(
      team().queryByRole("button", {
        name: "Delete team-shared view Team circle triage",
      })
    ).toBeNull();
    expect(
      team().getByText("Only the owner can delete this view.")
    ).toBeTruthy();
    await user.click(
      team().getByRole("button", {
        name: "Delete team-shared view Owned team shortcut",
      })
    );
    const [path, options] = apiMock.mock.calls[1];
    expect(path).toBe("/api/admin/saved-views/delete");
    expect(options?.method).toBe("POST");
    expect(JSON.parse(String(options?.body))).toEqual({ id: "owned-team" });
    await settle(deletion, { ok: true });
    expect(team().getByText("Loading team saved views…")).toBeTruthy();
    expect(team().queryByText("Owned team shortcut")).toBeNull();
    expect(
      screen.getByText(/Deleted team-shared view “Owned team shortcut”/)
    ).toBeTruthy();
    await settle(refresh, { views: [row()] });
    expect(team().getByText("Team circle triage")).toBeTruthy();
  });

  it("keeps existing account-only server rows separate from the team library and filters foreign private rows", async () => {
    apiMock.mockResolvedValueOnce({
      views: [
        row(),
        row({
          id: "account-only",
          name: "Personal server preference",
          shared: false,
          ownerOperatorId: owner.operatorId,
        }),
        row({
          id: "foreign-private",
          name: "Do not show foreign private",
          shared: false,
        }),
      ],
    });
    render(panel());
    await screen.findByText("Personal server preference");
    expect(
      within(
        screen.getByRole("list", { name: "Saved team-shared views" })
      ).queryByText("Personal server preference")
    ).toBeNull();
    expect(
      within(
        screen.getByRole("region", { name: "Account-only server views" })
      ).getByText("Personal server preference")
    ).toBeTruthy();
    expect(screen.queryByText("Do not show foreign private")).toBeNull();
  });

  it("loads only navigation preferences and never passes owner metadata or response rows to the parent", async () => {
    const onLoad = vi.fn(async (_view: SavedView) => {});
    apiMock.mockResolvedValueOnce({ views: [row()] });
    const user = userEvent.setup();
    render(panel({ onLoad }));
    await screen.findByText("Team circle triage");
    await user.click(team().getByRole("button", { name: "Load" }));
    expect(onLoad).toHaveBeenCalledWith({
      id: "team-view",
      name: "Team circle triage",
      ...current,
    });
    expect(Object.keys(onLoad.mock.calls[0][0]).sort()).toEqual([
      "id",
      "limit",
      "name",
      "q",
      "scope",
      "table",
    ]);
    expect(
      screen.getByText(/Pagination was reset by the data workspace/)
    ).toBeTruthy();
  });

  it("respects current narrower table access without treating a shared scope as authority", async () => {
    const onLoad = vi.fn(async () => {});
    apiMock.mockResolvedValueOnce({ views: [row()] });
    render(panel({ onLoad, accessibleTables: ["profiles"] }));
    await screen.findByText("Team circle triage");
    expect(
      (team().getByRole("button", { name: "Load" }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
    expect(
      team().getByText(/Not loadable with your current role or table policy/)
    ).toBeTruthy();
    expect(onLoad).not.toHaveBeenCalled();
  });

  it("ignores a late old-account list result and clears old preferences and drafts immediately", async () => {
    const first = deferred<{ views: SharedSavedViewRow[] }>();
    const second = deferred<{ views: SharedSavedViewRow[] }>();
    apiMock
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    writeSavedViews(owner, [localView()]);
    const rendered = render(panel());
    fireEvent.change(screen.getByLabelText("Save current view"), {
      target: { value: "Old private draft" },
    });
    const firstSignal = apiMock.mock.calls[0][1]?.signal;
    rendered.rerender(
      panel({ identity: { ...owner, operatorId: "operator-next" } })
    );
    expect(firstSignal?.aborted).toBe(true);
    expect(screen.queryByText("Local circle triage")).toBeNull();
    expect(
      (screen.getByLabelText("Save current view") as HTMLInputElement).value
    ).toBe("");
    await settle(first, { views: [row({ name: "Late old-account result" })] });
    expect(screen.queryByText("Late old-account result")).toBeNull();
    expect(team().getByText("Loading team saved views…")).toBeTruthy();
    await settle(second, { views: [row({ name: "Current account result" })] });
    expect(team().getByText("Current account result")).toBeTruthy();
  });

  it("does not resurrect a stale request when the account returns A → B → A", async () => {
    const first = deferred<{ views: SharedSavedViewRow[] }>();
    const second = deferred<{ views: SharedSavedViewRow[] }>();
    const third = deferred<{ views: SharedSavedViewRow[] }>();
    apiMock
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
      .mockReturnValueOnce(third.promise);
    const rendered = render(panel());
    rendered.rerender(
      panel({ identity: { ...owner, operatorId: "operator-next" } })
    );
    rendered.rerender(panel());
    await settle(third, { views: [row({ name: "Fresh A result" })] });
    await settle(first, { views: [row({ name: "Old A result" })] });
    await settle(second, { views: [row({ name: "Old B result" })] });
    expect(team().getByText("Fresh A result")).toBeTruthy();
    expect(screen.queryByText("Old A result")).toBeNull();
    expect(screen.queryByText("Old B result")).toBeNull();
  });

  it("clears old role state while a new role library is pending and explains analyst visibility", async () => {
    const next = deferred<{ views: SharedSavedViewRow[] }>();
    apiMock
      .mockResolvedValueOnce({ views: [row()] })
      .mockReturnValueOnce(next.promise);
    const rendered = render(panel());
    await screen.findByText("Team circle triage");
    rendered.rerender(panel({ identity: { ...owner, role: "analyst" } }));
    expect(screen.queryByText("Team circle triage")).toBeNull();
    expect(team().getByText("Loading team saved views…")).toBeTruthy();
    expect(
      team().getByText(/analyst role can list only your own server views/)
    ).toBeTruthy();
    await settle(next, { views: [] });
    expect(team().getByText(/No team-shared views/)).toBeTruthy();
  });

  it("defensively excludes other operators’ shared preferences for an analyst", async () => {
    apiMock.mockResolvedValueOnce({
      views: [
        row(),
        row({
          name: "My shared preference",
          ownerOperatorId: owner.operatorId,
        }),
      ],
    });
    render(panel({ identity: { ...owner, role: "analyst" } }));
    await screen.findByText("My shared preference");
    expect(screen.queryByText("Team circle triage")).toBeNull();
  });

  it("hides live library on demo switch and ignores a late live failure", async () => {
    const first = deferred<{ views: SharedSavedViewRow[] }>();
    apiMock.mockReturnValueOnce(first.promise);
    const rendered = render(panel());
    rendered.rerender(panel({ identity: { ...owner, mode: "demo" } }));
    await act(async () => {
      first.reject(new Error("Late live error"));
      await Promise.resolve();
    });
    expect(
      screen.queryByRole("region", { name: "Team saved views" })
    ).toBeNull();
    expect(screen.queryByText(/Late live error/)).toBeNull();
    expect(apiMock).toHaveBeenCalledTimes(1);
  });

  it("ignores an old account's completed share without clearing the next account's draft or refreshing it", async () => {
    const mutation = deferred<SharedSavedViewRow>();
    apiMock
      .mockResolvedValueOnce({ views: [] })
      .mockReturnValueOnce(mutation.promise)
      .mockResolvedValueOnce({ views: [] });
    const user = userEvent.setup();
    const rendered = render(panel());
    await screen.findByText(/No team-shared views/);
    await user.type(
      screen.getByLabelText("Save current view"),
      "Old account share"
    );
    await user.click(
      screen.getByRole("button", { name: "Share with the team" })
    );
    const signal = apiMock.mock.calls[1][1]?.signal;
    rendered.rerender(
      panel({ identity: { ...owner, operatorId: "operator-next" } })
    );
    fireEvent.change(screen.getByLabelText("Save current view"), {
      target: { value: "Next account draft" },
    });
    await settle(mutation, row({ name: "Old account share" }));
    expect(signal?.aborted).toBe(true);
    expect(apiMock).toHaveBeenCalledTimes(3);
    expect(
      (screen.getByLabelText("Save current view") as HTMLInputElement).value
    ).toBe("Next account draft");
    expect(screen.queryByText(/Shared “Old account share”/)).toBeNull();
    expect(
      (
        screen.getByRole("button", {
          name: "Share with the team",
        }) as HTMLButtonElement
      ).disabled
    ).toBe(false);
  });

  it("does not clear a new scope's draft on late share completion, but refreshes the identity-wide library", async () => {
    const mutation = deferred<SharedSavedViewRow>();
    apiMock
      .mockResolvedValueOnce({ views: [] })
      .mockReturnValueOnce(mutation.promise)
      .mockResolvedValueOnce({ views: [] });
    const user = userEvent.setup();
    const rendered = render(panel());
    await screen.findByText(/No team-shared views/);
    await user.type(
      screen.getByLabelText("Save current view"),
      "Scope 42 share"
    );
    await user.click(
      screen.getByRole("button", { name: "Share with the team" })
    );
    rendered.rerender(panel({ current: { ...current, scope: "84" } }));
    fireEvent.change(screen.getByLabelText("Save current view"), {
      target: { value: "Scope 84 draft" },
    });
    await settle(mutation, row({ name: "Scope 42 share" }));
    expect(
      (screen.getByLabelText("Save current view") as HTMLInputElement).value
    ).toBe("Scope 84 draft");
    expect(screen.queryByText(/Shared “Scope 42 share”/)).toBeNull();
    expect(apiMock).toHaveBeenCalledTimes(3);
  });

  it("does not overwrite edits made during a share in the same scope", async () => {
    const mutation = deferred<SharedSavedViewRow>();
    apiMock
      .mockResolvedValueOnce({ views: [] })
      .mockReturnValueOnce(mutation.promise)
      .mockResolvedValueOnce({ views: [] });
    const user = userEvent.setup();
    render(panel());
    await screen.findByText(/No team-shared views/);
    await user.type(
      screen.getByLabelText("Save current view"),
      "Submitted name"
    );
    await user.click(
      screen.getByRole("button", { name: "Share with the team" })
    );
    fireEvent.change(screen.getByLabelText("Save current view"), {
      target: { value: "New unsaved name" },
    });
    await settle(mutation, row({ name: "Submitted name" }));
    expect(
      (screen.getByLabelText("Save current view") as HTMLInputElement).value
    ).toBe("New unsaved name");
  });

  it("aborts requests on unmount and does not refetch after a late mutation resolves", async () => {
    const mutation = deferred<SharedSavedViewRow>();
    apiMock
      .mockResolvedValueOnce({ views: [] })
      .mockReturnValueOnce(mutation.promise);
    const user = userEvent.setup();
    const rendered = render(panel());
    await screen.findByText(/No team-shared views/);
    await user.type(
      screen.getByLabelText("Save current view"),
      "Unmounted share"
    );
    await user.click(
      screen.getByRole("button", { name: "Share with the team" })
    );
    const listSignal = apiMock.mock.calls[0][1]?.signal;
    const mutationSignal = apiMock.mock.calls[1][1]?.signal;
    rendered.unmount();
    expect(listSignal?.aborted).toBe(true);
    expect(mutationSignal?.aborted).toBe(true);
    await settle(mutation, row({ name: "Unmounted share" }));
    expect(apiMock).toHaveBeenCalledTimes(2);
  });

  it("ignores a late parent load result after identity change", async () => {
    const load = deferred<void>();
    const onLoad = vi.fn(() => load.promise);
    writeSavedViews(owner, [localView()]);
    const user = userEvent.setup();
    const rendered = render(panel({ onLoad }));
    await screen.findByText(/No team-shared views/);
    await user.click(screen.getByRole("button", { name: "Load" }));
    rendered.rerender(panel({ identity: { ...owner, role: "admin" }, onLoad }));
    await settle(load, undefined);
    expect(screen.queryByText(/Loaded “Local circle triage”/)).toBeNull();
    expect(screen.queryByText("Local circle triage")).toBeNull();
  });

  it("allows the parent’s intended saved-context transition before load success", async () => {
    const load = deferred<void>();
    const onLoad = vi.fn(() => load.promise);
    writeSavedViews(owner, [localView({ scope: "84" })]);
    const user = userEvent.setup();
    const rendered = render(panel({ onLoad }));
    await screen.findByText(/No team-shared views/);
    await user.click(screen.getByRole("button", { name: "Load" }));
    rendered.rerender(panel({ current: { ...current, scope: "84" }, onLoad }));
    expect(
      (screen.getByRole("button", { name: "Load" }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
    await settle(load, undefined);
    expect(screen.getByText(/Loaded “Local circle triage”/)).toBeTruthy();
  });

  it("ignores stale scope load completion even after returning to the original scope", async () => {
    const load = deferred<void>();
    const onLoad = vi.fn(() => load.promise);
    writeSavedViews(owner, [localView()]);
    const user = userEvent.setup();
    const rendered = render(panel({ onLoad }));
    await screen.findByText(/No team-shared views/);
    await user.click(screen.getByRole("button", { name: "Load" }));
    rendered.rerender(panel({ current: { ...current, scope: "84" }, onLoad }));
    rendered.rerender(panel({ onLoad }));
    expect(
      (screen.getByRole("button", { name: "Load" }) as HTMLButtonElement)
        .disabled
    ).toBe(false);
    await settle(load, undefined);
    expect(screen.queryByText(/Loaded “Local circle triage”/)).toBeNull();
  });

  it("preserves the existing 200-view server-list ceiling", async () => {
    apiMock.mockResolvedValueOnce({
      views: Array.from({ length: 201 }, (_, index) =>
        row({ id: `team-${index}`, name: `Synthetic view ${index}` })
      ),
    });
    render(panel());
    await screen.findByText("Synthetic view 199");
    expect(screen.queryByText("Synthetic view 200")).toBeNull();
    await waitFor(() =>
      expect(team().getAllByRole("listitem")).toHaveLength(200)
    );
  });
});
