// Author: Grok
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Console } from "@/App";
import { createDemo } from "@/admin/demo";
import type { useAdmin } from "@/admin/useAdmin";
import { advanceAdminSessionEpoch } from "@/admin/session-loss";
import {
  parseRetainedMetricsProjection,
  parseRetainedMetricsWindow,
  RETAINED_METRIC_KEYS,
  retainedMetricsBuckets,
} from "@shared/retained-metrics";

// Real Console, hook, Dashboard and retained panel; transport and useAdmin data
// are synthetic. The separate useAdmin suite exercises actual lifecycle keys.
let admin: ReturnType<typeof useAdmin>;
vi.mock("@/admin/useAdmin", async importOriginal => ({
  ...(await importOriginal<typeof import("@/admin/useAdmin")>()),
  useAdmin: () => admin,
}));
vi.mock("@/admin/SupabaseLogin", () => ({
  default: () => <div>Synthetic sign-in unavailable</div>,
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));
let metricsRequests: { path: string; signal?: AbortSignal | null }[];
let metrics: (path: string, init: RequestInit) => Response | Promise<Response>;
function response(payload: unknown): Response {
  return { ok: true, status: 200, json: async () => payload } as Response;
}
function dto(path: string, posts = 47) {
  const params = new URL(path, "https://synthetic.invalid").searchParams;
  const interval = parseRetainedMetricsWindow({
    from: params.get("from"),
    to: params.get("to"),
  });
  return parseRetainedMetricsProjection(
    {
      schemaVersion: 1,
      generatedAt: "2026-12-05T13:00:00.000Z",
      from: interval.from,
      to: interval.to,
      operatorRole: "analyst",
      ageBand: "adult",
      metrics: Object.fromEntries(
        RETAINED_METRIC_KEYS.map(key => [
          key,
          key === "publicPosts" ? posts : 0,
        ])
      ),
      buckets: retainedMetricsBuckets(interval).map((bucket, i) => ({
        ...bucket,
        publicCircles: 0,
        publicPosts: i === 0 ? posts : 0,
      })),
    },
    interval
  );
}
function postsRow() {
  // Whole-shell getByRole polling traverses the unrelated overview tables and
  // can monopolize the event loop while the metrics fetch is still settling.
  // Keep the exact accessible row assertion inside its real panel instead.
  const title = screen.getByText("Public-directory retained metrics", {
    selector: "h2",
  });
  const panel = title.closest("section");
  expect(panel).not.toBeNull();
  return within(panel!).getByRole("row", { name: /Public posts retained/ });
}
beforeEach(() => {
  advanceAdminSessionEpoch();
  const data = createDemo();
  data.connection = {
    mode: "live",
    ready: true,
    writesReady: true,
    message: "Synthetic private projection",
  };
  data.totals = null;
  data.analytics = [];
  data.users = [];
  data.circles = [];
  data.posts = [];
  data.reports = [];
  data.streams = [];
  data.actor = {
    ...data.actor,
    id: "synthetic-safe-account",
    operatorId: "synthetic-safe-operator",
    role: "analyst",
  };
  admin = {
    data,
    retainedMetricsAccountKey:
      "synthetic-safe-account:synthetic-safe-operator:analyst:1",
    onAction: vi.fn(),
    status: { configured: false, message: "Synthetic offline" },
    busy: false,
    sessionExpired: false,
    clearSessionExpired: vi.fn(),
    connectLive: vi.fn(),
    switchDemo: vi.fn(),
    resetDemo: vi.fn(),
    setDemoRole: vi.fn(),
    refresh: vi.fn(),
    logout: vi.fn(),
    pendingStepUp: null,
    dismissStepUp: vi.fn(),
    retryStepUp: vi.fn(),
  };
  metricsRequests = [];
  metrics = path => response(dto(path));
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string, init: RequestInit = {}) => {
      if (path.startsWith("/api/admin/retained-metrics?")) {
        metricsRequests.push({ path, signal: init.signal });
        return Promise.resolve(metrics(path, init));
      }
      if (path === "/api/admin/posture")
        return Promise.reject(new Error("Synthetic posture unavailable"));
      throw new Error("Unexpected shell transport");
    })
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
async function mount(path: string) {
  window.history.replaceState({}, "", path);
  // Commit the initial render first: enclosing it in async act can postpone
  // React.lazy's import until after dynamicImportSettled has already returned.
  const view = render(<Console />);
  await act(async () => {
    // The first route cold-loads the real Dashboard through React.lazy. Wait
    // for that import, then let act flush the panel's real loader/effect chain;
    // a DOM-query timeout is not a module-loading synchronization boundary.
    await vi.dynamicImportSettled();
  });
  return view;
}
describe("rendered central metrics shell (mock fetch, no auth/provider/PG)", () => {
  it.each(["/", "/analytics"])(
    "integrates the bounded loader into the real Dashboard at %s",
    async path => {
      await mount(path);
      await waitFor(() =>
        expect(within(postsRow()).getByText("47")).toBeTruthy()
      );
      expect(metricsRequests).toHaveLength(1);
      expect(metricsRequests[0].path).not.toContain("operator");
      expect([
        ...new URL(
          metricsRequests[0].path,
          "https://synthetic.invalid"
        ).searchParams.keys(),
      ]).toEqual(["from", "to"]);
      expect(admin.data.totals).toBeNull();
      expect(admin.data.analytics).toEqual([]);
    }
  );
  it("keeps the same loader/key on unrelated shell rerender without issuing another request", async () => {
    const view = await mount("/analytics");
    await waitFor(() =>
      expect(within(postsRow()).getByText("47")).toBeTruthy()
    );
    await act(async () => view.rerender(<Console />));
    expect(metricsRequests).toHaveLength(1);
    expect(metricsRequests[0].signal?.aborted).toBe(false);
  });
  it("does not load metrics when live shell has no nonsecret account key", async () => {
    admin.retainedMetricsAccountKey = undefined;
    await mount("/analytics");
    await screen.findByRole("heading", {
      name: "Public-directory retained metrics",
    });
    expect(metricsRequests).toHaveLength(0);
    expect(
      screen.getByText(/Retained metrics integration is unavailable/i)
    ).toBeTruthy();
  });
  it("aborts old same-operator epoch requests and never renders their late values", async () => {
    let resolve!: (value: Response) => void;
    metrics = () =>
      new Promise(done => {
        resolve = done;
      });
    const view = await mount("/analytics");
    await waitFor(() => expect(metricsRequests).toHaveLength(1));
    const oldPath = metricsRequests[0].path;
    advanceAdminSessionEpoch();
    admin.retainedMetricsAccountKey =
      "synthetic-safe-account:synthetic-safe-operator:analyst:2";
    metrics = path => response(dto(path, 53));
    await act(async () => view.rerender(<Console />));
    await waitFor(() =>
      expect(within(postsRow()).getByText("53")).toBeTruthy()
    );
    expect(metricsRequests[0].signal?.aborted).toBe(true);
    await act(async () => resolve(response(dto(oldPath, 999))));
    expect(within(postsRow()).getByText("53")).toBeTruthy();
    expect(within(postsRow()).queryByText("999")).toBeNull();
  });
  it("hides/aborts live metrics immediately when returning to demo", async () => {
    const view = await mount("/analytics");
    await waitFor(() =>
      expect(within(postsRow()).getByText("47")).toBeTruthy()
    );
    advanceAdminSessionEpoch();
    admin.data = createDemo();
    admin.retainedMetricsAccountKey = undefined;
    await act(async () => view.rerender(<Console />));
    expect(
      screen.queryByRole("heading", {
        name: "Public-directory retained metrics",
      })
    ).toBeNull();
    expect(metricsRequests[0].signal?.aborted).toBe(true);
    expect(metricsRequests).toHaveLength(1);
  });
});
