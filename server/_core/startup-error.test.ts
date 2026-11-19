import { describe, expect, it } from "vitest";
import {
  StartupConfigurationError,
  startupFailureMessage,
} from "./startup-error";
import { assertTrustedProxyConfiguration } from "./client-address";

describe("startup failure message", () => {
  it("says which setting is wrong for a configuration error", () => {
    expect(() =>
      assertTrustedProxyConfiguration({ CIRCLES_ADMIN_TRUSTED_PROXY: "yes" })
    ).toThrow(StartupConfigurationError);
    try {
      assertTrustedProxyConfiguration({ CIRCLES_ADMIN_TRUSTED_PROXY: "yes" });
    } catch (error) {
      expect(startupFailureMessage(error)).toContain(
        "CIRCLES_ADMIN_TRUSTED_PROXY must be unset"
      );
    }
  });

  it("never prints the message of an unexpected error, which may hold secrets", () => {
    expect(
      startupFailureMessage(new Error("postgres://user:secret@host/db"))
    ).toBe("Circles admin startup failed");
    expect(startupFailureMessage("boom")).toBe("Circles admin startup failed");
  });
});
