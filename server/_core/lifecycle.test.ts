import { describe, expect, it } from "vitest";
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

describe("process shutdown", () => {
  it("closes the server, then the pool once, then exits", async () => {
    const steps: string[] = [];
    const signals = control();
    let close: ((error?: Error) => void) | undefined;
    attachShutdown(signals.target, {
      server: {
        close(callback) {
          steps.push("close");
          close = callback;
        },
      },
      closePool: async () => {
        steps.push("pool");
      },
      exit: code => {
        steps.push(`exit:${code}`);
      },
      timeoutMs: 1_000,
    });

    signals.signal("SIGTERM");
    expect(steps).toEqual(["close"]);
    close?.();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(steps).toEqual(["close", "pool", "exit:0"]);
  });

  it("exits immediately on a second signal", () => {
    const codes: number[] = [];
    const signals = control();
    attachShutdown(signals.target, {
      server: {
        close() {
          /* Still draining. */
        },
      },
      closePool: async () => undefined,
      exit: code => {
        codes.push(code);
      },
    });
    signals.signal("SIGINT");
    signals.signal("SIGINT");
    expect(codes).toEqual([1]);
  });
});
