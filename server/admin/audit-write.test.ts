import { describe, expect, it } from "vitest";
import { appendAudit } from "./audit-write";
import type { AdminQueryClient } from "./types";

function recorder() {
  const calls: Array<{ sql: string; values: readonly unknown[] }> = [];
  const client: AdminQueryClient = {
    async query(sql, values = []) {
      calls.push({ sql, values });
      return { rows: [] };
    },
  };
  return { client, calls };
}

const entry = {
  operatorId: "52c7c3e4-1b50-4b15-9cc7-9d55b1db4b7b",
  actorName: "Admin",
  actorRole: "admin",
  action: "audit.export",
  targetKind: "audit",
  targetId: "review-period",
  note: "note",
};

describe("appendAudit", () => {
  it("writes one append-only row and reuses the id as request id for one-off events", async () => {
    const { client, calls } = recorder();
    await appendAudit(client, entry);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.sql).toContain("INSERT INTO circles_admin.audit");
    expect(calls[0]!.sql).not.toContain("request_digest");
    const values = calls[0]!.values;
    expect(values).toHaveLength(9);
    expect(values[0]).toBe(values[4]);
    expect(values.slice(1, 4)).toEqual([entry.operatorId, "Admin", "admin"]);
    expect(values.slice(5)).toEqual([
      "audit.export",
      "audit",
      "review-period",
      "note",
    ]);
  });

  it("keeps the caller's request id and records the payload digest when given", async () => {
    const { client, calls } = recorder();
    const requestId = "0b2f1c9e-6a1e-4a3b-8c0d-111111111111";
    await appendAudit(client, { ...entry, requestId, requestDigest: "abc" });
    expect(calls[0]!.sql).toContain("request_digest");
    expect(calls[0]!.values[4]).toBe(requestId);
    expect(calls[0]!.values[0]).not.toBe(requestId);
    expect(calls[0]!.values[9]).toBe("abc");
  });
});
