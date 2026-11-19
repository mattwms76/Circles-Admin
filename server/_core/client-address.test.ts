import { describe, expect, it } from "vitest";
import {
  assertTrustedProxyConfiguration,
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
