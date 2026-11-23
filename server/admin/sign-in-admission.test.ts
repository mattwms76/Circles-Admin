import { describe, expect, it } from "vitest";
import type { Request } from "express";
import { clientAddress, createSignInAdmission } from "./sign-in-admission";

function request(
  forwarded: string | undefined,
  remote = "203.0.113.8"
): Request {
  return {
    socket: { remoteAddress: remote },
    get(name: string) {
      return name.toLowerCase() === "x-forwarded-for" ? forwarded : undefined;
    },
  } as Request;
}

describe("sign-in admission", () => {
  it("ignores a spoofed forwarding header unless the proxy is trusted", () => {
    expect(clientAddress(request("198.51.100.4"), {})).toBe("203.0.113.8");
    expect(
      clientAddress(request("198.51.100.4"), {
        CIRCLES_ADMIN_TRUSTED_PROXY: "true",
      })
    ).toBe("198.51.100.4");
  });

  it("trusts only the rightmost forwarding entry under a trusted appending proxy", () => {
    const trusted = { CIRCLES_ADMIN_TRUSTED_PROXY: "true" };
    // An appending proxy (X-Forwarded-For $proxy_add_x_forwarded_for) leaves
    // client-supplied entries on the left; the rightmost entry is the one the
    // trusted proxy itself recorded for the immediate peer.
    expect(
      clientAddress(request("198.51.100.4, 203.0.113.50"), trusted)
    ).toBe("203.0.113.50");
    // A single entry (overwriting proxy) keeps working.
    expect(clientAddress(request("198.51.100.4"), trusted)).toBe(
      "198.51.100.4"
    );
    // A malformed rightmost entry falls back to the socket address.
    expect(clientAddress(request("203.0.113.50, not-an-ip"), trusted)).toBe(
      "203.0.113.8"
    );
  });

  it("returns 429 capacity before a provider call and releases it afterwards", () => {
    let clock = 1_000;
    const admit = createSignInAdmission({
      windowMs: 60_000,
      maxPerWindow: 2,
      maxInFlight: 1,
      now: () => clock,
    });
    const first = admit("203.0.113.8");
    expect(first.ok).toBe(true);
    expect(admit("203.0.113.8").ok).toBe(false);
    if (first.ok) first.release();
    const second = admit("203.0.113.8");
    expect(second.ok).toBe(true);
    if (second.ok) second.release();
    clock += 1_000;
    const third = admit("203.0.113.8");
    expect(third.ok).toBe(false);
    if (!third.ok) expect(third.retryAfterSeconds).toBeGreaterThan(0);
  });

  it("bounds all client keys and reclaims expired windows without resetting active budgets", () => {
    let clock = 1_000;
    const admit = createSignInAdmission({
      windowMs: 100,
      maxPerWindow: 1,
      maxTrackedClients: 2,
      now: () => clock,
    });
    for (const key of ["203.0.113.1", "203.0.113.2"]) {
      const lease = admit(key);
      expect(lease.ok).toBe(true);
      if (lease.ok) lease.release();
    }
    for (let i = 0; i < 100; i++)
      expect(admit(`198.51.100.${i}`).ok).toBe(false);
    expect(admit("203.0.113.1").ok).toBe(false);
    clock += 100;
    const reclaimed = admit("198.51.100.1");
    expect(reclaimed.ok).toBe(true);
    if (reclaimed.ok) reclaimed.release();
  });

  it("does not retain keys rejected by concurrency and releases a lease only once", () => {
    const admit = createSignInAdmission({
      maxInFlight: 1,
      maxTrackedClients: 2,
    });
    const first = admit("203.0.113.1");
    expect(first.ok).toBe(true);
    expect(admit("203.0.113.2").ok).toBe(false);
    if (first.ok) {
      first.release();
      first.release();
    }
    const next = admit("203.0.113.3");
    expect(next.ok).toBe(true);
    expect(admit("203.0.113.4").ok).toBe(false);
    if (next.ok) next.release();
  });

  it("rejects invalid budget configurations instead of disabling a limit", () => {
    for (const value of [0, -1, NaN, Infinity, 1.5])
      expect(() =>
        createSignInAdmission({ maxTrackedClients: value })
      ).toThrow();
  });
});
