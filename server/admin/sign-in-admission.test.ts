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
});
