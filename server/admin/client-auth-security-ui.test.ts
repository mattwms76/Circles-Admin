// @vitest-environment jsdom
import {
  act,
  cleanup,
  render,
  renderHook,
  waitFor,
} from "@testing-library/react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDemo } from "../../client/src/admin/demo";
import SupabaseLogin from "../../client/src/admin/SupabaseLogin";
import { setStepUpToken } from "../../client/src/admin/step-up";
import { STEP_UP_REQUIRED_MESSAGE } from "../../shared/const";
import {
  api,
  authHeaders,
  LOGOUT_REVOCATION_TIMEOUT_MS,
  useAdmin,
} from "../../client/src/admin/useAdmin";
import ErrorBoundary from "../../client/src/components/ErrorBoundary";

const toast = vi.hoisted(() => ({
  error: vi.fn(),
  success: vi.fn(),
  warning: vi.fn(),
}));

vi.mock("sonner", () => ({ toast }));

const LEGACY_AUTH_STORAGE_KEY = "manus-cookie";
const DEMO_STORAGE_KEY = "circles-admin-demo-v1";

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

function response(payload: unknown, ok = true): Response {
  return {
    ok,
    status: ok ? 200 : 500,
    json: async () => payload,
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

describe("client auth security regressions", () => {
  it("never derives an Authorization header from legacy storage and scrubs it before admin traffic", async () => {
    window.sessionStorage.setItem(
      LEGACY_AUTH_STORAGE_KEY,
      "synthetic-retired-entry"
    );
    const fetchMock = vi.fn().mockResolvedValue(response(configuredStatus()));
    vi.stubGlobal("fetch", fetchMock);

    expect(authHeaders()).toEqual({});
    await api("/api/admin/snapshot", { headers: { "x-test": "1" } });
    const [, directInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(directInit.credentials).toBe("include");
    expect(new Headers(directInit.headers).get("authorization")).toBeNull();

    const { unmount } = renderHook(() => useAdmin());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(window.sessionStorage.getItem(LEGACY_AUTH_STORAGE_KEY)).toBeNull();
    const [, statusInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(statusInit.credentials).toBe("include");
    expect(new Headers(statusInit.headers).get("authorization")).toBeNull();
    unmount();
  });

  it("scrubs the retired entry before provider configuration traffic without changing the memory-only provider flow", async () => {
    window.sessionStorage.setItem(
      LEGACY_AUTH_STORAGE_KEY,
      "synthetic-retired-entry"
    );
    const fetchMock = vi.fn().mockResolvedValue(
      response({
        enabled: false,
        url: null,
        publishableKey: null,
        requireMfa: true,
      })
    );
    vi.stubGlobal("fetch", fetchMock);

    render(createElement(SupabaseLogin, { onSuccess: async () => undefined }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    expect(window.sessionStorage.getItem(LEGACY_AUTH_STORAGE_KEY)).toBeNull();
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.credentials).toBe("include");
    expect(new Headers(init.headers).get("authorization")).toBeNull();
  });

  it("clears the live workspace and cache immediately while a logout request is stalled", async () => {
    const pendingLogout = deferred<Response>();
    let logoutSignal: AbortSignal | undefined;
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const path = pathOf(input);
      if (path === "/api/admin/status")
        return Promise.resolve(response(configuredStatus()));
      if (path === "/api/admin/session") return Promise.resolve(response({}));
      if (path === "/api/admin/snapshot")
        return Promise.resolve(response(liveSnapshot("first-operator")));
      if (path === "/api/admin/logout") {
        logoutSignal = init?.signal ?? undefined;
        return pendingLogout.promise;
      }
      throw new Error(`Unexpected synthetic route: ${path}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    window.localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(createDemo()));
    window.sessionStorage.setItem(
      DEMO_STORAGE_KEY,
      JSON.stringify(createDemo())
    );
    window.sessionStorage.setItem(
      LEGACY_AUTH_STORAGE_KEY,
      "synthetic-retired-entry"
    );

    const { result } = renderHook(() => useAdmin());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    await connectLive(result);
    toast.success.mockClear();

    let logoutPromise!: Promise<void>;
    act(() => {
      logoutPromise = result.current.logout();
    });
    await waitFor(() => expect(logoutSignal).toBeDefined());
    expect(result.current.data.connection.mode).toBe("demo");
    expect(result.current.busy).toBe(false);
    expect(window.localStorage.getItem(DEMO_STORAGE_KEY)).toBeNull();
    expect(window.sessionStorage.getItem(DEMO_STORAGE_KEY)).toBeNull();
    expect(window.sessionStorage.getItem(LEGACY_AUTH_STORAGE_KEY)).toBeNull();
    expect(logoutSignal?.aborted).toBe(false);

    pendingLogout.resolve(response({}));
    await act(async () => {
      await logoutPromise;
    });
    expect(toast.success).toHaveBeenCalledWith("Signed out of live workspace");
  });

  it("reports a rejected logout revocation only after immediate local cleanup", async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const path = pathOf(input);
      if (path === "/api/admin/status")
        return Promise.resolve(response(configuredStatus()));
      if (path === "/api/admin/session") return Promise.resolve(response({}));
      if (path === "/api/admin/snapshot")
        return Promise.resolve(response(liveSnapshot("reject-operator")));
      if (path === "/api/admin/logout")
        return Promise.reject(new Error("synthetic transport rejection"));
      throw new Error(`Unexpected synthetic route: ${path}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useAdmin());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    await connectLive(result);
    toast.success.mockClear();

    let logoutPromise!: Promise<void>;
    act(() => {
      logoutPromise = result.current.logout();
    });
    expect(result.current.data.connection.mode).toBe("demo");
    await act(async () => {
      await logoutPromise;
    });
    expect(toast.error).toHaveBeenCalledWith(
      "Local session cleared, but server revocation could not be confirmed."
    );
  });

  it("aborts a stalled revocation at the bounded deadline and leaves the local logout intact", async () => {
    vi.useFakeTimers();
    let logoutSignal: AbortSignal | undefined;
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const path = pathOf(input);
      if (path === "/api/admin/status")
        return Promise.resolve(response(configuredStatus()));
      if (path === "/api/admin/session") return Promise.resolve(response({}));
      if (path === "/api/admin/snapshot")
        return Promise.resolve(response(liveSnapshot("timeout-operator")));
      if (path === "/api/admin/logout") {
        logoutSignal = init?.signal ?? undefined;
        return new Promise<Response>((_, reject) => {
          logoutSignal?.addEventListener(
            "abort",
            () => reject(new DOMException("Synthetic abort", "AbortError")),
            { once: true }
          );
        });
      }
      throw new Error(`Unexpected synthetic route: ${path}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useAdmin());
    await act(async () => {
      await vi.runAllTimersAsync();
    });
    await connectLive(result);
    toast.success.mockClear();

    let logoutPromise!: Promise<void>;
    act(() => {
      logoutPromise = result.current.logout();
    });
    expect(result.current.data.connection.mode).toBe("demo");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LOGOUT_REVOCATION_TIMEOUT_MS);
      await logoutPromise;
    });
    expect(logoutSignal?.aborted).toBe(true);
    expect(toast.error).toHaveBeenCalledWith(
      "Local session cleared, but server revocation could not be confirmed."
    );
  });

  it("aborts pending action and snapshot work before logout dispatches revocation", async () => {
    const pendingAction = deferred<Response>();
    const pendingSnapshot = deferred<Response>();
    let actionSignal: AbortSignal | undefined;
    let snapshotSignal: AbortSignal | undefined;
    let snapshotCalls = 0;
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const path = pathOf(input);
      if (path === "/api/admin/status")
        return Promise.resolve(response(configuredStatus()));
      if (path === "/api/admin/session") return Promise.resolve(response({}));
      if (path === "/api/admin/snapshot") {
        snapshotCalls++;
        if (snapshotCalls === 1)
          return Promise.resolve(response(liveSnapshot("action-operator")));
        snapshotSignal = init?.signal ?? undefined;
        return new Promise<Response>((_, reject) => {
          snapshotSignal?.addEventListener(
            "abort",
            () => reject(new DOMException("Synthetic abort", "AbortError")),
            { once: true }
          );
          pendingSnapshot.promise.then(
            value =>
              reject(new Error(`Unexpected late snapshot: ${value.status}`)),
            reject
          );
        });
      }
      if (path === "/api/admin/action") {
        actionSignal = init?.signal ?? undefined;
        return new Promise<Response>((_, reject) => {
          actionSignal?.addEventListener(
            "abort",
            () => reject(new DOMException("Synthetic abort", "AbortError")),
            { once: true }
          );
          pendingAction.promise.then(
            value =>
              reject(new Error(`Unexpected late action: ${value.status}`)),
            reject
          );
        });
      }
      if (path === "/api/admin/logout") return Promise.resolve(response({}));
      throw new Error(`Unexpected synthetic route: ${path}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useAdmin());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    await connectLive(result);

    let actionPromise!: Promise<void>;
    act(() => {
      actionPromise = result.current.onAction({
        type: "user.status",
        id: "1",
        value: "suspended",
        note: "Synthetic test action.",
      });
    });
    await waitFor(() => expect(actionSignal).toBeDefined());
    await act(async () => {
      await result.current.logout();
      await actionPromise;
    });
    expect(actionSignal?.aborted).toBe(true);

    let connectPromise!: Promise<void>;
    act(() => {
      connectPromise = result.current.connectLive();
    });
    await waitFor(() => expect(snapshotSignal).toBeDefined());
    await act(async () => {
      await result.current.logout();
      await connectPromise;
    });
    expect(snapshotSignal?.aborted).toBe(true);
    expect(result.current.data.connection.mode).toBe("demo");
  });

  it("does not let a late successful logout clear a newer live login", async () => {
    const pendingLogout = deferred<Response>();
    let snapshotCalls = 0;
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const path = pathOf(input);
      if (path === "/api/admin/status")
        return Promise.resolve(response(configuredStatus()));
      if (path === "/api/admin/session") return Promise.resolve(response({}));
      if (path === "/api/admin/snapshot") {
        snapshotCalls++;
        return Promise.resolve(
          response(
            liveSnapshot(
              snapshotCalls === 1 ? "previous-operator" : "new-operator"
            )
          )
        );
      }
      if (path === "/api/admin/logout") return pendingLogout.promise;
      throw new Error(`Unexpected synthetic route: ${path}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useAdmin());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    await connectLive(result);
    toast.success.mockClear();

    let logoutPromise!: Promise<void>;
    act(() => {
      logoutPromise = result.current.logout();
    });
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([input]) => pathOf(input) === "/api/admin/logout"
        )
      ).toBe(true)
    );
    await connectLive(result);
    expect(result.current.data.actor.id).toBe("new-operator");

    pendingLogout.resolve(response({}));
    await act(async () => {
      await logoutPromise;
    });
    expect(result.current.data.connection.mode).toBe("live");
    expect(result.current.data.actor.id).toBe("new-operator");
    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledWith("Connected to Circles");
  });

  it("renders a generic opaque error reference without a synthetic error sentinel or stack", () => {
    const sentinel = "synthetic-credential-like-sentinel";
    const boundary = new (ErrorBoundary as any)({
      children: createElement("p", null, "Synthetic child"),
    });
    boundary.state = ErrorBoundary.getDerivedStateFromError(
      new Error(sentinel)
    );

    const html = renderToStaticMarkup(boundary.render());
    expect(html).toContain("CA-UI-UNEXPECTED");
    expect(html).toContain("Reload the page");
    expect(html).not.toContain(sentinel);
    expect(html).not.toContain("<pre");
    expect(html).not.toContain("Error:");
  });

  it("keeps a rejected sensitive action pending and retries it with the fresh step-up token", async () => {
    setStepUpToken(null);
    const revokeAction = {
      type: "operator.revoke" as const,
      id: "c9a6b0d4-1111-4222-8333-444455556666",
      note: "Offboarding",
    };
    let sawStepUpHeader: string | null = null;
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const path = pathOf(input);
      if (path === "/api/admin/status")
        return Promise.resolve(response(configuredStatus()));
      if (path === "/api/admin/session") return Promise.resolve(response({}));
      if (path === "/api/admin/snapshot")
        return Promise.resolve(response(liveSnapshot("step-up-operator")));
      if (path === "/api/admin/action") {
        sawStepUpHeader = new Headers(init?.headers).get("x-admin-step-up");
        if (!sawStepUpHeader)
          return Promise.resolve({
            ok: false,
            status: 401,
            json: async () => ({ error: STEP_UP_REQUIRED_MESSAGE }),
          } as Response);
        return Promise.resolve(response({}));
      }
      throw new Error(`Unexpected synthetic route: ${path}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useAdmin());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    await connectLive(result);

    await act(async () => {
      await result.current.onAction(revokeAction).catch(() => undefined);
    });
    expect(sawStepUpHeader).toBeNull();
    expect(result.current.pendingStepUp).toEqual(revokeAction);
    expect(toast.warning).toHaveBeenCalledWith(
      "Re-verification required. Sign in again to confirm this action."
    );

    // The re-verification dialog hands over a fresh provider token; the
    // retry refreshes the in-memory step-up token and replays the action.
    await act(async () => {
      await result.current.retryStepUp("fresh-provider-token");
    });
    expect(sawStepUpHeader).toBe("fresh-provider-token");
    expect(result.current.pendingStepUp).toBeNull();
    expect(toast.success).toHaveBeenCalledWith("Administrator action recorded");

    // Dismissing without a token drops the pending action silently.
    await act(async () => {
      await result.current.onAction(revokeAction).catch(() => undefined);
    });
    act(() => {
      result.current.dismissStepUp();
    });
    expect(result.current.pendingStepUp).toBeNull();
    setStepUpToken(null);
  });
});

describe("central session-expiry handling", () => {
  function statusResponse(payload: unknown, status: number): Response {
    return {
      ok: false,
      status,
      json: async () => payload,
    } as Response;
  }

  it("clears the trusted workspace once when a panel request returns 401", async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const path = pathOf(input);
      if (path === "/api/admin/status")
        return Promise.resolve(response(configuredStatus()));
      if (path === "/api/admin/session") return Promise.resolve(response({}));
      if (path === "/api/admin/snapshot")
        return Promise.resolve(response(liveSnapshot("expiry-operator")));
      if (path === "/api/admin/action")
        return Promise.resolve(
          statusResponse(
            { error: "Administrative authentication is required" },
            401
          )
        );
      throw new Error(`Unexpected synthetic route: ${path}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useAdmin());
    await connectLive(result);
    expect(result.current.sessionExpired).toBe(false);

    await act(async () => {
      await result.current
        .onAction({ type: "settings.update", value: {}, note: "n" } as never)
        .catch(() => undefined);
    });

    // The live data is gone: stale panels must not survive an expired session.
    expect(result.current.sessionExpired).toBe(true);
    expect(result.current.data.connection.mode).toBe("demo");

    await act(async () => result.current.clearSessionExpired());
    expect(result.current.sessionExpired).toBe(false);
  });

  it("does not tear down the workspace when a sign-in attempt is rejected", async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const path = pathOf(input);
      if (path === "/api/admin/status")
        return Promise.resolve(response(configuredStatus()));
      if (path === "/api/admin/session") return Promise.resolve(response({}));
      if (path === "/api/admin/snapshot")
        return Promise.resolve(response(liveSnapshot("signin-operator")));
      if (path === "/api/admin/supabase/session")
        return Promise.resolve(
          statusResponse({ error: "Invalid provider bearer" }, 401)
        );
      void init;
      throw new Error(`Unexpected synthetic route: ${path}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useAdmin());
    await connectLive(result);

    await act(async () => {
      await api("/api/admin/supabase/session", {
        method: "POST",
        body: "{}",
      }).catch(() => undefined);
    });

    expect(result.current.sessionExpired).toBe(false);
    expect(result.current.data.connection.mode).toBe("live");
  });

  it("reuses one request id while the same action is retried", async () => {
    const ids: string[] = [];
    let attempts = 0;
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const path = pathOf(input);
      if (path === "/api/admin/status")
        return Promise.resolve(response(configuredStatus()));
      if (path === "/api/admin/session") return Promise.resolve(response({}));
      if (path === "/api/admin/snapshot")
        return Promise.resolve(response(liveSnapshot("retry-operator")));
      if (path === "/api/admin/action") {
        attempts++;
        ids.push(
          (init?.headers as Record<string, string>)["x-request-id"] ?? ""
        );
        // First attempt fails at the network edge; the retry must replay the
        // SAME id so the server can recognise it as one action.
        if (attempts === 1) return Promise.reject(new Error("edge timeout"));
        return Promise.resolve(response({ requestId: "x" }));
      }
      throw new Error(`Unexpected synthetic route: ${path}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useAdmin());
    await connectLive(result);
    const action = {
      type: "settings.update",
      value: {},
      note: "n",
    } as never;

    await act(async () => {
      await result.current.onAction(action).catch(() => undefined);
    });
    await act(async () => {
      await result.current.onAction(action).catch(() => undefined);
    });

    expect(ids).toHaveLength(2);
    expect(ids[0]).toBe(ids[1]);
    expect(ids[0]).toMatch(/^[0-9a-f-]{36}$/);
  });
});
