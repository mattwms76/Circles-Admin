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

  it("uses the rightmost trusted hop so a client cannot forge the keyed address", () => {
    // The client sent "1.1.1.1"; our single trusted proxy appended the address it saw.
    const spoofed = request("1.1.1.1, 198.51.100.4");
    expect(
      clientAddress(spoofed, { CIRCLES_ADMIN_TRUSTED_PROXY: "true" })
    ).toBe("198.51.100.4");
    // Two trusted hops (CDN + load balancer): the second entry from the right.
    expect(
      clientAddress(request("1.1.1.1, 198.51.100.4, 10.0.0.9"), {
        CIRCLES_ADMIN_TRUSTED_PROXY: "2",
      })
    ).toBe("198.51.100.4");
    // Fewer entries than trusted hops, junk, or a missing header fall back to the socket.
    expect(
      clientAddress(request("198.51.100.4"), {
        CIRCLES_ADMIN_TRUSTED_PROXY: "2",
      })
    ).toBe("203.0.113.8");
    expect(
      clientAddress(request("not-an-ip"), {
        CIRCLES_ADMIN_TRUSTED_PROXY: "true",
      })
    ).toBe("203.0.113.8");
    expect(
      clientAddress(request(undefined), { CIRCLES_ADMIN_TRUSTED_PROXY: "true" })
    ).toBe("203.0.113.8");
    // Unsupported values trust nothing.
    for (const value of ["false", "0", "yes", "6", "-1"]) {
      expect(
        clientAddress(request("198.51.100.4"), {
          CIRCLES_ADMIN_TRUSTED_PROXY: value,
        })
      ).toBe("203.0.113.8");
    }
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
