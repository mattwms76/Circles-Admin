// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDemo } from "../../client/src/admin/demo";
import { AdminRequestError, useAdmin } from "../../client/src/admin/useAdmin";
import { CONFLICT_RETRY_MESSAGE } from "../../client/src/admin/request-errors";

const toast = vi.hoisted(() => ({
  error: vi.fn(),
  success: vi.fn(),
  warning: vi.fn(),
}));

vi.mock("sonner", () => ({ toast }));

function response(payload: unknown, ok = true): Response {
  return {
    ok,
    status: ok ? 200 : 500,
    json: async () => payload,
  } as Response;
}

function conflictResponse(): Response {
  return {
    ok: false,
    status: 409,
    json: async () => ({
      error: "Action conflicts with current source state",
    }),
  } as Response;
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

function actionRequest() {
  return {
    type: "user.status",
    id: "1",
    value: "suspended",
    note: "Synthetic test action.",
  } as const;
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("admin action refresh phases", () => {
  it("reports a distinct recovery state when the action applies but the snapshot fetch fails", async () => {
    let snapshotCalls = 0;
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const path = pathOf(input);
      if (path === "/api/admin/status")
        return Promise.resolve(response(configuredStatus()));
      if (path === "/api/admin/session")
        return Promise.resolve(response({}));
      if (path === "/api/admin/snapshot") {
        snapshotCalls++;
        // 1: connectLive, 2: post-action refresh (fails), 3: retrySnapshot.
        if (snapshotCalls === 2)
          return Promise.reject(new Error("synthetic snapshot failure"));
        return Promise.resolve(response(liveSnapshot("phase-operator")));
      }
      if (path === "/api/admin/action")
        return Promise.resolve(response({}));
      throw new Error(`Unexpected synthetic route: ${path}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useAdmin());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    await act(async () => {
      await result.current.connectLive();
    });
    expect(result.current.data.connection.mode).toBe("live");
    expect(result.current.snapshotAt).not.toBeNull();
    const firstSnapshotAt = result.current.snapshotAt;
    toast.success.mockClear();

    await act(async () => {
      // A failed snapshot refresh must not surface as a failed action.
      await result.current.onAction(actionRequest());
    });
    expect(result.current.data.connection.mode).toBe("live");
    expect(result.current.snapshotRefreshError).toBe(
      "Action applied, but the view could not be refreshed. Retry the refresh."
    );
    expect(toast.warning).toHaveBeenCalledTimes(1);
    expect(toast.error).not.toHaveBeenCalled();
    expect(result.current.snapshotAt).toBe(firstSnapshotAt);

    const beforeCalls = fetchMock.mock.calls.filter(
      ([input]) => pathOf(input) === "/api/admin/action"
    ).length;
    await act(async () => {
      await result.current.retrySnapshot();
    });
    expect(result.current.snapshotRefreshError).toBe("");
    expect(
      fetchMock.mock.calls.filter(
        ([input]) => pathOf(input) === "/api/admin/action"
      ).length
    ).toBe(beforeCalls);
    expect(result.current.snapshotAt).not.toBe(firstSnapshotAt);
    expect(toast.success).toHaveBeenCalledWith("Workspace view refreshed");
  });

  it("treats a rejected action POST as a failure and maps 409 conflicts to the retry message", async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const path = pathOf(input);
      if (path === "/api/admin/status")
        return Promise.resolve(response(configuredStatus()));
      if (path === "/api/admin/session")
        return Promise.resolve(response({}));
      if (path === "/api/admin/snapshot")
        return Promise.resolve(response(liveSnapshot("conflict-operator")));
      if (path === "/api/admin/action")
        return Promise.resolve(conflictResponse());
      throw new Error(`Unexpected synthetic route: ${path}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useAdmin());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    await act(async () => {
      await result.current.connectLive();
    });
    toast.success.mockClear();

    let actionError: unknown;
    await act(async () => {
      actionError = await result.current
        .onAction(actionRequest())
        .then(() => undefined, (error: unknown) => error);
    });
    expect(actionError).toBeInstanceOf(AdminRequestError);
    expect((actionError as AdminRequestError).status).toBe(409);
    expect(toast.error).toHaveBeenCalledWith(CONFLICT_RETRY_MESSAGE);
    expect(result.current.snapshotRefreshError).toBe("");
    expect(
      fetchMock.mock.calls.some(
        ([input]) => pathOf(input) === "/api/admin/snapshot"
      )
    ).toBe(false);
  });
});
