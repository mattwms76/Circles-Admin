import { afterEach, describe, expect, it, vi } from "vitest";
import { appRouter } from "./routers";
import { sdk } from "./_core/sdk";
import type { TrpcContext } from "./_core/context";

type CookieCall = {
  name: string;
  options: Record<string, unknown>;
};

type AuthenticatedUser = NonNullable<TrpcContext["user"]>;

function createAuthContext(): {
  ctx: TrpcContext;
  clearedCookies: CookieCall[];
} {
  const clearedCookies: CookieCall[] = [];

  const user: AuthenticatedUser = {
    id: 1,
    openId: "sample-user",
    email: "sample@example.com",
    name: "Sample User",
    loginMethod: "manus",
    role: "user",
    createdAt: new Date(),
    updatedAt: new Date(),
    lastSignedIn: new Date(),
  };

  const ctx: TrpcContext = {
    user,
    req: {
      protocol: "https",
      headers: { origin: "https://admin.example.com", "x-circles-admin": "1" },
    } as unknown as TrpcContext["req"],
    res: {
      clearCookie: (name: string, options: Record<string, unknown>) => {
        clearedCookies.push({ name, options });
      },
    } as TrpcContext["res"],
  };

  return { ctx, clearedCookies };
}

describe("auth.logout", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });
  it("rejects cross-origin logout without clearing a session", async () => {
    vi.stubEnv("CIRCLES_ADMIN_FRONTEND_ORIGIN", "https://admin.example.com");
    const { ctx, clearedCookies } = createAuthContext();
    ctx.req.headers.origin = "https://attacker.example.com";
    await expect(appRouter.createCaller(ctx).auth.logout()).rejects.toThrow(
      "Logout request was not accepted"
    );
    expect(clearedCookies).toHaveLength(0);
  });
  it("revokes the request session without deleting a newer same-name cookie", async () => {
    vi.stubEnv("CIRCLES_ADMIN_FRONTEND_ORIGIN", "https://admin.example.com");
    const { ctx, clearedCookies } = createAuthContext();
    const revoke = vi
      .spyOn(sdk, "revokeRequestSessions")
      .mockResolvedValue(undefined);
    const caller = appRouter.createCaller(ctx);

    const result = await caller.auth.logout();

    expect(result).toEqual({ success: true });
    expect(revoke).toHaveBeenCalledWith(ctx.req);
    expect(clearedCookies).toHaveLength(0);
  });
  it("reports a revocation failure without deleting a newer cookie", async () => {
    vi.stubEnv("CIRCLES_ADMIN_FRONTEND_ORIGIN", "https://admin.example.com");
    const { ctx, clearedCookies } = createAuthContext();
    vi.spyOn(sdk, "revokeRequestSessions").mockRejectedValue(
      new Error("synthetic failure")
    );
    await expect(appRouter.createCaller(ctx).auth.logout()).rejects.toThrow(
      "Logout is temporarily unavailable"
    );
    expect(clearedCookies).toHaveLength(0);
  });
});
