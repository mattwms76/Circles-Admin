import { describe, expect, it, vi } from "vitest";
import {
  isManusOAuthAllowed,
  isPreviewEmbedEnabled,
  isSessionSecretStrong,
  looksLikeProduction,
} from "./runtime-mode";
import { sdk } from "./sdk";

describe("looksLikeProduction", () => {
  it.each([
    undefined,
    "",
    " ",
    "production",
    "Production",
    "prod",
    "staging",
    "live",
  ])("treats NODE_ENV=%j as production-like", NODE_ENV =>
    expect(looksLikeProduction({ NODE_ENV })).toBe(true)
  );
  it.each(["development", "test", " Development "])(
    "relaxes only for explicit NODE_ENV=%j",
    NODE_ENV => expect(looksLikeProduction({ NODE_ENV })).toBe(false)
  );
});

describe("explicit opt-ins", () => {
  it("requires the exact string true for Preview embedding and Manus break-glass", () => {
    expect(isPreviewEmbedEnabled({})).toBe(false);
    expect(isPreviewEmbedEnabled({ CIRCLES_ADMIN_PREVIEW_EMBED: "1" })).toBe(
      false
    );
    expect(isPreviewEmbedEnabled({ CIRCLES_ADMIN_PREVIEW_EMBED: "true" })).toBe(
      true
    );
    expect(isManusOAuthAllowed({ NODE_ENV: "production" })).toBe(false);
    expect(
      isManusOAuthAllowed({
        NODE_ENV: "production",
        CIRCLES_ADMIN_ALLOW_MANUS_OAUTH: "yes",
      })
    ).toBe(false);
    expect(
      isManusOAuthAllowed({
        NODE_ENV: "production",
        CIRCLES_ADMIN_ALLOW_MANUS_OAUTH: "true",
      })
    ).toBe(true);
    expect(isManusOAuthAllowed({ NODE_ENV: "development" })).toBe(true);
  });
});

describe("session signing secret strength", () => {
  it("requires 32 UTF-8 bytes", () => {
    expect(isSessionSecretStrong(undefined)).toBe(false);
    expect(isSessionSecretStrong("x".repeat(31))).toBe(false);
    expect(isSessionSecretStrong("x".repeat(32))).toBe(true);
    // 16 two-byte characters are 32 bytes even though they are 16 code units.
    expect(isSessionSecretStrong("é".repeat(16))).toBe(true);
  });

  it("refuses to sign a session with a short secret", async () => {
    vi.stubEnv("MANUS_PROJECT_ID", "project-test");
    try {
      vi.stubEnv("MANUS_JWT_SECRET", "short-secret");
      await expect(
        sdk.signSession({
          openId: "user-test",
          appId: "project-test",
          name: "",
        })
      ).rejects.toThrow();
      vi.stubEnv("MANUS_JWT_SECRET", "s".repeat(32));
      await expect(
        sdk.signSession({
          openId: "user-test",
          appId: "project-test",
          name: "",
        })
      ).resolves.toEqual(expect.any(String));
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
