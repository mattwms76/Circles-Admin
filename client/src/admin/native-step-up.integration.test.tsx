// Author: Grok
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  awaitNativeStepUp,
  cancelNativeStepUp,
  completeNativeStepUp,
  useNativeStepUpPending,
} from "./native-step-up";
import { setStepUpToken, stepUpHeaders } from "./step-up";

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
});

describe("native step-up signal / token / waiter integration", () => {
  it("rejects an already-stale signal without replacing a newer owner's waiter", async () => {
    const view = renderHook(useNativeStepUpPending);
    const freshRetry = vi.fn(async () => "fresh-result");
    let fresh!: Promise<string>;
    act(() => {
      fresh = awaitNativeStepUp(freshRetry);
    });
    const stale = new AbortController();
    stale.abort();
    const staleRetry = vi.fn(async () => "stale-result");
    await expect(
      awaitNativeStepUp(staleRetry, stale.signal)
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(view.result.current).toBe(true);
    expect(stepUpHeaders()).toEqual({});
    await act(async () => {
      await completeNativeStepUp("fresh-token");
      expect(await fresh).toBe("fresh-result");
    });
    expect(staleRetry).not.toHaveBeenCalled();
    expect(freshRetry).toHaveBeenCalledExactlyOnceWith("fresh-token");
    expect(view.result.current).toBe(false);
  });

  it("aborts a waiting owner before token storage or replay and removes its exact listener", async () => {
    const view = renderHook(useNativeStepUpPending);
    const controller = new AbortController();
    const add = vi.spyOn(controller.signal, "addEventListener");
    const remove = vi.spyOn(controller.signal, "removeEventListener");
    const retry = vi.fn(async () => "result");
    let waiting!: Promise<string>;
    act(() => {
      waiting = awaitNativeStepUp(retry, controller.signal);
    });
    const rejected = expect(waiting).rejects.toMatchObject({
      name: "AbortError",
    });
    await act(async () => {
      controller.abort();
      await rejected;
      await completeNativeStepUp("stale-token");
    });
    expect(retry).not.toHaveBeenCalled();
    expect(stepUpHeaders()).toEqual({});
    expect(view.result.current).toBe(false);
    expect(add).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledExactlyOnceWith(
      "abort",
      add.mock.calls[0][1]
    );
  });

  it("rechecks a stale signal at completion before storing the fresh token", async () => {
    const controller = new AbortController();
    const retry = vi.fn(async () => "result");
    const remove = vi.spyOn(controller.signal, "removeEventListener");
    const waiting = awaitNativeStepUp(retry, controller.signal);
    // Model invalidation at the completion boundary, even when the abort
    // listener has not delivered: the signal itself remains authoritative.
    vi.spyOn(controller.signal, "aborted", "get").mockReturnValue(true);
    const rejected = expect(waiting).rejects.toMatchObject({
      name: "AbortError",
    });
    await completeNativeStepUp("must-not-be-stored");
    await rejected;
    expect(stepUpHeaders()).toEqual({});
    expect(retry).not.toHaveBeenCalled();
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it("rechecks immediately before replay as well", async () => {
    const controller = new AbortController();
    const retry = vi.fn(async () => "result");
    const waiting = awaitNativeStepUp(retry, controller.signal);
    vi.spyOn(controller.signal, "aborted", "get")
      .mockReturnValueOnce(false)
      .mockReturnValue(true);
    const rejected = expect(waiting).rejects.toMatchObject({
      name: "AbortError",
    });
    await completeNativeStepUp("completion-token");
    await rejected;
    expect(retry).not.toHaveBeenCalled();
  });

  it("replacement cleans the old listener and an old abort cannot cancel the new waiter", async () => {
    const view = renderHook(useNativeStepUpPending);
    const older = new AbortController();
    const newer = new AbortController();
    const oldAdd = vi.spyOn(older.signal, "addEventListener");
    const oldRemove = vi.spyOn(older.signal, "removeEventListener");
    const newRemove = vi.spyOn(newer.signal, "removeEventListener");
    const oldRetry = vi.fn(async () => "old");
    let first!: Promise<string>;
    let second!: Promise<string>;
    act(() => {
      first = awaitNativeStepUp(oldRetry, older.signal);
    });
    const replaced = expect(first).rejects.toThrow(
      /replaced by a newer request/
    );
    act(() => {
      second = awaitNativeStepUp(async () => "new", newer.signal);
    });
    await replaced;
    expect(oldRemove).toHaveBeenCalledExactlyOnceWith(
      "abort",
      oldAdd.mock.calls[0][1]
    );
    act(() => older.abort());
    expect(view.result.current).toBe(true);
    await act(async () => {
      await completeNativeStepUp("new-token");
      expect(await second).toBe("new");
    });
    expect(oldRetry).not.toHaveBeenCalled();
    expect(newRemove).toHaveBeenCalledTimes(1);
    expect(view.result.current).toBe(false);
  });

  it.each(["resolve", "reject", "cancel"] as const)(
    "cleans the owner listener on %s while keeping the original public calls compatible",
    async terminal => {
      const controller = new AbortController();
      const add = vi.spyOn(controller.signal, "addEventListener");
      const remove = vi.spyOn(controller.signal, "removeEventListener");
      const retry = vi.fn(async () => {
        if (terminal === "reject") throw new Error("Synthetic retry refusal");
        return "result";
      });
      const waiting = awaitNativeStepUp(retry, controller.signal);
      const settled = waiting.catch((error: Error) => error);
      if (terminal === "cancel") cancelNativeStepUp();
      else await completeNativeStepUp("fresh-token");
      const result = await settled;
      if (terminal === "resolve") expect(result).toBe("result");
      else expect(result).toBeInstanceOf(Error);
      expect(remove).toHaveBeenCalledExactlyOnceWith(
        "abort",
        add.mock.calls[0][1]
      );
      const next = awaitNativeStepUp(async () => "next");
      controller.abort();
      await completeNativeStepUp("next-token");
      expect(await next).toBe("next");
    }
  );

  it("aborts an executing owner's waiter without claiming rollback or clearing a newer waiter", async () => {
    const view = renderHook(useNativeStepUpPending);
    const controller = new AbortController();
    const accepted = deferred<string>();
    const retry = vi.fn(() => accepted.promise);
    const remove = vi.spyOn(controller.signal, "removeEventListener");
    let waiting!: Promise<string>;
    act(() => {
      waiting = awaitNativeStepUp(retry, controller.signal);
    });
    let completing!: Promise<void>;
    act(() => {
      completing = completeNativeStepUp("first-token");
    });
    expect(retry).toHaveBeenCalledOnce();
    const rejected = expect(waiting).rejects.toThrow(
      /does not undo an already accepted source action/
    );
    await act(async () => {
      controller.abort();
      await rejected;
    });
    expect(remove).toHaveBeenCalledTimes(1);
    let newer!: Promise<string>;
    act(() => {
      newer = awaitNativeStepUp(async () => "new-result");
    });
    await act(async () => {
      accepted.resolve("already-accepted-result");
      await completing;
    });
    expect(view.result.current).toBe(true);
    await act(async () => {
      await completeNativeStepUp("new-token");
      expect(await newer).toBe("new-result");
    });
    expect(view.result.current).toBe(false);
  });
});
