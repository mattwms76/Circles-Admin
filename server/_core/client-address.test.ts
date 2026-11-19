import type { Request } from "express";
import { describe, expect, it } from "vitest";
import {
  assertTrustedProxyConfiguration,
  clientAddress,
  parseTrustedProxyHops,
  trustedProxyHops,
} from "./client-address";

const env = (value?: string) =>
  ({ CIRCLES_ADMIN_TRUSTED_PROXY: value }) as NodeJS.ProcessEnv;

describe("CIRCLES_ADMIN_TRUSTED_PROXY validation", () => {
  it.each([
    [undefined, 0],
    ["", 0],
    ["false", 0],
    ["0", 0],
    ["true", 1],
    [" TRUE ", 1],
    ["1", 1],
    ["5", 5],
  ])("accepts %j as %i hop(s)", (value, hops) => {
    expect(parseTrustedProxyHops(env(value))).toBe(hops);
    expect(() => assertTrustedProxyConfiguration(env(value))).not.toThrow();
  });

  it.each(["6", "9", "10", "yes", "2.5", "-1", "two", "1,2"])(
    "refuses %j at startup instead of silently trusting no proxy",
    value => {
      expect(() => assertTrustedProxyConfiguration(env(value))).toThrow(
        /CIRCLES_ADMIN_TRUSTED_PROXY/
      );
    }
  );

  it("never trusts forwarded headers if an invalid value reaches request time", () => {
    expect(trustedProxyHops(env("7"))).toBe(0);
  });
});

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

describe("clientAddress", () => {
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

});
