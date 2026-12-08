import { describe, expect, it, vi } from "vitest";

import { discoverExactScope } from "./scope-discovery";
import { AdminServiceError } from "./service";

describe("scope discovery input", () => {
  it("rejects unknown fields and non-positive ids", async () => {
    const pool = { connect: vi.fn() } as never;
    const actor = {
      operatorId: "00000000-0000-0000-0000-000000000001",
      openId: "op",
      sessionFingerprint: "fp",
      role: "admin",
      id: "op",
    } as never;

    await expect(
      discoverExactScope(pool, actor, "app", {
        kind: "circleId",
        id: 1,
        extra: true,
      })
    ).rejects.toBeInstanceOf(AdminServiceError);

    await expect(
      discoverExactScope(pool, actor, "app", { kind: "circleId", id: "abc" })
    ).rejects.toBeInstanceOf(AdminServiceError);

    await expect(
      discoverExactScope(pool, actor, "app", { kind: "userId", id: 1 })
    ).rejects.toBeInstanceOf(AdminServiceError);
  });
});
