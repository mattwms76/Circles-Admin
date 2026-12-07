// Author: Grok
import { describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { useRetainedMetrics } from "./useRetainedMetrics";
import { advanceAdminSessionEpoch } from "./session-loss";
import { api } from "./useAdmin";
import { stepUpHeaders } from "./step-up";
vi.mock("./useAdmin", () => ({ api: vi.fn() }));
vi.mock("./step-up", () => ({ stepUpHeaders: vi.fn(() => ({})) }));
const window = {
  from: "2026-12-01T00:00:00.000Z",
  to: "2026-12-03T00:00:00.000Z",
};
describe("retained GET hook affinity (mock API helper)", () => {
  it("does not activate in demo or without account epoch key", () => {
    const disabled = renderHook(() => useRetainedMetrics("actor:epoch", false));
    const unbound = renderHook(() => useRetainedMetrics(undefined, true));
    expect(disabled.result.current).toBeUndefined();
    expect(unbound.result.current).toBeUndefined();
  });
  it("calls only the exact bounded endpoint with GET and caller abort signal", async () => {
    vi.mocked(api).mockResolvedValue({ fixture: true });
    const view = renderHook(() => useRetainedMetrics("actor:epoch", true));
    const controller = new AbortController();
    await view.result.current!(window, { signal: controller.signal });
    expect(api).toHaveBeenCalledWith(
      `/api/admin/retained-metrics?${new URLSearchParams(window)}`,
      { method: "GET", signal: controller.signal, headers: {} }
    );
    expect(String(vi.mocked(api).mock.calls.at(-1)?.[0])).not.toContain(
      "actor"
    );
  });
  it("forwards existing independent MFA proof without attempting token refresh", async () => {
    vi.mocked(stepUpHeaders).mockReturnValueOnce({
      "x-admin-step-up": "fixture-proof",
    });
    vi.mocked(api).mockResolvedValue({ fixture: true });
    const view = renderHook(() => useRetainedMetrics("actor:epoch", true));
    await view.result.current!(window);
    expect(vi.mocked(api).mock.calls.at(-1)?.[1]?.headers).toEqual({
      "x-admin-step-up": "fixture-proof",
    });
  });
  it("rejects a pre-aborted request without network work", async () => {
    vi.mocked(api).mockClear();
    const view = renderHook(() => useRetainedMetrics("actor:epoch", true));
    const controller = new AbortController();
    controller.abort();
    await expect(
      view.result.current!(window, { signal: controller.signal })
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(api).not.toHaveBeenCalled();
  });
  it("rejects delayed responses and old loader calls after session epoch advances", async () => {
    let resolve!: (value: unknown) => void;
    vi.mocked(api).mockImplementation(
      () =>
        new Promise(done => {
          resolve = done;
        })
    );
    const view = renderHook(() => useRetainedMetrics("actor:epoch", true));
    const load = view.result.current!;
    const pending = load(window);
    advanceAdminSessionEpoch();
    resolve({ fixture: true });
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    await expect(load(window)).rejects.toMatchObject({ name: "AbortError" });
  });
});
