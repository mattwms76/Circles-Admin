// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { createElement, Fragment } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminAction } from "@shared/admin";
import { createDemo } from "../../client/src/admin/demo";
import { useAdmin } from "../../client/src/admin/useAdmin";
import Operations from "../../client/src/pages/admin/Operations";

const toast = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  warning: vi.fn(),
}));
vi.mock("sonner", () => ({ toast }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => {
    resolve = done;
  });
  return { promise, resolve };
}
function response(payload: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
  } as Response;
}
function liveSnapshot(
  name = "Original branding",
  role: "admin" | "moderator" = "admin"
) {
  const data = createDemo();
  data.actor = {
    ...data.actor,
    id: "operator-a",
    operatorId: "operator-a",
    role,
  };
  data.connection = {
    mode: "live",
    ready: true,
    writesReady: true,
    message: "Synthetic workspace",
  };
  data.settings = { ...data.settings, appName: name };
  return data;
}
function action(): AdminAction {
  const data = liveSnapshot();
  return {
    type: "settings.update",
    expectedSettings: data.settings,
    value: { ...data.settings, appName: "Updated branding" },
    note: "Synthetic settings change",
  };
}
function route(input: RequestInfo | URL) {
  return String(input);
}
function setup(
  extra: (path: string, init?: RequestInit) => Promise<Response> | undefined
) {
  const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const path = route(input);
    const override = extra(path, init);
    if (override) return override;
    if (path === "/api/admin/status")
      return Promise.resolve(
        response({ configured: true, message: "Synthetic status" })
      );
    if (path === "/api/admin/session" || path === "/api/admin/logout")
      return Promise.resolve(response({}));
    if (path === "/api/admin/snapshot")
      return Promise.resolve(response(liveSnapshot()));
    throw new Error(`Unexpected synthetic route: ${path}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
async function connected() {
  const hook = renderHook(() => useAdmin());
  await act(async () => {
    await hook.result.current.connectLive();
  });
  expect(hook.result.current.data.connection.mode).toBe("live");
  toast.success.mockClear();
  return hook;
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("settings action and refresh lifecycle", () => {
  it("rejects refresh and duplicate writes without aborting an admitted save, then returns confirmed settings", async () => {
    const write = deferred<Response>();
    let signal: AbortSignal | null | undefined;
    let snapshots = 0;
    const fetchMock = setup((path, init) => {
      if (path === "/api/admin/action") {
        signal = init?.signal;
        return write.promise;
      }
      if (path === "/api/admin/snapshot") {
        snapshots++;
        return Promise.resolve(
          response(
            liveSnapshot(
              snapshots === 1 ? "Original branding" : "Updated branding"
            )
          )
        );
      }
    });
    const { result } = await connected();
    let saved!: ReturnType<typeof result.current.onAction>;
    act(() => {
      saved = result.current.onAction(action());
    });
    await expect(result.current.refresh()).rejects.toMatchObject({
      code: "busy",
    });
    await expect(result.current.onAction(action())).rejects.toMatchObject({
      code: "busy",
    });
    expect(signal?.aborted).toBe(false);
    expect(
      fetchMock.mock.calls.filter(
        ([input]) => route(input) === "/api/admin/action"
      )
    ).toHaveLength(1);
    write.resolve(response({ action: "settings.update" }));
    await act(async () => {
      expect((await saved).settings.appName).toBe("Updated branding");
    });
    expect(result.current.data.settings.appName).toBe("Updated branding");
    await act(async () => {
      await result.current.refresh();
    });
  });

  it("rejects a write while an earlier workspace refresh is still in flight", async () => {
    const refreshing = deferred<Response>();
    let sessionCalls = 0;
    const fetchMock = setup(path => {
      if (path === "/api/admin/session" && ++sessionCalls > 1)
        return refreshing.promise;
    });
    const { result } = await connected();
    let refresh!: Promise<void>;
    act(() => {
      refresh = result.current.refresh();
    });
    await expect(result.current.onAction(action())).rejects.toMatchObject({
      code: "busy",
    });
    expect(
      fetchMock.mock.calls.some(
        ([input]) => route(input) === "/api/admin/action"
      )
    ).toBe(false);
    refreshing.resolve(response({}));
    await act(async () => {
      await refresh;
    });
  });

  it("rejects a late write response after logout even when the transport ignored abort", async () => {
    const write = deferred<Response>();
    let snapshots = 0;
    setup(path => {
      if (path === "/api/admin/action") return write.promise;
      if (path === "/api/admin/snapshot") {
        snapshots++;
        return Promise.resolve(response(liveSnapshot()));
      }
    });
    const { result } = await connected();
    let outcome!: Promise<unknown>;
    act(() => {
      outcome = result.current.onAction(action()).catch(error => error);
    });
    await act(async () => {
      await result.current.logout();
    });
    write.resolve(response({ action: "settings.update" }));
    await act(async () => {
      expect(await outcome).toMatchObject({ code: "canceled" });
    });
    expect(snapshots).toBe(1);
    expect(result.current.data.connection.mode).toBe("demo");
    expect(toast.success).not.toHaveBeenCalledWith(
      "Administrator action recorded"
    );
  });

  it("rejects a late confirmation snapshot after a mode switch and preserves the new workspace", async () => {
    const confirmation = deferred<Response>();
    let snapshots = 0;
    setup(path => {
      if (path === "/api/admin/action")
        return Promise.resolve(response({ action: "settings.update" }));
      if (path === "/api/admin/snapshot") {
        snapshots++;
        return snapshots === 1
          ? Promise.resolve(response(liveSnapshot()))
          : confirmation.promise;
      }
    });
    const { result } = await connected();
    let outcome!: Promise<unknown>;
    act(() => {
      outcome = result.current.onAction(action()).catch(error => error);
    });
    await waitFor(() => expect(snapshots).toBe(2));
    act(() => {
      result.current.switchDemo();
    });
    confirmation.resolve(response(liveSnapshot("Stale response")));
    await act(async () => {
      expect(await outcome).toMatchObject({ code: "canceled" });
    });
    expect(result.current.data.connection.mode).toBe("demo");
    expect(result.current.data.settings.appName).not.toBe("Stale response");
    expect(toast.success).not.toHaveBeenCalledWith(
      "Administrator action recorded"
    );
  });

  it("retains current settings and surfaces an explicit server conflict", async () => {
    setup(path =>
      path === "/api/admin/action"
        ? Promise.resolve(
            response({ error: "Settings changed. Refresh and review." }, 409)
          )
        : undefined
    );
    const { result } = await connected();
    await act(async () => {
      await expect(result.current.onAction(action())).rejects.toMatchObject({
        status: 409,
      });
    });
    expect(result.current.data.settings.appName).toBe("Original branding");
    expect(toast.success).not.toHaveBeenCalledWith(
      "Administrator action recorded"
    );
  });

  it("reports an acknowledged write with failed snapshot as unconfirmed, not saved", async () => {
    let snapshots = 0;
    setup(path => {
      if (path === "/api/admin/action")
        return Promise.resolve(response({ action: "settings.update" }));
      if (path === "/api/admin/snapshot" && ++snapshots > 1)
        return Promise.reject(new Error("Synthetic snapshot failure"));
    });
    const { result } = await connected();
    await act(async () => {
      await expect(result.current.onAction(action())).rejects.toMatchObject({
        code: "snapshot-unconfirmed",
      });
    });
    expect(result.current.data.settings.appName).toBe("Original branding");
    expect(toast.success).not.toHaveBeenCalledWith(
      "Administrator action recorded"
    );
  });

  it("reports a write transport failure as unknown and never automatically retries", async () => {
    const fetchMock = setup(path =>
      path === "/api/admin/action"
        ? Promise.reject(new Error("Synthetic network failure"))
        : undefined
    );
    const { result } = await connected();
    await act(async () => {
      await expect(result.current.onAction(action())).rejects.toMatchObject({
        code: "write-unconfirmed",
      });
    });
    expect(
      fetchMock.mock.calls.filter(
        ([input]) => route(input) === "/api/admin/action"
      )
    ).toHaveLength(1);
    expect(toast.success).not.toHaveBeenCalledWith(
      "Administrator action recorded"
    );
  });

  it("adopts changed server authority without reporting the old settings operation as confirmed", async () => {
    let snapshots = 0;
    setup(path => {
      if (path === "/api/admin/action")
        return Promise.resolve(response({ action: "settings.update" }));
      if (path === "/api/admin/snapshot")
        return Promise.resolve(
          response(
            ++snapshots === 1
              ? liveSnapshot()
              : liveSnapshot("Updated branding", "moderator")
          )
        );
    });
    const { result } = await connected();
    await act(async () => {
      await expect(result.current.onAction(action())).rejects.toMatchObject({
        code: "canceled",
      });
    });
    expect(result.current.data.actor.role).toBe("moderator");
    expect(toast.success).not.toHaveBeenCalledWith(
      "Administrator action recorded"
    );
  });

  it("loads an intervening administrator update but rejects it as confirmation of our settings intent", async () => {
    let snapshots = 0;
    const fetchMock = setup(path => {
      if (path === "/api/admin/action")
        return Promise.resolve(response({ action: "settings.update" }));
      if (path === "/api/admin/snapshot")
        return Promise.resolve(
          response(
            liveSnapshot(
              ++snapshots === 1 ? "Original branding" : "Later operator update"
            )
          )
        );
    });
    const { result } = await connected();
    await act(async () => {
      await expect(result.current.onAction(action())).rejects.toMatchObject({
        code: "snapshot-unconfirmed",
      });
    });
    expect(result.current.data.settings.appName).toBe("Later operator update");
    expect(
      fetchMock.mock.calls.filter(
        ([input]) => route(input) === "/api/admin/action"
      )
    ).toHaveLength(1);
    expect(toast.success).not.toHaveBeenCalledWith(
      "Administrator action recorded"
    );
  });

  it("confirms only the exact server-normalized desired values", async () => {
    const desired = action();
    if (desired.type !== "settings.update")
      throw new Error("Invalid synthetic action");
    desired.value = {
      ...desired.value,
      appName: " Updated branding ",
      supportEmail: " SUPPORT@EXAMPLE.TEST ",
      description: " Updated description ",
    };
    let snapshots = 0;
    setup(path => {
      if (path === "/api/admin/action")
        return Promise.resolve(response({ action: "settings.update" }));
      if (path === "/api/admin/snapshot") {
        const snapshot = liveSnapshot(
          ++snapshots === 1 ? "Original branding" : "Updated branding"
        );
        if (snapshots > 1)
          snapshot.settings = {
            ...snapshot.settings,
            supportEmail: "support@example.test",
            description: "Updated description",
          };
        return Promise.resolve(response(snapshot));
      }
    });
    const { result } = await connected();
    await act(async () => {
      const confirmed = await result.current.onAction(desired);
      expect(confirmed.settings).toMatchObject({
        appName: "Updated branding",
        supportEmail: "support@example.test",
        description: "Updated description",
      });
    });
    expect(toast.success).toHaveBeenCalledWith("Administrator action recorded");
  });

  it("treats a gateway 502 write response as unknown without retrying the POST", async () => {
    const fetchMock = setup(path =>
      path === "/api/admin/action"
        ? Promise.resolve(response({ error: "Synthetic gateway failure" }, 502))
        : undefined
    );
    const { result } = await connected();
    await act(async () => {
      await expect(result.current.onAction(action())).rejects.toMatchObject({
        code: "write-unconfirmed",
      });
    });
    expect(
      fetchMock.mock.calls.filter(
        ([input]) => route(input) === "/api/admin/action"
      )
    ).toHaveLength(1);
    expect(toast.success).not.toHaveBeenCalledWith(
      "Administrator action recorded"
    );
  });

  it("rejects a principal-only change even when operator, role and mode match", async () => {
    let snapshots = 0;
    setup(path => {
      if (path === "/api/admin/action")
        return Promise.resolve(response({ action: "settings.update" }));
      if (path === "/api/admin/snapshot") {
        const snapshot = liveSnapshot(
          ++snapshots === 1 ? "Original branding" : "Updated branding"
        );
        if (snapshots > 1) snapshot.actor.openId = "different-principal";
        return Promise.resolve(response(snapshot));
      }
    });
    const { result } = await connected();
    await act(async () => {
      await expect(result.current.onAction(action())).rejects.toMatchObject({
        code: "canceled",
      });
    });
    expect(result.current.data.actor.openId).toBe("different-principal");
    expect(toast.success).not.toHaveBeenCalledWith(
      "Administrator action recorded"
    );
  });

  it("preserves the rendered local draft when the provider publishes and returns a later operator's settings", async () => {
    let snapshots = 0;
    setup(path => {
      if (path === "/api/admin/action")
        return Promise.resolve(response({ action: "settings.update" }));
      if (path === "/api/admin/snapshot")
        return Promise.resolve(
          response(
            liveSnapshot(
              ++snapshots === 1 ? "Original branding" : "Later operator update"
            )
          )
        );
    });
    function Workspace() {
      const admin = useAdmin();
      return createElement(
        Fragment,
        null,
        createElement(
          "button",
          {
            onClick: () => {
              void admin.connectLive();
            },
          },
          "Connect synthetic workspace"
        ),
        createElement(Operations, {
          page: "settings",
          data: admin.data,
          onAction: admin.onAction,
          search: "",
        })
      );
    }
    render(createElement(Workspace));
    fireEvent.click(screen.getByText("Connect synthetic workspace"));
    await waitFor(() =>
      expect(
        (screen.getByLabelText("Application name") as HTMLInputElement).value
      ).toBe("Original branding")
    );
    fireEvent.change(screen.getByLabelText("Application name"), {
      target: { value: "Updated branding" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() =>
      expect(
        screen.getByText(/settings changed before confirmation/)
      ).toBeTruthy()
    );
    expect(
      (screen.getByLabelText("Application name") as HTMLInputElement).value
    ).toBe("Updated branding");
    expect(screen.getByText(/Settings changed on the server/)).toBeTruthy();
    expect(screen.queryByText(/Settings saved\./)).toBeNull();
    expect(
      (
        screen.getByRole("button", {
          name: "Save settings",
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);
    expect(toast.success).not.toHaveBeenCalledWith(
      "Administrator action recorded"
    );
  });
});
