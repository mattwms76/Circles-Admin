// Author: Grok
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { verifySupabaseBearerOnly } from "./supabase-auth";

beforeEach(() => {
  // A deployment that advertises Supabase auth is required before any bearer is
  // considered at all.
  vi.stubEnv(
    "CIRCLES_ADMIN_SUPABASE_URL",
    "https://vvclcsqletcxzoaayqzq.supabase.co"
  );
  vi.stubEnv("CIRCLES_ADMIN_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  vi.stubEnv("CIRCLES_ADMIN_FRONTEND_ORIGIN", "https://admin.example.test");
  // The admin pool only accepts the dedicated least-privilege runtime role.
  vi.stubEnv(
    "CIRCLES_ADMIN_DATABASE_URL",
    "postgres://circles_admin_runtime:pw@db.example.test/app"
  );
});

afterEach(() => vi.unstubAllEnvs());

describe("step-up bearer verification without exchange", () => {
  it("verifies the provider identity and returns no session token", async () => {
    const verify = vi.fn(async () => ({
      authUserId: "11111111-1111-4111-8111-111111111111",
      providerSessionId: "22222222-2222-4222-8222-222222222222",
      tokenExpiresAt: new Date(Date.now() + 60_000),
      issuedAt: new Date(),
    }));

    const result = await verifySupabaseBearerOnly("bearer", verify);

    expect(verify).toHaveBeenCalledWith("bearer");
    // Critically: nothing that could become a durable session.
    expect(result).not.toHaveProperty("token");
    expect(Object.keys(result).sort()).toEqual([
      "authUserId",
      "issuedAt",
      "providerSessionId",
      "tokenExpiresAt",
    ]);
  });

  it("rejects when the provider refuses the bearer", async () => {
    const verify = vi.fn(async () => {
      throw new Error("rejected");
    });

    await expect(verifySupabaseBearerOnly("stale", verify)).rejects.toThrow();
  });

  it("refuses before verification when Supabase auth is not configured", async () => {
    vi.stubEnv("CIRCLES_ADMIN_SUPABASE_URL", "");
    const verify = vi.fn();

    await expect(verifySupabaseBearerOnly("bearer", verify)).rejects.toThrow();
    expect(verify).not.toHaveBeenCalled();
  });
});
