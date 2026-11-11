// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AUTH_INTENTS_HEADER } from "../../shared/auth-intent";

const prefix = "circles-admin-auth-intents-v1:";
const epochKey = "circles-admin-auth-intents-v1-logout-epoch";
const fetchMock = vi.fn();

async function realm() {
  vi.resetModules();
  return import("../../client/src/admin/auth-intent");
}
function storedIds(): string[] {
  return Object.keys(localStorage)
    .filter(key => key.startsWith(prefix))
    .map(key => key.slice(prefix.length))
    .sort();
}
beforeEach(() => {
  localStorage.clear();
  fetchMock.mockReset().mockResolvedValue({ ok: true } as Response);
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("shared-tab authentication intention fences", () => {
  it("invalidates an earlier tab's continuation when another tab logs out", async () => {
    const firstTab = await realm();
    const intent = await firstTab.beginBrowserAuthIntent();
    const secondTab = await realm();
    const headers = secondTab.authLogoutHeaders();
    expect(headers[AUTH_INTENTS_HEADER].split(",")).toContain(intent.id);
    expect(firstTab.authIntentCurrent(intent)).toBe(false);
    expect(() => firstTab.authIntentHeaders(intent)).toThrow("canceled");
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("does not dispatch when another tab logs out between reading and registering an intent", async () => {
    const firstTab = await realm();
    const secondTab = await realm();
    const original = Storage.prototype.setItem;
    let interrupted = false;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      key,
      value
    ) {
      if (!interrupted && key.startsWith(prefix)) {
        interrupted = true;
        secondTab.authLogoutHeaders();
      }
      original.call(this, key, value);
    });
    await expect(firstTab.beginBrowserAuthIntent()).rejects.toThrow("canceled");
    expect(interrupted).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(storedIds()).toEqual([]);
  });

  it("removes only the undispatched new record after a concurrent capacity race", async () => {
    const firstTab = await realm();
    const existing = Array.from(
      { length: 63 },
      (_, index) =>
        `f0000000-0000-4000-8000-${index.toString(16).padStart(12, "0")}`
    );
    for (const id of existing) localStorage.setItem(prefix + id, "pending");
    const concurrentId = "f0000000-0000-4000-8000-000000000063";
    const original = Storage.prototype.setItem;
    let injected = false;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      key,
      value
    ) {
      original.call(this, key, value);
      if (!injected && key.startsWith(prefix)) {
        injected = true;
        original.call(this, prefix + concurrentId, "pending");
      }
    });
    await expect(firstTab.beginBrowserAuthIntent()).rejects.toThrow(
      "storage needs review"
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(storedIds()).toEqual([...existing, concurrentId].sort());
    expect(
      firstTab.authLogoutHeaders()[AUTH_INTENTS_HEADER].split(",").sort()
    ).toEqual([...existing, concurrentId].sort());
  });

  it("fails malformed shared logout epochs closed before dispatch", async () => {
    const firstTab = await realm();
    localStorage.setItem(epochKey, "invalid-epoch");
    await expect(firstTab.beginBrowserAuthIntent()).rejects.toThrow(
      "storage needs review"
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("allows an explicitly fresh sign-in from a tab after the shared logout epoch changed", async () => {
    const firstTab = await realm();
    const secondTab = await realm();
    secondTab.authLogoutHeaders();
    const fresh = await firstTab.beginBrowserAuthIntent();
    expect(firstTab.authIntentCurrent(fresh)).toBe(true);
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});
