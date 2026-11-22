// @vitest-environment jsdom
import {
  act,
  cleanup,
  render,
  renderHook,
  waitFor,
} from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminAction } from "@shared/admin";
import { createDemo } from "../../client/src/admin/demo";
import { SnapshotAge } from "../../client/src/admin/ui";
import { useAdmin } from "../../client/src/admin/useAdmin";

const toast = vi.hoisted(() => ({
  error: vi.fn(),
  success: vi.fn(),
  warning: vi.fn(),
}));

vi.mock("sonner", () => ({ toast }));

const ACTION: AdminAction = {
  type: "user.status",
  id: "1",
  value: "suspended",
  note: "Synthetic test action.",
};

type Deferred<T> = {
  promise: Promise<T>;
  reject: (reason?: unknown) => void;
  resolve: (value: T) => void;
};

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function response(payload: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: async () => payload,
  } as Response;
}

function failure(status: number, message: string): Response {
  return response({ error: message }, false, status);
}

function pathOf(input: RequestInfo | URL) {
  return typeof input === "string" ? input : input.toString();
}

function liveSnapshot(operatorId: string) {
  const snapshot = createDemo();
  snapshot.actor = {
    ...snapshot.actor,
    id: operatorId,
    operatorId,
    name: `Synthetic ${operatorId}`,
    role: "admin",
  };
  snapshot.connection = {
    mode: "live",
    ready: true,
    writesReady: true,
    message: "Synthetic live workspace.",
  };
  snapshot.totals = null;
  return snapshot;
}

function configuredStatus() {
  return {
    configured: true,
    enforcementReady: true,
    message: "Synthetic status.",
  };
}

/**
 * Snapshot route stub handing out one resolution per call, in order. Entries
 * resolve with a snapshot, reject with an Error, or park on a deferred.
 */
function snapshotQueue(
  entries: (ReturnType<typeof liveSnapshot> | Error | Promise<Response>)[]
) {
  let index = 0;
  return () => {
    const next = entries[Math.min(index, entries.length - 1)];
    index++;
    if (next instanceof Error) return Promise.reject(next);
    if (next instanceof Promise) return next;
    return Promise.resolve(response(next));
  };
}

async function connectLive(result: { current: ReturnType<typeof useAdmin> }) {
  await act(async () => {
    await result.current.connectLive();
  });
  expect(result.current.data.connection.mode).toBe("live");
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("useAdmin action phases", () => {
  it("records the action and surfaces a distinct stale view when only the snapshot refresh fails", async () => {
    const retrySnapshot = deferred<Response>();
    const nextSnapshot = snapshotQueue([
      liveSnapshot("before-operator"),
      new Error("synthetic refresh rejection"),
      retrySnapshot.promise,
    ]);
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const path = pathOf(input);
      if (path === "/api/admin/status")
        return Promise.resolve(response(configuredStatus()));
      if (path === "/api/admin/session") return Promise.resolve(response({}));
      if (path === "/api/admin/action") return Promise.resolve(response({}));
      if (path === "/api/admin/snapshot") return nextSnapshot();
      throw new Error(`Unexpected synthetic route: ${path}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useAdmin());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    await connectLive(result);
    const before = result.current.data;
    expect(result.current.snapshotAt).toBeTypeOf("number");
    toast.success.mockClear();

    await act(async () => {
      await result.current.onAction(ACTION);
    });

    // The action was recorded, so the phase-one toast fires and no error is
    // raised for the action itself.
    expect(toast.success).toHaveBeenCalledWith("Administrator action recorded");
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.warning).toHaveBeenCalledWith(
      "Administrator action recorded, but the workspace view could not be refreshed."
    );
    expect(result.current.staleView).toEqual({
      message: "synthetic refresh rejection",
    });
    expect(result.current.data).toBe(before);

    // The retry re-fetches only the snapshot and clears the stale view.
    retrySnapshot.resolve(response(liveSnapshot("after-operator")));
    await act(async () => {
      await result.current.refreshSnapshot();
    });
    expect(result.current.staleView).toBeNull();
    expect(result.current.data.actor.id).toBe("after-operator");
    expect(toast.success).toHaveBeenCalledWith("Workspace view refreshed");
  });

  it("renders a 409 action response as a neutral conflict notice and pulls the current state", async () => {
    const nextSnapshot = snapshotQueue([
      liveSnapshot("first-operator"),
      liveSnapshot("conflict-winner"),
    ]);
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const path = pathOf(input);
      if (path === "/api/admin/status")
        return Promise.resolve(response(configuredStatus()));
      if (path === "/api/admin/session") return Promise.resolve(response({}));
      if (path === "/api/admin/action")
        return Promise.resolve(
          failure(409, "Action conflicts with current source state")
        );
      if (path === "/api/admin/snapshot") return nextSnapshot();
      throw new Error(`Unexpected synthetic route: ${path}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useAdmin());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    await connectLive(result);
    toast.success.mockClear();

    await act(async () => {
      await result.current.onAction(ACTION);
    });

    expect(toast.warning).toHaveBeenCalledWith(
      "Another operator changed this record. Review the current state and retry."
    );
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    // The conflict notice resolves without throwing, and the view shows the
    // state the conflicting operator left behind.
    expect(result.current.data.actor.id).toBe("conflict-winner");
    expect(result.current.staleView).toBeNull();
  });

  it("falls back to the stale-view retry when the post-conflict refresh also fails", async () => {
    const nextSnapshot = snapshotQueue([
      liveSnapshot("first-operator"),
      new Error("synthetic conflict refresh rejection"),
    ]);
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const path = pathOf(input);
      if (path === "/api/admin/status")
        return Promise.resolve(response(configuredStatus()));
      if (path === "/api/admin/session") return Promise.resolve(response({}));
      if (path === "/api/admin/action")
        return Promise.resolve(
          failure(409, "Action conflicts with current source state")
        );
      if (path === "/api/admin/snapshot") return nextSnapshot();
      throw new Error(`Unexpected synthetic route: ${path}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useAdmin());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    await connectLive(result);

    await act(async () => {
      await result.current.onAction(ACTION);
    });

    expect(toast.warning).toHaveBeenCalledWith(
      "Another operator changed this record. Review the current state and retry."
    );
    expect(toast.error).not.toHaveBeenCalled();
    expect(result.current.staleView).toEqual({
      message: "synthetic conflict refresh rejection",
    });
  });

  it("keeps reporting non-conflict action failures as errors", async () => {
    const nextSnapshot = snapshotQueue([liveSnapshot("first-operator")]);
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const path = pathOf(input);
      if (path === "/api/admin/status")
        return Promise.resolve(response(configuredStatus()));
      if (path === "/api/admin/session") return Promise.resolve(response({}));
      if (path === "/api/admin/action")
        return Promise.resolve(failure(500, "synthetic action rejection"));
      if (path === "/api/admin/snapshot") return nextSnapshot();
      throw new Error(`Unexpected synthetic route: ${path}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useAdmin());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    await connectLive(result);

    await act(async () => {
      await expect(result.current.onAction(ACTION)).rejects.toThrow(
        "synthetic action rejection"
      );
    });
    expect(toast.error).toHaveBeenCalledWith("synthetic action rejection");
    expect(toast.warning).not.toHaveBeenCalled();
    expect(result.current.staleView).toBeNull();
  });

  it("clears the stale view and snapshot age when the workspace leaves live mode", async () => {
    const nextSnapshot = snapshotQueue([
      liveSnapshot("leaving-operator"),
      new Error("synthetic refresh rejection"),
    ]);
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const path = pathOf(input);
      if (path === "/api/admin/status")
        return Promise.resolve(response(configuredStatus()));
      if (path === "/api/admin/session") return Promise.resolve(response({}));
      if (path === "/api/admin/action") return Promise.resolve(response({}));
      if (path === "/api/admin/snapshot") return nextSnapshot();
      throw new Error(`Unexpected synthetic route: ${path}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useAdmin());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    await connectLive(result);

    await act(async () => {
      await result.current.onAction(ACTION);
    });
    expect(result.current.staleView).not.toBeNull();
    expect(result.current.snapshotAt).toBeTypeOf("number");

    act(() => {
      result.current.switchDemo();
    });
    expect(result.current.staleView).toBeNull();
    expect(result.current.snapshotAt).toBeNull();
    expect(result.current.data.connection.mode).toBe("demo");
  });
});

describe("SnapshotAge indicator", () => {
  it("shows seconds up to a minute and switches to stale warn styling after 60s", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    const at = Date.now();
    const { container } = render(createElement(SnapshotAge, { at }));

    const read = () => container.querySelector(".snapshot-age");
    expect(read()?.textContent).toContain("updated 0s ago");
    expect(read()?.className).not.toContain("stale");

    act(() => {
      vi.advanceTimersByTime(45_000);
    });
    expect(read()?.textContent).toContain("updated 45s ago");
    expect(read()?.className).not.toContain("stale");

    act(() => {
      vi.advanceTimersByTime(20_000);
    });
    expect(read()?.textContent).toContain("updated 1m ago");
    expect(read()?.className).toContain("stale");
  });
});
