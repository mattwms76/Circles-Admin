// Author: Grok
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NativeAction, NativeResult } from "@shared/parity";
import { TABLE_POLICIES } from "@shared/parity-policy";
import {
  STEP_UP_REQUIRED_MESSAGE,
  STEP_UP_REJECTED_MESSAGE,
} from "@shared/const";
import { setStepUpToken, stepUpHeaders } from "./step-up";
import {
  cancelNativeStepUp,
  completeNativeStepUp,
  useNativeStepUpPending,
} from "./native-step-up";
import { useDataWorkspace } from "./useData";

const actions: NativeAction[] = [
  { type: "user.suspend", userId: "42", note: "Synthetic safety review" },
  { type: "user.unsuspend", userId: "42", note: "Synthetic safety review" },
  { type: "post.takedown", id: "43", note: "Synthetic safety review" },
  { type: "post.restore", id: "43", note: "Synthetic safety review" },
];
const requestId = "7b1402de-aaa0-4000-8000-111111111111";

function response(payload: unknown, status = 200): Response {
  return { ok: status < 400, status, json: async () => payload } as Response;
}

function nativeFetch(
  handler: (init: RequestInit) => Response | Promise<Response>
) {
  return vi.fn((path: string, init: RequestInit = {}) => {
    if (path === "/api/admin/schema") {
      return Promise.resolve(
        response({
          source: "live",
          ready: true,
          sourceWritesReady: true,
          policies: TABLE_POLICIES,
          diagnostics: { issues: [] },
        })
      );
    }
    if (path === "/api/admin/native-action")
      return Promise.resolve(handler(init));
    throw new Error(`Unexpected synthetic route: ${path}`);
  });
}

function applied(action: NativeAction): NativeResult {
  return {
    action: action.type,
    targetId: "42",
    requestId,
    idempotent: false,
    sourceApplied: true,
  };
}

function hook() {
  return renderHook(
    ({ mode, actorId }) => ({
      workspace: useDataWorkspace({ mode, actorId }),
      pending: useNativeStepUpPending(),
    }),
    {
      initialProps: {
        mode: "live" as "live" | "demo",
        actorId: "synthetic-operator:admin",
      },
    }
  );
}

beforeEach(() => setStepUpToken(null));
afterEach(() => {
  cancelNativeStepUp();
  setStepUpToken(null);
  vi.unstubAllGlobals();
});

describe.each(actions)("native step-up: $type", action => {
  it("presents the memory-only fresh token with the cookie and exact payload", async () => {
    setStepUpToken("synthetic-fresh-token");
    const fetchMock = nativeFetch(() => response(applied(action)));
    vi.stubGlobal("fetch", fetchMock);
    const { result } = hook();
    await act(async () => {
      expect(
        await result.current.workspace.runNativeAction(action, requestId)
      ).toEqual(applied(action));
    });
    const requests = fetchMock.mock.calls.filter(
      ([path]) => path === "/api/admin/native-action"
    );
    expect(requests).toHaveLength(1);
    const init = requests[0][1]!;
    expect(new Headers(init.headers).get("x-admin-step-up")).toBe(
      "synthetic-fresh-token"
    );
    expect(new Headers(init.headers).get("x-request-id")).toBe(requestId);
    expect(new Headers(init.headers).get("authorization")).toBeNull();
    expect(init.credentials).toBe("include");
    expect(JSON.parse(String(init.body))).toEqual(action);
    expect(result.current.pending).toBe(false);
  });

  it.each(["missing", "stale"])(
    "re-verifies a %s token and retries the same request id and payload",
    async freshness => {
      if (freshness === "stale") setStepUpToken("synthetic-stale-token");
      const sent: RequestInit[] = [];
      const fetchMock = nativeFetch(init => {
        sent.push(init);
        return sent.length === 1
          ? response(
              {
                error:
                  freshness === "missing"
                    ? STEP_UP_REQUIRED_MESSAGE
                    : STEP_UP_REJECTED_MESSAGE,
              },
              401
            )
          : response(applied(action));
      });
      vi.stubGlobal("fetch", fetchMock);
      const { result } = hook();
      let outcome!: Promise<NativeResult | Error>;
      act(() => {
        outcome = result.current.workspace
          .runNativeAction(action, requestId)
          .catch(error => error);
      });
      await waitFor(() => expect(result.current.pending).toBe(true));
      expect(sent).toHaveLength(1);
      expect(new Headers(sent[0].headers).get("x-admin-step-up")).toBe(
        freshness === "missing" ? null : "synthetic-stale-token"
      );
      await act(async () => {
        await completeNativeStepUp("synthetic-newly-verified-token");
        expect(await outcome).toEqual(applied(action));
      });
      expect(sent).toHaveLength(2);
      expect(
        sent.map(init => new Headers(init.headers).get("x-request-id"))
      ).toEqual([requestId, requestId]);
      expect(sent[1].body).toBe(sent[0].body);
      expect(new Headers(sent[1].headers).get("x-admin-step-up")).toBe(
        "synthetic-newly-verified-token"
      );
      expect(stepUpHeaders()).toEqual({
        "x-admin-step-up": "synthetic-newly-verified-token",
      });
      expect(result.current.pending).toBe(false);
    }
  );

  it("sends no retry when verification is cancelled", async () => {
    const fetchMock = nativeFetch(() =>
      response({ error: STEP_UP_REQUIRED_MESSAGE }, 401)
    );
    vi.stubGlobal("fetch", fetchMock);
    const { result } = hook();
    let outcome!: Promise<NativeResult | Error>;
    act(() => {
      outcome = result.current.workspace
        .runNativeAction(action, requestId)
        .catch(error => error);
    });
    await waitFor(() => expect(result.current.pending).toBe(true));
    await act(async () => {
      cancelNativeStepUp();
      expect(await outcome).toMatchObject({
        message: "Re-verification was cancelled. Nothing was changed.",
      });
      await completeNativeStepUp("unused-synthetic-token");
    });
    expect(
      fetchMock.mock.calls.filter(
        ([path]) => path === "/api/admin/native-action"
      )
    ).toHaveLength(1);
    expect(stepUpHeaders()).toEqual({});
  });

  it("does not fall back or loop when fresh verification is still refused", async () => {
    const sent: RequestInit[] = [];
    const fetchMock = nativeFetch(init => {
      sent.push(init);
      return response(
        {
          error:
            sent.length === 1
              ? STEP_UP_REQUIRED_MESSAGE
              : STEP_UP_REJECTED_MESSAGE,
        },
        401
      );
    });
    vi.stubGlobal("fetch", fetchMock);
    const { result } = hook();
    let outcome!: Promise<NativeResult | Error>;
    act(() => {
      outcome = result.current.workspace
        .runNativeAction(action, requestId)
        .catch(error => error);
    });
    await waitFor(() => expect(result.current.pending).toBe(true));
    await act(async () => {
      await completeNativeStepUp("synthetic-refused-token");
      expect(await outcome).toMatchObject({
        message: STEP_UP_REJECTED_MESSAGE,
        status: 401,
      });
    });
    expect(sent).toHaveLength(2);
    expect(new Headers(sent[1].headers).get("x-admin-step-up")).toBe(
      "synthetic-refused-token"
    );
    expect(result.current.pending).toBe(false);
  });
});

describe("native action connection isolation", () => {
  it.each(["demo", "account", "role", "unmount"])(
    "never sends an old queued retry after %s changes",
    async transition => {
      const action = actions[2];
      const fetchMock = nativeFetch(() =>
        response({ error: STEP_UP_REQUIRED_MESSAGE }, 401)
      );
      vi.stubGlobal("fetch", fetchMock);
      const { result, rerender, unmount } = hook();
      let outcome!: Promise<NativeResult | Error>;
      act(() => {
        outcome = result.current.workspace
          .runNativeAction(action, requestId)
          .catch(error => error);
      });
      await waitFor(() => expect(result.current.pending).toBe(true));
      if (transition === "unmount") unmount();
      else
        rerender({
          mode: transition === "demo" ? "demo" : "live",
          actorId:
            transition === "account"
              ? "next-operator:admin"
              : transition === "role"
                ? "synthetic-operator:analyst"
                : "synthetic-operator:admin",
        });
      await act(async () => {
        await completeNativeStepUp("synthetic-next-token");
        expect(await outcome).toBeInstanceOf(Error);
      });
      expect(
        fetchMock.mock.calls.filter(
          ([path]) => path === "/api/admin/native-action"
        )
      ).toHaveLength(1);
    }
  );

  it("makes no native request from demo and sends no token for an ordinary membership action", async () => {
    setStepUpToken("synthetic-sensitive-token");
    const action: NativeAction = {
      type: "membership.approve",
      circleId: "3",
      userId: "42",
      note: "Synthetic approval",
    };
    const fetchMock = nativeFetch(() => response(applied(action)));
    vi.stubGlobal("fetch", fetchMock);
    const { result, rerender } = hook();
    await act(async () => {
      await result.current.workspace.runNativeAction(action, requestId);
    });
    const calls = fetchMock.mock.calls.filter(
      ([path]) => path === "/api/admin/native-action"
    );
    expect(new Headers(calls[0][1]!.headers).get("x-admin-step-up")).toBeNull();
    rerender({ mode: "demo", actorId: "demo-operator" });
    await expect(
      result.current.workspace.runNativeAction(actions[0], requestId)
    ).rejects.toThrow("metadata-only demo");
    expect(
      fetchMock.mock.calls.filter(
        ([path]) => path === "/api/admin/native-action"
      )
    ).toHaveLength(1);
  });

  it("does not open verification for a non-401 refusal", async () => {
    vi.stubGlobal(
      "fetch",
      nativeFetch(() => response({ error: STEP_UP_REQUIRED_MESSAGE }, 403))
    );
    const { result } = hook();
    await expect(
      result.current.workspace.runNativeAction(actions[0], requestId)
    ).rejects.toMatchObject({ status: 403 });
    expect(result.current.pending).toBe(false);
  });
});
