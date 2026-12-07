// Author: Grok
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminAction } from "@shared/admin";
import type { DataPage, NativeResult } from "@shared/parity";
import { TABLE_POLICIES } from "@shared/parity-policy";
import { STEP_UP_MESSAGES, STEP_UP_REQUIRED_MESSAGE } from "@shared/const";
import { createDemo } from "./demo";
import { api, useAdmin } from "./useAdmin";
import { adminDataFetch, useDataWorkspace } from "./useData";
import { setStepUpToken, stepUpHeaders } from "./step-up";
import {
  cancelNativeStepUp,
  completeNativeStepUp,
  useNativeStepUpPending,
} from "./native-step-up";
import {
  adminSessionEpoch,
  advanceAdminSessionEpoch,
  isAdminSessionLoss,
  onAdminSessionExpired,
} from "./session-loss";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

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
function liveSnapshot(id = "synthetic-expiry-operator") {
  const data = createDemo();
  data.actor = { ...data.actor, id, operatorId: id, name: id, role: "admin" };
  data.connection = {
    mode: "live",
    ready: true,
    writesReady: true,
    message: "Synthetic live snapshot",
  };
  data.totals = null;
  return data;
}
function schema() {
  return {
    source: "live",
    ready: true,
    sourceWritesReady: true,
    policies: TABLE_POLICIES,
    diagnostics: { issues: [] },
  };
}
const pageRequest = {
  table: "users" as const,
  q: "",
  scope: "",
  offset: 0,
  limit: 25,
};
const sourcePage: DataPage = {
  table: "users",
  fields: ["id", "suspended"],
  rows: [{ id: 42, suspended: false }],
  total: 1,
  offset: 0,
  limit: 25,
  scope: "",
  notice: "Synthetic source page",
  nextCursor: "synthetic-cursor",
};

function mount() {
  return renderHook(() => {
    const admin = useAdmin();
    const workspace = useDataWorkspace({
      mode: admin.data.connection.mode,
      actorId: `${admin.data.actor.id}:${admin.data.actor.role}`,
    });
    return { admin, workspace, nativePending: useNativeStepUpPending() };
  });
}
function fixtureFetch(
  other: (path: string, init: RequestInit) => Response | Promise<Response>,
  snapshot = () => liveSnapshot()
) {
  return vi.fn((path: string, init: RequestInit = {}) => {
    if (path === "/api/admin/status")
      return Promise.resolve(response({ configured: true }));
    if (path === "/api/admin/session") return Promise.resolve(response({}));
    if (path === "/api/admin/snapshot")
      return Promise.resolve(response(snapshot()));
    if (path === "/api/admin/schema")
      return Promise.resolve(response(schema()));
    if (path.startsWith("/api/admin/data?"))
      return Promise.resolve(response(sourcePage));
    return Promise.resolve(other(path, init));
  });
}
async function connect(result: {
  current: ReturnType<typeof mount>["result"]["current"];
}) {
  await act(async () => {
    await result.current.admin.connectLive();
  });
  await waitFor(() =>
    expect(result.current.workspace.schemaState).toBe("ready")
  );
  expect(result.current.admin.data.connection.mode).toBe("live");
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  setStepUpToken(null);
  advanceAdminSessionEpoch();
});
afterEach(() => {
  cancelNativeStepUp();
  setStepUpToken(null);
  vi.unstubAllGlobals();
});

describe("ordinary 401 classification shared by both request helpers", () => {
  it("excludes sign-in and both step-up messages but not ordinary authentication loss", () => {
    expect(
      isAdminSessionLoss(
        "/api/admin/schema",
        401,
        "Administrative authentication is required"
      )
    ).toBe(true);
    expect(
      isAdminSessionLoss(
        "/api/admin/supabase/session",
        401,
        "Invalid provider bearer"
      )
    ).toBe(false);
    for (const message of STEP_UP_MESSAGES)
      expect(isAdminSessionLoss("/api/admin/native-action", 401, message)).toBe(
        false
      );
    expect(isAdminSessionLoss("/api/admin/data", 403, "Forbidden")).toBe(false);
  });

  describe.each([
    { name: "api", fetcher: api },
    { name: "adminDataFetch", fetcher: adminDataFetch },
  ])("$name", ({ fetcher }) => {
    it.each([
      "/api/admin/schema",
      "/api/admin/data?table=users",
      "/api/admin/native-action",
      "/api/admin/sessions",
      "/api/admin/review-handoffs?circleId=3",
      "/api/admin/audit/export",
    ])(
      "clears loaded account state, token and cache after %s returns 401",
      async path => {
        vi.stubGlobal(
          "fetch",
          fixtureFetch(() =>
            response(
              { error: "Administrative authentication is required" },
              401
            )
          )
        );
        const { result } = mount();
        await connect(result);
        await act(async () => {
          await result.current.workspace.requestPage(pageRequest);
        });
        expect(result.current.workspace.page?.rows).toEqual(sourcePage.rows);
        expect(result.current.workspace.lastCursor).toBe("synthetic-cursor");
        setStepUpToken("synthetic-prior-account-token");
        sessionStorage.setItem(
          "circles-admin-demo-v1",
          JSON.stringify(createDemo())
        );
        localStorage.setItem("circles-admin-demo-v1", "synthetic old cache");
        // The setup routes are successful; this selected operation alone expires.
        vi.stubGlobal(
          "fetch",
          vi
            .fn()
            .mockResolvedValue(
              response(
                { error: "Administrative authentication is required" },
                401
              )
            )
        );
        await act(async () => {
          await fetcher(path).catch(() => undefined);
        });
        expect(result.current.admin.sessionExpired).toBe(true);
        expect(result.current.admin.data.connection.mode).toBe("demo");
        expect(result.current.admin.data.actor.id).toBe("demo-operator");
        expect(result.current.workspace.page).toBeNull();
        expect(result.current.workspace.lastCursor).toBeNull();
        expect(result.current.workspace.schema.source).toBe("captured");
        expect(stepUpHeaders()).toEqual({});
        expect(sessionStorage.getItem("circles-admin-demo-v1")).toBeNull();
        expect(localStorage.getItem("circles-admin-demo-v1")).toBeNull();
      }
    );

    it.each([
      ["/api/admin/supabase/session", "Invalid provider bearer"],
      ...STEP_UP_MESSAGES.map(message => ["/api/admin/native-action", message]),
    ])(
      "preserves the live session for deliberate refusal at %s (%s)",
      async (path, message) => {
        vi.stubGlobal(
          "fetch",
          fixtureFetch(() => response({ error: message }, 401))
        );
        const { result } = mount();
        await connect(result);
        setStepUpToken("synthetic-working-token");
        await act(async () => {
          await fetcher(path).catch(() => undefined);
        });
        expect(result.current.admin.sessionExpired).toBe(false);
        expect(result.current.admin.data.connection.mode).toBe("live");
        expect(stepUpHeaders()).toEqual({
          "x-admin-step-up": "synthetic-working-token",
        });
      }
    );

    it.each([null, "unstructured response"])(
      "expires on an ordinary 401 even with a non-object payload (%s)",
      async payload => {
        vi.stubGlobal(
          "fetch",
          fixtureFetch(() => response(payload, 401))
        );
        const { result } = mount();
        await connect(result);
        await act(async () => {
          await fetcher("/api/admin/sessions").catch(() => undefined);
        });
        expect(result.current.admin.sessionExpired).toBe(true);
      }
    );

    it("expires on an ordinary 401 even when JSON cannot be read", async () => {
      vi.stubGlobal(
        "fetch",
        fixtureFetch(() => {
          const unreadable = response(null, 401);
          unreadable.json = async () => {
            throw new Error("Synthetic unreadable body");
          };
          return unreadable;
        })
      );
      const { result } = mount();
      await connect(result);
      await act(async () => {
        await fetcher("/api/admin/sessions").catch(() => undefined);
      });
      expect(result.current.admin.sessionExpired).toBe(true);
    });

    it("ignores an old request's late 401 after a new account connects", async () => {
      const late = deferred<Response>();
      let account = "old-synthetic-operator";
      vi.stubGlobal(
        "fetch",
        fixtureFetch(
          () => late.promise,
          () => liveSnapshot(account)
        )
      );
      const { result } = mount();
      await connect(result);
      const request = fetcher("/api/admin/sessions").catch(error => error);
      account = "new-synthetic-operator";
      await connect(result);
      late.resolve(
        response({ error: "Administrative authentication is required" }, 401)
      );
      await act(async () => {
        await request;
      });
      expect(result.current.admin.sessionExpired).toBe(false);
      expect(result.current.admin.data.actor.id).toBe("new-synthetic-operator");
      expect(result.current.admin.data.connection.mode).toBe("live");
    });
  });

  it("notifies once for concurrent failures in one session epoch", async () => {
    const late = deferred<Response>();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => late.promise)
    );
    const listener = vi.fn();
    const unsubscribe = onAdminSessionExpired(listener);
    const before = adminSessionEpoch();
    const first = api("/api/admin/sessions").catch(() => undefined);
    const second = adminDataFetch("/api/admin/audit/export").catch(
      () => undefined
    );
    late.resolve(
      response({ error: "Administrative authentication is required" }, 401)
    );
    await Promise.all([first, second]);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(adminSessionEpoch()).toBe(before + 1);
    unsubscribe();
  });
});

describe("account-loss invalidates pending work", () => {
  it.each(["schema", "page"])(
    "does not repopulate from a late successful source %s response",
    async kind => {
      const late = deferred<Response>();
      const fetchMock = fixtureFetch(() =>
        response({ error: "Administrative authentication is required" }, 401)
      );
      vi.stubGlobal("fetch", fetchMock);
      const { result } = mount();
      await connect(result);
      vi.stubGlobal(
        "fetch",
        vi.fn((path: string) =>
          path === "/api/admin/sessions"
            ? Promise.resolve(
                response(
                  { error: "Administrative authentication is required" },
                  401
                )
              )
            : late.promise
        )
      );
      let pending!: Promise<unknown>;
      act(() => {
        pending =
          kind === "schema"
            ? result.current.workspace.refreshSchema()
            : result.current.workspace.requestPage(pageRequest);
      });
      await act(async () => {
        await adminDataFetch("/api/admin/sessions").catch(() => undefined);
      });
      late.resolve(response(kind === "schema" ? schema() : sourcePage));
      await act(async () => {
        await pending;
      });
      expect(result.current.workspace.page).toBeNull();
      expect(result.current.workspace.lastCursor).toBeNull();
      expect(result.current.workspace.schema.source).toBe("captured");
      expect(result.current.admin.data.connection.mode).toBe("demo");
    }
  );

  it("clears legacy and native pending verification, and cancellation prevents later replay", async () => {
    const fetchMock = fixtureFetch(path =>
      response(
        {
          error:
            path === "/api/admin/sessions"
              ? "Administrative authentication is required"
              : STEP_UP_REQUIRED_MESSAGE,
        },
        401
      )
    );
    vi.stubGlobal("fetch", fetchMock);
    const { result } = mount();
    await connect(result);
    const action: AdminAction = {
      type: "operator.revoke",
      id: "synthetic-target",
      note: "Synthetic review",
    };
    await act(async () => {
      await result.current.admin.onAction(action).catch(() => undefined);
    });
    expect(result.current.admin.pendingStepUp).toEqual(action);
    let native!: Promise<NativeResult | Error>;
    act(() => {
      native = result.current.workspace
        .runNativeAction(
          { type: "post.restore", id: "43", note: "Synthetic review" },
          "synthetic-id"
        )
        .catch(error => error);
    });
    await waitFor(() => expect(result.current.nativePending).toBe(true));
    await act(async () => {
      await adminDataFetch("/api/admin/sessions").catch(() => undefined);
      expect(await native).toBeInstanceOf(Error);
    });
    expect(result.current.admin.pendingStepUp).toBeNull();
    expect(result.current.nativePending).toBe(false);
    const count = fetchMock.mock.calls.length;
    await act(async () => {
      await completeNativeStepUp("unused-synthetic-token");
      await result.current.admin.retryStepUp("unused-synthetic-token");
    });
    expect(fetchMock.mock.calls).toHaveLength(count);
    expect(stepUpHeaders()).toEqual({});
  });

  it.each(["switchDemo", "resetDemo", "logout", "connectLive"] as const)(
    "cancels old native verification at the %s boundary",
    async method => {
      const fetchMock = fixtureFetch(path =>
        path === "/api/admin/logout"
          ? response({})
          : response({ error: STEP_UP_REQUIRED_MESSAGE }, 401)
      );
      vi.stubGlobal("fetch", fetchMock);
      const { result } = mount();
      await connect(result);
      let native!: Promise<NativeResult | Error>;
      act(() => {
        native = result.current.workspace
          .runNativeAction(
            { type: "user.suspend", userId: "42", note: "Synthetic review" },
            "synthetic-id"
          )
          .catch(error => error);
      });
      await waitFor(() => expect(result.current.nativePending).toBe(true));
      await act(async () => {
        await result.current.admin[method]();
        expect(await native).toBeInstanceOf(Error);
      });
      const count = fetchMock.mock.calls.filter(
        ([path]) => path === "/api/admin/native-action"
      ).length;
      await act(async () => {
        await completeNativeStepUp("unused-synthetic-token");
      });
      expect(
        fetchMock.mock.calls.filter(
          ([path]) => path === "/api/admin/native-action"
        )
      ).toHaveLength(count);
      expect(result.current.nativePending).toBe(false);
    }
  );
});
