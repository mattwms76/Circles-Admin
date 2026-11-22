import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createActionAdmission } from "./action-admission";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("per-operator action admission", () => {
  it("admits a generous burst of legitimate actions and rejects only past the window budget", () => {
    const admit = createActionAdmission();
    for (let index = 0; index < 30; index += 1)
      expect(admit("operator-a")).toEqual({ ok: true });
    const rejected = admit("operator-a");
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) expect(rejected.retryAfterSeconds).toBe(60);
  });

  it("resets the window after it expires and reports a shrinking retry-after", () => {
    const admit = createActionAdmission();
    for (let index = 0; index < 30; index += 1) admit("operator-a");
    vi.advanceTimersByTime(30_000);
    const midWindow = admit("operator-a");
    expect(midWindow.ok).toBe(false);
    if (!midWindow.ok) expect(midWindow.retryAfterSeconds).toBe(30);
    vi.advanceTimersByTime(31_000);
    expect(admit("operator-a")).toEqual({ ok: true });
  });

  it("keeps operators independent so one exhausted budget cannot lock out another", () => {
    const admit = createActionAdmission();
    for (let index = 0; index < 30; index += 1) admit("operator-a");
    expect(admit("operator-a").ok).toBe(false);
    expect(admit("operator-b")).toEqual({ ok: true });
    expect(admit("operator-b")).toEqual({ ok: true });
  });

  it("drops fully expired operators so the tracked set stays bounded", () => {
    const admit = createActionAdmission({ maxTrackedOperators: 2 });
    admit("operator-a");
    admit("operator-b");
    vi.advanceTimersByTime(61_000);
    // Both earlier operators expired; freed slots admit new operators.
    expect(admit("operator-c")).toEqual({ ok: true });
    expect(admit("operator-d")).toEqual({ ok: true });
    expect(admit("operator-e").ok).toBe(false);
  });

  it("rejects an unbounded key once instead of tracking it forever", () => {
    const admit = createActionAdmission();
    expect(admit("")).toEqual({ ok: true });
    for (let index = 0; index < 29; index += 1) admit("");
    expect(admit("").ok).toBe(false);
  });

  it("requires positive configuration values", () => {
    expect(() => createActionAdmission({ windowMs: 0 })).toThrow();
    expect(() => createActionAdmission({ maxPerWindow: -1 })).toThrow();
  });
});
