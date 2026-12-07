// Author: Grok
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDemo } from "./demo";
import { api, useAdmin } from "./useAdmin";
import { useRetainedMetrics } from "./useRetainedMetrics";
import { adminSessionEpoch, advanceAdminSessionEpoch } from "./session-loss";
import { setStepUpToken, stepUpHeaders } from "./step-up";
import { STEP_UP_REQUIRED_MESSAGE } from "@shared/const";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));
const windowQuery = {
  from: "2026-12-01T00:00:00.000Z",
  to: "2026-12-03T00:00:00.000Z",
};
function response(payload: unknown, status = 200): Response {
  return { ok: status < 400, status, json: async () => payload } as Response;
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => {
    resolve = done;
  });
  return { promise, resolve };
}
function liveSnapshot(operatorId = "synthetic-stable-operator") {
  const data = createDemo();
  data.connection = {
    mode: "live",
    ready: true,
    writesReady: true,
    message: "Synthetic private projection",
  };
  data.actor = {
    ...data.actor,
    id: "synthetic-safe-account",
    operatorId,
    role: "analyst",
  };
  data.totals = null;
  data.analytics = [];
  return Object.assign(data, { featureSettings: { available: false } });
}
let snapshot = liveSnapshot();
let metrics: (init: RequestInit) => Response | Promise<Response>;
function mount() {
  return renderHook(() => {
    const admin = useAdmin();
    const load = useRetainedMetrics(
      admin.retainedMetricsAccountKey,
      admin.data.connection.mode === "live"
    );
    return { admin, load };
  });
}
async function connect(view: ReturnType<typeof mount>) {
  await act(async () => {
    await view.result.current.admin.connectLive();
  });
  expect(view.result.current.admin.data.connection.mode).toBe("live");
  expect(view.result.current.load).toBeTypeOf("function");
}
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  advanceAdminSessionEpoch();
  setStepUpToken(null);
  snapshot = liveSnapshot();
  metrics = () => response({ syntheticMetrics: true });
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string, init: RequestInit = {}) => {
      if (path === "/api/admin/status")
        return Promise.resolve(response({ configured: true }));
      if (path === "/api/admin/session") return Promise.resolve(response({}));
      if (path === "/api/admin/snapshot")
        return Promise.resolve(response(snapshot));
      if (path === "/api/admin/logout")
        return Promise.resolve(response({ success: true }));
      if (path.startsWith("/api/admin/retained-metrics?"))
        return Promise.resolve(metrics(init));
      throw new Error("Unexpected synthetic request");
    })
  );
});
afterEach(() => {
  cleanup();
  setStepUpToken(null);
  vi.unstubAllGlobals();
});

describe("useAdmin nonsecret retained-metrics affinity (mocked fetch, no provider/PG)", () => {
  it("suppresses metrics in demo and preserves optional safe snapshot fields and null legacy totals", async () => {
    const view = mount();
    expect(view.result.current.admin.retainedMetricsAccountKey).toBeUndefined();
    expect(view.result.current.load).toBeUndefined();
    await connect(view);
    expect(view.result.current.admin.data.totals).toBeNull();
    expect(view.result.current.admin.data.analytics).toEqual([]);
    expect(view.result.current.admin.data).toHaveProperty("featureSettings", {
      available: false,
    });
    expect(view.result.current.admin.retainedMetricsAccountKey).toContain(
      "synthetic-stable-operator"
    );
    expect(view.result.current.admin.retainedMetricsAccountKey).not.toMatch(
      /fingerprint|provider|token|openId/
    );
  });
  it("keeps the loader stable on unrelated renders and uses only bounded GET plus in-memory proof", async () => {
    const view = mount();
    await connect(view);
    const load = view.result.current.load;
    const key = view.result.current.admin.retainedMetricsAccountKey;
    view.rerender();
    expect(view.result.current.load).toBe(load);
    expect(view.result.current.admin.retainedMetricsAccountKey).toBe(key);
    setStepUpToken("synthetic-in-memory-proof");
    const controller = new AbortController();
    await view.result.current.load!(windowQuery, { signal: controller.signal });
    const calls = vi.mocked(fetch).mock.calls;
    const last = calls.at(-1)!;
    expect(last[0]).toBe(
      `/api/admin/retained-metrics?${new URLSearchParams(windowQuery)}`
    );
    expect(last[1]).toMatchObject({
      method: "GET",
      credentials: "include",
      signal: controller.signal,
      headers: { "x-admin-step-up": "synthetic-in-memory-proof" },
    });
    expect(String(last[0])).not.toContain("operator");
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });
  it("advances both epochs and replaces the loader on same-operator reconnect, suppressing old completion", async () => {
    const pending = deferred<Response>();
    metrics = () => pending.promise;
    const view = mount();
    await connect(view);
    const oldKey = view.result.current.admin.retainedMetricsAccountKey;
    const oldLoad = view.result.current.load!;
    const oldEpoch = adminSessionEpoch();
    const oldResult = oldLoad(windowQuery);
    const rejected = expect(oldResult).rejects.toMatchObject({
      name: "AbortError",
    });
    await connect(view);
    expect(adminSessionEpoch()).toBeGreaterThan(oldEpoch);
    expect(view.result.current.admin.retainedMetricsAccountKey).not.toBe(
      oldKey
    );
    expect(view.result.current.load).not.toBe(oldLoad);
    pending.resolve(response({ obsolete: true }));
    await rejected;
    const calls = vi.mocked(fetch).mock.calls.length;
    await expect(oldLoad(windowQuery)).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(vi.mocked(fetch).mock.calls.length).toBe(calls);
  });
  it("changes affinity with account or role while remaining nonsecret", async () => {
    const view = mount();
    await connect(view);
    const first = view.result.current.admin.retainedMetricsAccountKey;
    snapshot = liveSnapshot("synthetic-new-operator");
    await connect(view);
    expect(view.result.current.admin.retainedMetricsAccountKey).not.toBe(first);
    const second = view.result.current.admin.retainedMetricsAccountKey;
    snapshot.actor.role = "moderator";
    await connect(view);
    expect(view.result.current.admin.retainedMetricsAccountKey).not.toBe(
      second
    );
    expect(view.result.current.admin.retainedMetricsAccountKey).toContain(
      "moderator"
    );
  });
  it.each(["switchDemo", "resetDemo", "logout"] as const)(
    "invalidates old loader and clears metrics affinity on %s",
    async method => {
      const view = mount();
      await connect(view);
      const oldLoad = view.result.current.load!;
      const oldEpoch = adminSessionEpoch();
      await act(async () => {
        await view.result.current.admin[method]();
      });
      expect(adminSessionEpoch()).toBeGreaterThan(oldEpoch);
      expect(view.result.current.load).toBeUndefined();
      expect(
        view.result.current.admin.retainedMetricsAccountKey
      ).toBeUndefined();
      await expect(oldLoad(windowQuery)).rejects.toMatchObject({
        name: "AbortError",
      });
    }
  );
  it("aborts superseded snapshot requests and prevents late reconnect state restoration", async () => {
    const oldSnapshot = deferred<Response>();
    const original = vi.mocked(fetch).getMockImplementation()!;
    let used = false;
    let signal: AbortSignal | null | undefined;
    vi.mocked(fetch).mockImplementation((path, init) => {
      if (path === "/api/admin/snapshot" && !used) {
        used = true;
        signal = init?.signal;
        return oldSnapshot.promise;
      }
      return original(path, init);
    });
    const view = mount();
    let first!: Promise<void>;
    act(() => {
      first = view.result.current.admin.connectLive();
    });
    await waitFor(() => expect(used).toBe(true));
    act(() => view.result.current.admin.switchDemo());
    expect(signal?.aborted).toBe(true);
    await act(async () => {
      oldSnapshot.resolve(response(snapshot));
      await first;
    });
    expect(view.result.current.admin.data.connection.mode).toBe("demo");
    expect(view.result.current.load).toBeUndefined();
  });
  it("invalidates a captured loader on owning hook unmount, even without a caller signal", async () => {
    const pending = deferred<Response>();
    metrics = () => pending.promise;
    const view = mount();
    await connect(view);
    const oldLoad = view.result.current.load!;
    const request = oldLoad(windowQuery);
    const rejected = expect(request).rejects.toMatchObject({
      name: "AbortError",
    });
    view.unmount();
    pending.resolve(response({ obsolete: true }));
    await rejected;
    await expect(oldLoad(windowQuery)).rejects.toMatchObject({
      name: "AbortError",
    });
  });
  it("ordinary metrics 401 preserves existing session-loss cleanup and blocks old completions", async () => {
    const view = mount();
    await connect(view);
    const oldLoad = view.result.current.load!;
    setStepUpToken("synthetic-old-proof");
    metrics = () =>
      response({ error: "Administrative authentication is required" }, 401);
    await act(async () => {
      await oldLoad(windowQuery).catch(() => undefined);
    });
    expect(view.result.current.admin.sessionExpired).toBe(true);
    expect(view.result.current.admin.data.connection.mode).toBe("demo");
    expect(view.result.current.admin.retainedMetricsAccountKey).toBeUndefined();
    expect(stepUpHeaders()).toEqual({});
    await expect(oldLoad(windowQuery)).rejects.toMatchObject({
      name: "AbortError",
    });
  });
  it("fresh-MFA refusal and source-authority 403 do not expire the durable session", async () => {
    const view = mount();
    await connect(view);
    const key = view.result.current.admin.retainedMetricsAccountKey;
    for (const [status, error] of [
      [401, STEP_UP_REQUIRED_MESSAGE],
      [403, "Current app-bound source authority is required"],
    ] as const) {
      metrics = () => response({ error }, status);
      await act(async () => {
        await view.result.current.load!(windowQuery).catch(() => undefined);
      });
      expect(view.result.current.admin.sessionExpired).toBe(false);
      expect(view.result.current.admin.data.connection.mode).toBe("live");
      expect(view.result.current.admin.retainedMetricsAccountKey).toBe(key);
    }
  });
  it("an old metrics 401 cannot expire a newer same-operator session", async () => {
    const pending = deferred<Response>();
    metrics = () => pending.promise;
    const view = mount();
    await connect(view);
    const load = view.result.current.load!;
    const request = load(windowQuery).catch(() => undefined);
    await connect(view);
    await act(async () => {
      pending.resolve(
        response({ error: "Administrative authentication is required" }, 401)
      );
      await request;
    });
    expect(view.result.current.admin.sessionExpired).toBe(false);
    expect(view.result.current.admin.data.connection.mode).toBe("live");
    await act(async () => {
      await api("/api/admin/status");
    });
  });
});
