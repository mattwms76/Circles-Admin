// Author: Grok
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
  it("ignores spoofed forwarding headers and the obsolete permissive trust boolean", () => {
    expect(clientAddress(request("198.51.100.4"), {})).toBe("203.0.113.8");
    expect(
      clientAddress(request("198.51.100.4"), {
        CIRCLES_ADMIN_TRUSTED_PROXY: "true",
      })
    ).toBe("203.0.113.8");
  });

  it("requires an explicitly trusted socket and an exact overwritten hop chain", () => {
    const trusted = {
      CIRCLES_ADMIN_TRUSTED_PROXY_IPS: "203.0.113.8,203.0.113.50",
      CIRCLES_ADMIN_TRUSTED_PROXY_HOPS: "1",
    };
    expect(clientAddress(request("198.51.100.4"), trusted)).toBe(
      "198.51.100.4"
    );
    // Extra appended/spoofed entries do not fit the one-hop contract.
    expect(clientAddress(request("198.51.100.4, 203.0.113.50"), trusted)).toBe(
      "203.0.113.8"
    );
    expect(clientAddress(request("203.0.113.50, not-an-ip"), trusted)).toBe(
      "203.0.113.8"
    );
    expect(clientAddress(request("198.51.100.4", "192.0.2.8"), trusted)).toBe(
      "192.0.2.8"
    );
    const twoHops = { ...trusted, CIRCLES_ADMIN_TRUSTED_PROXY_HOPS: "2" };
    expect(clientAddress(request("198.51.100.4, 203.0.113.50"), twoHops)).toBe(
      "198.51.100.4"
    );
    expect(clientAddress(request("198.51.100.4, 192.0.2.99"), twoHops)).toBe(
      "203.0.113.8"
    );
  });

  it("canonicalizes mapped IPv4 and equivalent IPv6 without admitting malformed addresses", () => {
    const trusted = {
      CIRCLES_ADMIN_TRUSTED_PROXY_IPS: "203.0.113.8",
      CIRCLES_ADMIN_TRUSTED_PROXY_HOPS: "1",
    };
    expect(
      clientAddress(
        request("::ffff:198.51.100.4", "::ffff:203.0.113.8"),
        trusted
      )
    ).toBe("198.51.100.4");
    expect(
      clientAddress(request("2001:0DB8:0000:0000:0000:0000:0000:0004"), trusted)
    ).toBe("2001:db8::4");
    for (const invalid of [
      "999.1.1.1",
      "1.2.3",
      "198.051.100.4",
      "1:2:3",
      "....",
      "::1%eth0",
      "198.51.100.4:443",
      "[::1]",
    ])
      expect(clientAddress(request(invalid), trusted)).toBe("203.0.113.8");
  });

  it("rejects partial, wildcard, CIDR, hostname and unrestricted hop configuration", () => {
    for (const env of [
      { CIRCLES_ADMIN_TRUSTED_PROXY_IPS: "203.0.113.8" },
      { CIRCLES_ADMIN_TRUSTED_PROXY_HOPS: "1" },
      {
        CIRCLES_ADMIN_TRUSTED_PROXY_IPS: "*",
        CIRCLES_ADMIN_TRUSTED_PROXY_HOPS: "1",
      },
      {
        CIRCLES_ADMIN_TRUSTED_PROXY_IPS: "203.0.113.0/24",
        CIRCLES_ADMIN_TRUSTED_PROXY_HOPS: "1",
      },
      {
        CIRCLES_ADMIN_TRUSTED_PROXY_IPS: "proxy.example.test",
        CIRCLES_ADMIN_TRUSTED_PROXY_HOPS: "1",
      },
      {
        CIRCLES_ADMIN_TRUSTED_PROXY_IPS: "203.0.113.8",
        CIRCLES_ADMIN_TRUSTED_PROXY_HOPS: "true",
      },
    ])
      expect(() => clientAddress(request("198.51.100.4"), env)).toThrow();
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
