// Author: Grok
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { attachShutdown, type ShutdownControl } from "./lifecycle";

function control() {
  const listeners = new Map<"SIGTERM" | "SIGINT", () => void>();
  const target: ShutdownControl = {
    on(signal, listener) {
      listeners.set(signal, listener);
    },
  };
  return {
    target,
    signal(name: "SIGTERM" | "SIGINT") {
      listeners.get(name)?.();
    },
  };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("process shutdown", () => {
  it.each(["SIGTERM", "SIGINT"] as const)(
    "%s marks draining before closing HTTP, then awaits the pool once",
    async signal => {
      const steps: string[] = [];
      const signals = control();
      let close!: (error?: Error) => void;
      let finishPool!: () => void;
      const closePool = vi.fn(
        () =>
          new Promise<void>(resolve => {
            steps.push("pool");
            finishPool = resolve;
          })
      );
      attachShutdown(signals.target, {
        server: {
          close(callback) {
            steps.push("close");
            close = callback;
          },
        },
        onDrain: () => steps.push("draining"),
        closePool,
        exit: code => steps.push(`exit:${code}`),
      });

      signals.signal(signal);
      expect(steps).toEqual(["draining", "close"]);
      expect(closePool).not.toHaveBeenCalled();
      close();
      await vi.advanceTimersByTimeAsync(0);
      expect(steps).toEqual(["draining", "close", "pool"]);
      expect(closePool).toHaveBeenCalledTimes(1);
      finishPool();
      await vi.advanceTimersByTimeAsync(0);
      expect(steps).toEqual(["draining", "close", "pool", "exit:0"]);
      expect(vi.getTimerCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(steps.filter(step => step.startsWith("exit:"))).toEqual([
        "exit:0",
      ]);
    }
  );

  it("keeps the production deadline at ten seconds for a held HTTP request", async () => {
    const signals = control();
    const exit = vi.fn();
    const closePool = vi.fn(async () => undefined);
    attachShutdown(signals.target, {
      server: { close: vi.fn() },
      closePool,
      exit,
    });
    signals.signal("SIGTERM");
    await vi.advanceTimersByTimeAsync(9_999);
    expect(exit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
    expect(closePool).not.toHaveBeenCalled();
  });

  it("uses one deadline for HTTP drain and a stalled pool close together", async () => {
    const signals = control();
    const exit = vi.fn();
    let close!: (error?: Error) => void;
    const closePool = vi.fn(() => new Promise<void>(() => undefined));
    attachShutdown(signals.target, {
      server: {
        close: callback => {
          close = callback;
        },
      },
      closePool,
      exit,
      timeoutMs: 1_000,
    });
    signals.signal("SIGINT");
    await vi.advanceTimersByTimeAsync(600);
    close();
    await vi.advanceTimersByTimeAsync(399);
    expect(closePool).toHaveBeenCalledTimes(1);
    expect(exit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
  });

  it("attempts pool cleanup after a server-close callback error and exits nonzero", async () => {
    const signals = control();
    const exit = vi.fn();
    const closePool = vi.fn(async () => undefined);
    const output = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    attachShutdown(signals.target, {
      server: {
        close: callback =>
          callback(new Error("secret driver details\nsecond log line")),
      },
      closePool,
      exit,
    });
    signals.signal("SIGTERM");
    await vi.advanceTimersByTimeAsync(0);
    expect(closePool).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
    expect(vi.getTimerCount()).toBe(0);
    expect(output).not.toHaveBeenCalled();
  });

  it.each(["reject", "throw"] as const)(
    "exits nonzero when pool cleanup fails by %s without leaking its error",
    async mode => {
      const signals = control();
      const exit = vi.fn();
      const output = vi
        .spyOn(console, "error")
        .mockImplementation(() => undefined);
      const closePool = vi.fn(() => {
        const error = new Error(
          "postgres://synthetic:secret@invalid/fixture\nsecret"
        );
        if (mode === "throw") throw error;
        return Promise.reject(error);
      });
      attachShutdown(signals.target, {
        server: { close: callback => callback() },
        closePool,
        exit,
      });
      signals.signal("SIGTERM");
      await vi.advanceTimersByTimeAsync(0);
      expect(closePool).toHaveBeenCalledTimes(1);
      expect(exit).toHaveBeenCalledExactlyOnceWith(1);
      expect(vi.getTimerCount()).toBe(0);
      expect(output).not.toHaveBeenCalled();
    }
  );

  it.each([
    ["SIGTERM", "SIGTERM"],
    ["SIGINT", "SIGINT"],
    ["SIGTERM", "SIGINT"],
    ["SIGINT", "SIGTERM"],
  ] as const)(
    "forces immediate exit on %s then %s without repeated cleanup",
    (first, second) => {
      const signals = control();
      const exit = vi.fn();
      const close = vi.fn();
      const closePool = vi.fn(async () => undefined);
      const onDrain = vi.fn();
      attachShutdown(signals.target, {
        server: { close },
        closePool,
        onDrain,
        exit,
      });
      signals.signal(first);
      signals.signal(second);
      expect(exit).toHaveBeenCalledExactlyOnceWith(1);
      expect(onDrain).toHaveBeenCalledTimes(1);
      expect(close).toHaveBeenCalledTimes(1);
      expect(closePool).not.toHaveBeenCalled();
    }
  );
});
