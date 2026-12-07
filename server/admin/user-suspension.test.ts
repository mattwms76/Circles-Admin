// Author: Grok
import { describe, expect, it, vi } from "vitest";
import { executeNativeAction } from "./parity-service";
import { AdminServiceError } from "./service";
import type { AdminIdentity, AdminTransactionalPool } from "./types";

const owner: AdminIdentity = {
  id: "1",
  operatorId: "11111111-1111-4111-8111-111111111111",
  name: "Owner",
  email: "owner@example.test",
  role: "owner",
  openId: "owner-open",
  isPlatformAdmin: true,
  sessionFingerprint: "a".repeat(64),
  expiresAt: new Date(Date.now() + 60_000),
};
const REQUEST_ID = "22222222-2222-4222-8222-222222222222";

/** Fails the test if the operation reaches the database before validation. */
function untouchablePool() {
  const connect = vi.fn(async () => {
    throw new Error("database must not be reached");
  });
  return { pool: { connect } as unknown as AdminTransactionalPool, connect };
}

describe("platform suspension request shape", () => {
  it("refuses an extra field before any database work", async () => {
    const { pool, connect } = untouchablePool();
    await expect(
      executeNativeAction(
        pool,
        owner,
        {
          type: "user.suspend",
          userId: "42",
          note: "spam ring",
          role: "admin",
        },
        REQUEST_ID
      )
    ).rejects.toBeInstanceOf(AdminServiceError);
    expect(connect).not.toHaveBeenCalled();
  });

  it("refuses a circle scope on a platform action", async () => {
    const { pool, connect } = untouchablePool();
    await expect(
      executeNativeAction(
        pool,
        owner,
        {
          type: "user.suspend",
          userId: "42",
          circleId: "7",
          note: "spam ring",
        },
        REQUEST_ID
      )
    ).rejects.toBeInstanceOf(AdminServiceError);
    expect(connect).not.toHaveBeenCalled();
  });

  it("refuses a non-numeric account id", async () => {
    const { pool, connect } = untouchablePool();
    await expect(
      executeNativeAction(
        pool,
        owner,
        { type: "user.unsuspend", userId: "abc", note: "reviewed and cleared" },
        REQUEST_ID
      )
    ).rejects.toBeInstanceOf(AdminServiceError);
    expect(connect).not.toHaveBeenCalled();
  });

  it("validates post.takedown and post.restore request shapes before touching the database", async () => {
    const { pool, connect } = untouchablePool();
    await expect(
      executeNativeAction(
        pool,
        owner,
        { type: "post.takedown", id: "abc", note: "harmful content" },
        REQUEST_ID
      )
    ).rejects.toBeInstanceOf(AdminServiceError);
    await expect(
      executeNativeAction(
        pool,
        owner,
        {
          type: "post.restore",
          id: "10",
          circleId: "2",
          note: "appeal upheld",
        },
        REQUEST_ID
      )
    ).rejects.toBeInstanceOf(AdminServiceError);
    expect(connect).not.toHaveBeenCalled();
  });
});
