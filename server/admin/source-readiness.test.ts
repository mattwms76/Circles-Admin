// Author: Grok
import { describe, expect, it, vi } from "vitest";
import {
  SOURCE_READINESS_CACHE_MS,
  cachedSourceReadiness,
  clearSourceReadinessCache,
} from "./source-readiness";
import type { AdminTransactionalPool } from "./types";

function pool(): AdminTransactionalPool {
  return {
    query: vi.fn(),
    connect: vi.fn(),
  } as unknown as AdminTransactionalPool;
}

describe("bounded structural source readiness", () => {
  it("coalesces only one in-flight structural probe per pool", async () => {
    const target = pool();
    let resolve!: (value: { ready: boolean }) => void;
    const inspect = vi.fn(
      () => new Promise<{ ready: boolean }>(done => (resolve = done))
    );

    const first = cachedSourceReadiness(target, inspect, 100);
    const second = cachedSourceReadiness(target, inspect, 101);
    expect(inspect).toHaveBeenCalledOnce();
    resolve({ ready: true });
    await expect(Promise.all([first, second])).resolves.toEqual([
      { ready: true },
      { ready: true },
    ]);
  });

  it("expires the structural result and does not share it across pools", async () => {
    const firstPool = pool();
    const secondPool = pool();
    const first = vi.fn(async () => ({ ready: true }));
    const second = vi.fn(async () => ({ ready: false }));

    await cachedSourceReadiness(firstPool, first, 100);
    await cachedSourceReadiness(
      firstPool,
      first,
      100 + SOURCE_READINESS_CACHE_MS - 1
    );
    await cachedSourceReadiness(
      firstPool,
      first,
      100 + SOURCE_READINESS_CACHE_MS
    );
    await cachedSourceReadiness(secondPool, second, 101);

    expect(first).toHaveBeenCalledTimes(2);
    expect(second).toHaveBeenCalledOnce();
  });

  it("does not retain failed probes and exposes an explicit fixture cache seam", async () => {
    const target = pool();
    const failing = vi.fn(async () => {
      throw new Error("synthetic structural failure");
    });
    await expect(cachedSourceReadiness(target, failing, 100)).rejects.toThrow(
      "synthetic structural failure"
    );
    await expect(cachedSourceReadiness(target, failing, 101)).rejects.toThrow(
      "synthetic structural failure"
    );
    expect(failing).toHaveBeenCalledTimes(2);

    const inspect = vi.fn(async () => ({ ready: true }));
    await cachedSourceReadiness(target, inspect, 200);
    clearSourceReadinessCache(target);
    await cachedSourceReadiness(target, inspect, 201);
    expect(inspect).toHaveBeenCalledTimes(2);
  });
});
