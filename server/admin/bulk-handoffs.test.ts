import { describe, expect, it } from "vitest";
import {
  BULK_REPORT_LIMIT,
  bulkClaimHandoffs,
  parseBulkHandoffRequest,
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

const pool = {} as AdminTransactionalPool;
const batchId = "batch-abcdefgh";

describe("bulk handoff claim requests", () => {
  it("requires a circle and at least one case", () => {
    expect(() => parseBulkHandoffRequest({ caseIds: ["1"], batchId })).toThrow(
      AdminServiceError
    );
    expect(() =>
      parseBulkHandoffRequest({ circleId: "10", caseIds: [], batchId })
    ).toThrow(/at least one/i);
  });

  it("caps the selection like every other bulk write", () => {
    expect(() =>
      parseBulkHandoffRequest({
        circleId: "10",
        caseIds: Array.from({ length: BULK_REPORT_LIMIT + 1 }, (_, i) =>
          String(i + 1)
        ),
        batchId,
      })
    ).toThrow(/at most/i);
  });

  it("refuses a client-chosen assignee", () => {
    expect(() =>
      parseBulkHandoffRequest({
        circleId: "10",
        caseIds: ["1"],
        batchId,
        assigneeOperatorId: "someone",
      })
    ).toThrow(AdminServiceError);
  });
});

describe("bulk handoff claiming", () => {
  it("claims each case through the single-item path and reports skips", async () => {
    const seen: string[] = [];
    const claim = (async (
      _pool: unknown,
      _actor: unknown,
      input: { caseId: string }
    ) => {
      seen.push(input.caseId);
      if (input.caseId === "2")
        throw Object.assign(new Error("already claimed"), { status: 409 });
      return { action: "claim" };
    }) as never;

    const result = await bulkClaimHandoffs(
      pool,
      actor,
      { circleId: "10", caseIds: ["1", "2", "3"], batchId },
      claim
    );

    expect(seen).toEqual(["1", "2", "3"]);
    expect(result.applied).toBe(2);
    expect(result.skipped).toBe(1);
    expect(result.results).toEqual([
      { id: "1", status: "applied" },
      { id: "2", status: "skipped", reason: "already claimed" },
      { id: "3", status: "applied" },
    ]);
  });
});
