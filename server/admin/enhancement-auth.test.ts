// Author: Grok
import { describe, expect, it, vi } from "vitest";
import {
  enhancementTransaction,
  requireEnhancementActor,
} from "./enhancement-auth";
import type {
  AdminIdentity,
  AdminQueryClient,
  AdminTransactionalPool,
} from "./types";

const actor: AdminIdentity = {
  id: "1",
  operatorId: "10000000-0000-4000-8000-000000000001",
  name: "Synthetic operator",
  email: "operator@example.invalid",
  openId: "synthetic-operator",
  role: "owner",
  isPlatformAdmin: false,
  sessionFingerprint: "a".repeat(64),
  expiresAt: new Date("2099-01-01"),
};

describe("fresh enhancement authority", () => {
  it("uses current database role instead of a stale elevated actor role", async () => {
    const query = vi.fn().mockResolvedValue({
      rows: [
        {
          operator_id: actor.operatorId,
          name: actor.name,
          open_id: actor.openId,
          role: "analyst",
        },
      ],
    });
    const result = await requireEnhancementActor(
      { query } as AdminQueryClient,
      actor,
      true
    );
    expect(result.role).toBe("analyst");
    expect(query.mock.calls[0][0]).toContain("FOR UPDATE OF o, s");
    expect(query.mock.calls[0][1]).toEqual([
      actor.operatorId,
      actor.openId,
      actor.sessionFingerprint,
    ]);
    expect(query.mock.calls[0][0]).toContain("s.expires_at > now()");
    expect(query.mock.calls[0][0]).toContain("o.status = 'active'");
  });
  it("denies deleted, revoked, expired or provider-revoked sessions", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    await expect(
      requireEnhancementActor({ query } as AdminQueryClient, actor)
    ).rejects.toMatchObject({ status: 403 });
  });
  it("rejects unknown database roles", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ role: "superadmin" }] });
    await expect(
      requireEnhancementActor({ query } as AdminQueryClient, actor)
    ).rejects.toMatchObject({ status: 403 });
  });
  it("rolls back before releasing after a failed audited mutation", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    const release = vi.fn();
    const pool = {
      query,
      connect: vi.fn().mockResolvedValue({ query, release }),
    } as AdminTransactionalPool;
    await expect(
      enhancementTransaction(pool, async () => {
        throw new Error("Synthetic failure");
      })
    ).rejects.toThrow("Synthetic failure");
    expect(query.mock.calls.map(call => call[0])).toEqual([
      "BEGIN ISOLATION LEVEL SERIALIZABLE",
      "SET LOCAL statement_timeout = '8s'",
      "ROLLBACK",
    ]);
    expect(release).toHaveBeenCalledOnce();
  });
  it("commits before releasing a successful bounded transaction", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    const release = vi.fn();
    const pool = {
      query,
      connect: vi.fn().mockResolvedValue({ query, release }),
    } as AdminTransactionalPool;
    await expect(
      enhancementTransaction(pool, async () => "verified")
    ).resolves.toBe("verified");
    expect(query.mock.calls.at(-1)?.[0]).toBe("COMMIT");
    expect(release).toHaveBeenCalledOnce();
  });
});
