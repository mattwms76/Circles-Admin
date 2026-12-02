import { describe, expect, it, vi } from "vitest";
import {
  BULK_REPORT_LIMIT,
  bulkResolveReports,
  parseBulkRequest,
} from "./bulk";
import { AdminServiceError } from "./service";
import type { AdminIdentity, AdminTransactionalPool } from "./types";

const actor: AdminIdentity = {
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

const pool = {
  connect: vi.fn(),
  query: vi.fn(),
} as unknown as AdminTransactionalPool;
const batchId = "batch-abcdefgh";

describe("bulk report requests", () => {
  it("refuses an empty or oversized selection", () => {
    expect(() =>
      parseBulkRequest({ ids: [], value: "dismissed", batchId })
    ).toThrow(/at least one/i);
    expect(() =>
      parseBulkRequest({
        ids: Array.from({ length: BULK_REPORT_LIMIT + 1 }, (_, i) =>
          String(i + 1)
        ),
        value: "dismissed",
        batchId,
      })
    ).toThrow(/at most/i);
  });

  it("refuses a destructive target value", () => {
    // Content removal is a native action and is never available in bulk.
    expect(() =>
      parseBulkRequest({ ids: ["1"], value: "removed", batchId })
    ).toThrow(AdminServiceError);
  });

  it("de-duplicates ids so one row cannot be applied twice", () => {
    const parsed = parseBulkRequest({
      ids: ["4", "4", "5"],
      value: "dismissed",
      batchId,
    });
    expect(parsed.ids).toEqual(["4", "5"]);
  });

  it("requires a batch id so replays stay idempotent per row", () => {
    expect(() => parseBulkRequest({ ids: ["1"], value: "dismissed" })).toThrow(
      /batch identifier/i
    );
  });
});

describe("bulk report application", () => {
  it("reports skipped rows separately from failed ones", async () => {
    const seen: string[] = [];
    const execute = (async (
      _pool: unknown,
      _actor: unknown,
      action: { id: string },
      requestId: string
    ) => {
      seen.push(action.id);
      if (action.id === "2")
        throw Object.assign(new Error("nope"), { status: 403 });
      if (action.id === "3") throw new Error("database went away");
      void requestId;
      return { action: "report.resolve" };
    }) as never;

    const result = await bulkResolveReports(
      pool,
      actor,
      { ids: ["1", "2", "3"], value: "dismissed", note: "", batchId },
      true,
      execute
    );
    expect(result.applied).toBe(1);
    expect(result.skipped).toBe(1);
    expect(result.failed).toBe(1);
    expect(result.results).toEqual([
      { id: "1", status: "applied" },
      { id: "2", status: "skipped", reason: "nope" },
      { id: "3", status: "failed", reason: "The item could not be updated." },
    ]);
    expect(seen).toEqual(["1", "2", "3"]);
  });

  it("derives a distinct, spec-valid uuid request id per row", async () => {
    const seen: string[] = [];
    const execute = (async (
      _p: unknown,
      _a: unknown,
      _action: unknown,
      requestId: string
    ) => {
      seen.push(requestId);
      return { action: "report.resolve" };
    }) as never;
    await bulkResolveReports(
      pool,
      actor,
      { ids: ["7", "8"], value: "reviewing", batchId },
      true,
      execute
    );
    expect(new Set(seen).size).toBe(2);
    for (const id of seen)
      expect(id).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
      );
  });
});

describe("bulk report values", () => {
  it("never allows a bulk resolve, which must stay single-item", async () => {
    const { parseBulkRequest } = await import("./bulk");
    expect(() =>
      parseBulkRequest({
        ids: ["1"],
        value: "resolved",
        batchId: "batch-abcdefgh",
      })
    ).toThrow(/returned to review or dismissed/);
    expect(
      parseBulkRequest({
        ids: ["1"],
        value: "dismissed",
        batchId: "batch-abcdefgh",
      }).value
    ).toBe("dismissed");
  });
});
