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
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SupabaseLogin from "../../client/src/admin/SupabaseLogin";
import {
  useAdmin,
  LOGOUT_REVOCATION_TIMEOUT_MS,
} from "../../client/src/admin/useAdmin";
import {
  beginBrowserAuthIntent,
  authLogoutHeaders,
} from "../../client/src/admin/auth-intent";
import { AUTH_INTENT_HEADER, AUTH_INTENTS_HEADER } from "@shared/auth-intent";
import { createDemo } from "../../client/src/admin/demo";
const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  warning: vi.fn(),
}));
vi.mock("@supabase/supabase-js", () => ({ createClient: mocks.create }));
vi.mock("sonner", () => ({
  toast: { success: mocks.success, error: mocks.error, warning: mocks.warning },
}));
const response = (payload: unknown, ok = true) =>
  ({ ok, status: ok ? 200 : 503, json: async () => payload }) as Response;
function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>(r => {
    resolve = r;
  });
  return { promise, resolve };
}
const config = {
  enabled: true,
  url: "https://synthetic.supabase.invalid",
  publishableKey: "sb_publishable_synthetic",
  requireMfa: true,
};
function syntheticProvider() {
  return {
    auth: {
      signInWithPassword: vi.fn().mockResolvedValue({
        data: { session: { access_token: "synthetic-memory-only-token" } },
        error: null,
      }),
      stopAutoRefresh: vi.fn(),
      mfa: {
        getAuthenticatorAssuranceLevel: vi
          .fn()
          .mockResolvedValue({ data: { currentLevel: "aal2" }, error: null }),
      },
    },
  };
}
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  mocks.create.mockReturnValue(syntheticProvider());
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
describe("independent auth intent UI races", () => {
  it("shows config failure rather than forever checking and only retries on explicit request", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(response({ error: "synthetic failure" }, false))
      .mockResolvedValueOnce(response({ ...config, enabled: false }));
    vi.stubGlobal("fetch", fetchMock);
    render(createElement(SupabaseLogin, { onSuccess: async () => undefined }));
    await screen.findByText(
      "Supabase sign-in configuration could not be loaded."
    );
    expect(
      screen.queryByText("Checking Supabase sign-in configuration…")
    ).toBeNull();
    expect(fetchMock).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByText("Retry configuration"));
    await screen.findByText(/Not activated:/);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it("captures an intent before begin dispatch; logout winning before late begin response prevents provider work", async () => {
    const begin = deferred<Response>();
    let id = "";
    vi.stubGlobal(
      "fetch",
      vi.fn((_path: string, init: RequestInit) => {
        id = new Headers(init.headers).get(AUTH_INTENT_HEADER)!;
        return begin.promise;
      })
    );
    const pending = beginBrowserAuthIntent().catch(error => error);
    const headers = authLogoutHeaders();
    expect(headers[AUTH_INTENTS_HEADER].split(",")).toContain(id);
    begin.resolve(response({ success: true }));
    expect(await pending).toBeInstanceOf(Error);
  });
  it("late independent Supabase exchange ignoring abort cannot restore live UI after logout", async () => {
    const exchange = deferred<Response>();
    let exchangeId = "";
    let logoutIds = "";
    vi.stubGlobal(
      "fetch",
      vi.fn((path: string, init?: RequestInit) => {
        if (path === "/api/admin/status")
          return Promise.resolve(
            response({ configured: true, message: "Synthetic" })
          );
        if (path === "/api/admin/supabase/config")
          return Promise.resolve(response(config));
        if (path === "/api/auth/intent")
          return Promise.resolve(response({ success: true }));
        if (path === "/api/admin/supabase/session") {
          exchangeId = new Headers(init?.headers).get(AUTH_INTENT_HEADER)!;
          return exchange.promise;
        }
        if (path === "/api/admin/logout") {
          logoutIds = new Headers(init?.headers).get(AUTH_INTENTS_HEADER)!;
          return Promise.resolve(response({ success: true }));
        }
        if (path === "/api/auth/intent/cancel")
          return Promise.resolve(response({ success: true }));
        throw new Error(`Unexpected synthetic path ${path}`);
      })
    );
    const onSuccess = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => useAdmin());
    render(
      createElement(SupabaseLogin, {
        onSuccess,
        onBegin: () => result.current.beginSignIn(),
      })
    );
    await waitFor(() =>
      expect(
        (screen.getByLabelText("Administrator email") as HTMLInputElement)
          .disabled
      ).toBe(false)
    );
    fireEvent.change(screen.getByLabelText("Administrator email"), {
      target: { value: "synthetic@example.invalid" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "synthetic-not-a-real-password" },
    });
    fireEvent.click(screen.getByText("Continue with Supabase"));
    await waitFor(() => expect(exchangeId).not.toBe(""));
    await act(async () => {
      await result.current.logout();
    });
    expect(logoutIds.split(",")).toContain(exchangeId);
    await act(async () => {
      exchange.resolve(response({ success: true }));
    });
    await screen.findByText("Sign-in was canceled. Start a new attempt.");
    expect(onSuccess).not.toHaveBeenCalled();
    expect(result.current.data.connection.mode).toBe("demo");
  });
  it("settings mutation prevents beginning a new independent provider issuance and never auto-retries", async () => {
    const action = deferred<Response>();
    const live = createDemo();
    live.connection = { ...live.connection, mode: "live" };
    live.actor = {
      ...live.actor,
      id: "synthetic-live",
      operatorId: "synthetic-live",
      role: "admin",
    };
    let posts = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn((path: string) => {
        if (path === "/api/admin/status")
          return Promise.resolve(
            response({ configured: true, message: "Synthetic" })
          );
        if (path === "/api/admin/session") return Promise.resolve(response({}));
        if (path === "/api/admin/snapshot")
          return Promise.resolve(response(live));
        if (path === "/api/admin/action") {
          posts++;
          return action.promise;
        }
        throw new Error(`Unexpected synthetic path ${path}`);
      })
    );
    const { result } = renderHook(() => useAdmin());
    await act(async () => {
      await result.current.connectLive();
    });
    let pending!: Promise<unknown>;
    act(() => {
      pending = result.current
        .onAction({
          type: "user.status",
          id: "1",
          value: "suspended",
          note: "Synthetic note",
        })
        .catch(e => e);
    });
    await waitFor(() => expect(posts).toBe(1));
    await expect(result.current.beginSignIn()).rejects.toMatchObject({
      code: "busy",
    });
    await act(async () => {
      action.resolve(response({ error: "synthetic unavailable" }, false));
      await pending;
    });
    expect(posts).toBe(1);
    expect(result.current.data.actor.id).toBe("synthetic-live");
  });
  it("a logout transport that ignores abort still reaches a bounded UI result and blocks fresh issuance until transport settles", async () => {
    vi.useFakeTimers();
    const transport = deferred<Response>();
    vi.stubGlobal(
      "fetch",
      vi.fn((path: string) =>
        path === "/api/admin/logout"
          ? transport.promise
          : Promise.resolve(
              response({ configured: false, message: "Synthetic" })
            )
      )
    );
    const { result } = renderHook(() => useAdmin());
    let pending!: Promise<void>;
    act(() => {
      pending = result.current.logout();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LOGOUT_REVOCATION_TIMEOUT_MS);
      await pending;
    });
    expect(mocks.error).toHaveBeenCalledWith(
      "Local session cleared, but server revocation could not be confirmed."
    );
    await expect(beginBrowserAuthIntent()).rejects.toThrow("Wait for sign-out");
    await act(async () => {
      transport.resolve(response({ success: true }));
    });
  });
});
