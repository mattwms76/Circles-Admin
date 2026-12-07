// @vitest-environment jsdom
// Author: Grok
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { useIdleSignOut } from "./useIdleSignOut";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function setup(enabled = true) {
  const onWarn = vi.fn();
  const onIdle = vi.fn();
  const view = renderHook(
    (props: { enabled: boolean }) =>
      useIdleSignOut({
        enabled: props.enabled,
        onWarn,
        onIdle,
        idleMs: 10_000,
        warnLeadMs: 2_000,
      }),
    { initialProps: { enabled } }
  );
  return { onWarn, onIdle, view };
}

describe("idle sign-out", () => {
  it("warns one lead interval early, then signs out", () => {
    const { onWarn, onIdle } = setup();
    vi.advanceTimersByTime(7_999);
    expect(onWarn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onWarn).toHaveBeenCalledExactlyOnceWith(2);
    expect(onIdle).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2_000);
    expect(onIdle).toHaveBeenCalledTimes(1);
  });

  it("re-arms on input, including after the warning", () => {
    const { onWarn, onIdle } = setup();
    vi.advanceTimersByTime(9_000);
    expect(onWarn).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event("keydown"));
    vi.advanceTimersByTime(9_999);
    expect(onIdle).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onIdle).toHaveBeenCalledTimes(1);
    expect(onWarn).toHaveBeenCalledTimes(2);
  });

  it("never arms for a disabled (demo) workspace", () => {
    const { onWarn, onIdle } = setup(false);
    vi.advanceTimersByTime(60_000);
    expect(onWarn).not.toHaveBeenCalled();
    expect(onIdle).not.toHaveBeenCalled();
  });

  it("stops timers when disabled or unmounted", () => {
    const { onIdle, view } = setup();
    vi.advanceTimersByTime(5_000);
    view.rerender({ enabled: false });
    vi.advanceTimersByTime(60_000);
    expect(onIdle).not.toHaveBeenCalled();
    view.rerender({ enabled: true });
    view.unmount();
    vi.advanceTimersByTime(60_000);
    expect(onIdle).not.toHaveBeenCalled();
  });
});
