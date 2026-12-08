import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";
import { installAccessibleNameStyles } from "./accessible-name-styles";

installAccessibleNameStyles();

/**
 * jsdom omits a handful of layout and pointer APIs that Radix primitives and
 * the responsive navigation hook call unconditionally. Stub the minimum so a
 * component under test exercises its own logic rather than crashing on the
 * environment.
 */
if (!window.matchMedia) {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

if (!window.ResizeObserver) {
  window.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof window.ResizeObserver;
}

if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = vi.fn();
}

if (!Element.prototype.hasPointerCapture) {
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
