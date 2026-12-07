// Author: Grok
import { StrictMode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { STEP_UP_MESSAGES } from "@shared/const";
import type { NativeAction } from "@shared/parity";
import { TABLE_POLICIES } from "@shared/parity-policy";
import { useDataWorkspace, type UseDataWorkspaceOptions } from "./useData";
import {
  awaitNativeStepUp,
  cancelNativeStepUp,
  completeNativeStepUp,
  useNativeStepUpPending,
} from "./native-step-up";
import { setStepUpToken, stepUpHeaders } from "./step-up";

vi.mock("./useAdmin", () => ({ authHeaders: () => ({}) }));

const live: UseDataWorkspaceOptions = {
  mode: "live",
  actorId: "old-operator:owner",
};
const action: NativeAction = {
  type: "user.suspend",
  userId: "41",
  note: "Synthetic reason",
};
const resultBody = {
  action: "user.suspend",
  targetId: "41",
  sourceApplied: true,
  requestId: "synthetic",
  idempotent: false,
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
const refusal = () => json({ error: STEP_UP_MESSAGES[0] }, 401);

function install(
  nativeResponse: (index: number) => Promise<Response> = async index =>
    index === 0 ? refusal() : json(resultBody)
) {
  const posts: RequestInit[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, options?: RequestInit) => {
      if (url === "/api/admin/schema") {
        return json({
          schema: "circles_app",
          source: "live",
          ready: true,
          sourceWritesReady: true,
          policies: TABLE_POLICIES,
          diagnostics: { issues: [] },
        });
      }
      if (url === "/api/admin/native-action") {
        posts.push(options ?? {});
        return nativeResponse(posts.length - 1);
      }
      throw new Error(`Unexpected synthetic request: ${url}`);
    })
  );
  return posts;
}

function workspace(props: UseDataWorkspaceOptions) {
  return {
    ...useDataWorkspace(props),
    stepUpPending: useNativeStepUpPending(),
  };
}

// Attach the rejection handler at request creation, including synchronous aborts.
function outcome<T>(promise: Promise<T>) {
  return promise.then(
    value => ({ value, error: undefined }),
    (error: Error) => ({ value: undefined, error })
  );
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(finish => {
    resolve = finish;
  });
  return { promise, resolve };
}

afterEach(() => {
  cancelNativeStepUp();
  setStepUpToken(null);
  vi.unstubAllGlobals();
});

describe("INT-01 native action / step-up context integration (synthetic only)", () => {
  it.each([
    { mode: "demo", actorId: "other-operator:owner" },
    { mode: "demo", actorId: live.actorId },
    { mode: "live", actorId: "other-operator:owner" },
    { mode: "live", actorId: "old-operator:moderator" },
  ] satisfies UseDataWorkspaceOptions[])(
    "never replays an old live payload after switching to $mode / $actorId",
    async next => {
      const posts = install();
      const hook = renderHook(workspace, { initialProps: live });
      await waitFor(() =>
        expect(hook.result.current.schemaState).toBe("ready")
      );
      let pending!: ReturnType<typeof outcome>;
      act(() => {
        pending = outcome(
          hook.result.current.runNativeAction(action, "synthetic")
        );
      });
      await waitFor(() => expect(hook.result.current.stepUpPending).toBe(true));

      hook.rerender(next);
      await act(async () => {
        expect((await pending).error?.name).toBe("AbortError");
        await completeNativeStepUp("synthetic-not-a-real-token");
      });
      expect(posts).toHaveLength(1);
      expect(posts[0].signal?.aborted).toBe(true);
      expect(hook.result.current.stepUpPending).toBe(false);
      expect(stepUpHeaders()).toEqual({});
      if (next.mode === "demo") {
        expect(hook.result.current.schema.source).toBe("captured");
      }
    }
  );

  it("aborts its own waiter on unmount and rejects a retained callback before initial send", async () => {
    const posts = install();
    const hook = renderHook(workspace, { initialProps: live });
    const run = hook.result.current.runNativeAction;
    let pending!: ReturnType<typeof outcome>;
    act(() => {
      pending = outcome(run(action, "synthetic"));
    });
    await waitFor(() => expect(hook.result.current.stepUpPending).toBe(true));
    hook.unmount();
    expect((await pending).error?.name).toBe("AbortError");
    await completeNativeStepUp("synthetic-not-a-real-token");
    await expect(run(action, "retained-callback")).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(posts).toHaveLength(1);
    expect(posts[0].signal?.aborted).toBe(true);
    expect(stepUpHeaders()).toEqual({});
  });

  it("does not revive an old callback or retry after account A -> B -> A", async () => {
    const posts = install(async () => refusal());
    const hook = renderHook(workspace, { initialProps: live });
    const oldRun = hook.result.current.runNativeAction;
    let old!: ReturnType<typeof outcome>;
    act(() => {
      old = outcome(oldRun(action, "old-A"));
    });
    await waitFor(() => expect(hook.result.current.stepUpPending).toBe(true));
    hook.rerender({ mode: "live", actorId: "operator-B:owner" });
    hook.rerender(live);
    expect((await old).error?.name).toBe("AbortError");
    await expect(oldRun(action, "retained-A")).rejects.toMatchObject({
      name: "AbortError",
    });
    await completeNativeStepUp("stale-A-token");
    expect(posts).toHaveLength(1);
    expect(stepUpHeaders()).toEqual({});
  });

  it.each([
    action,
    { type: "stream.forceEnd", id: "4", note: "Synthetic reason" },
  ] satisfies NativeAction[])(
    "rejects an already-aborted caller signal before sending $type",
    async target => {
      const posts = install();
      const hook = renderHook(workspace, { initialProps: live });
      const controller = new AbortController();
      controller.abort();
      await expect(
        hook.result.current.runNativeAction(
          target,
          "synthetic",
          controller.signal
        )
      ).rejects.toMatchObject({ name: "AbortError" });
      expect(posts).toHaveLength(0);
      expect(hook.result.current.stepUpPending).toBe(false);
    }
  );

  it("cancels only the action's own waiter when its caller scope is invalidated", async () => {
    const posts = install();
    const hook = renderHook(workspace, { initialProps: live });
    const controller = new AbortController();
    const remove = vi.spyOn(controller.signal, "removeEventListener");
    let pending!: ReturnType<typeof outcome>;
    act(() => {
      pending = outcome(
        hook.result.current.runNativeAction(
          action,
          "synthetic",
          controller.signal
        )
      );
    });
    await waitFor(() => expect(hook.result.current.stepUpPending).toBe(true));
    await act(async () => {
      controller.abort();
      expect((await pending).error?.name).toBe("AbortError");
      await completeNativeStepUp("synthetic-not-a-real-token");
    });
    expect(posts).toHaveLength(1);
    expect(posts[0].signal?.aborted).toBe(true);
    expect(remove).toHaveBeenCalledWith("abort", expect.any(Function));
    expect(hook.result.current.stepUpPending).toBe(false);
    expect(stepUpHeaders()).toEqual({});
  });

  it.each(["identity", "caller", "unmount"] as const)(
    "does not register a delayed stale refusal or replace a newer waiter after %s invalidation",
    async boundary => {
      const delayed = deferred<Response>();
      const posts = install(() => delayed.promise);
      const hook = renderHook(workspace, { initialProps: live });
      const controller = new AbortController();
      let old!: ReturnType<typeof outcome>;
      act(() => {
        old = outcome(
          hook.result.current.runNativeAction(action, "old", controller.signal)
        );
      });
      expect(posts).toHaveLength(1);
      if (boundary === "identity") {
        hook.rerender({ mode: "demo", actorId: "other-operator:owner" });
      } else if (boundary === "caller") {
        controller.abort();
      } else {
        hook.unmount();
      }
      const retry = vi.fn(async () => "new-owner-result");
      let newer!: Promise<string>;
      act(() => {
        newer = awaitNativeStepUp(retry);
      });
      await act(async () => {
        // The synthetic transport intentionally ignores abort and returns late.
        delayed.resolve(refusal());
        expect((await old).error?.name).toBe("AbortError");
        await completeNativeStepUp("new-owner-token");
        expect(await newer).toBe("new-owner-result");
      });
      expect(posts).toHaveLength(1);
      expect(retry).toHaveBeenCalledExactlyOnceWith("new-owner-token");
    }
  );

  it("does not let an older hook's account cleanup cancel another hook's newer waiter", async () => {
    const posts = install(async () => refusal());
    const older = renderHook(workspace, { initialProps: live });
    const newer = renderHook(workspace, {
      initialProps: {
        mode: "live",
        actorId: "new-operator:owner",
      } satisfies UseDataWorkspaceOptions,
    });
    let first!: ReturnType<typeof outcome>;
    let second!: ReturnType<typeof outcome>;
    act(() => {
      first = outcome(older.result.current.runNativeAction(action, "first"));
    });
    await waitFor(() => expect(older.result.current.stepUpPending).toBe(true));
    act(() => {
      second = outcome(newer.result.current.runNativeAction(action, "second"));
    });
    await waitFor(async () =>
      expect((await first).error?.message).toMatch(/replaced/)
    );
    older.rerender({ mode: "demo", actorId: "other-operator:owner" });
    expect(newer.result.current.stepUpPending).toBe(true);
    await act(async () => {
      await completeNativeStepUp("new-owner-token");
      expect((await second).error?.message).toBe(STEP_UP_MESSAGES[0]);
    });
    expect(posts).toHaveLength(3);
    expect(new Headers(posts[2].headers).get("x-request-id")).toBe("second");
  });

  it("preserves the exact DTO and request ID on a still-current retry, including StrictMode", async () => {
    const posts = install();
    const hook = renderHook(workspace, {
      initialProps: live,
      wrapper: StrictMode,
    });
    const draft: NativeAction = { ...action };
    const controller = new AbortController();
    const remove = vi.spyOn(controller.signal, "removeEventListener");
    let pending!: ReturnType<typeof outcome>;
    act(() => {
      pending = outcome(
        hook.result.current.runNativeAction(
          draft,
          "synthetic",
          controller.signal
        )
      );
    });
    await waitFor(() => expect(hook.result.current.stepUpPending).toBe(true));
    draft.note = "Changed caller draft must not change the captured retry";
    await act(async () => {
      await completeNativeStepUp("fresh-synthetic-token");
      expect((await pending).value).toEqual(resultBody);
    });
    expect(posts).toHaveLength(2);
    expect(posts[1].body).toBe(posts[0].body);
    expect(posts[1].body).toBe(JSON.stringify(action));
    expect(posts[1].signal).toBe(posts[0].signal);
    expect(new Headers(posts[0].headers).get("x-request-id")).toBe("synthetic");
    expect(new Headers(posts[1].headers).get("x-request-id")).toBe("synthetic");
    expect(new Headers(posts[1].headers).get("x-admin-step-up")).toBe(
      "fresh-synthetic-token"
    );
    expect(remove).toHaveBeenCalledWith("abort", expect.any(Function));
    expect(hook.result.current.stepUpPending).toBe(false);
  });

  it("does not expand step-up or token capability to a non-sensitive operation", async () => {
    const posts = install(async () => json(resultBody));
    setStepUpToken("sensitive-token");
    const hook = renderHook(workspace, { initialProps: live });
    await act(async () => {
      await hook.result.current.runNativeAction(
        { type: "stream.forceEnd", id: "4", note: "Synthetic reason" },
        "non-sensitive"
      );
    });
    expect(posts).toHaveLength(1);
    expect(new Headers(posts[0].headers).has("x-admin-step-up")).toBe(false);
    expect(hook.result.current.stepUpPending).toBe(false);
  });
});
