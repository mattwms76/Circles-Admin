import { describe, expect, it } from "vitest";
import { loadAuditExport, parseAuditExportInput } from "./audit-export";
import type {
  AdminIdentity,
  AdminTransactionClient,
  AdminTransactionalPool,
  QueryResult,
} from "./types";

type Row = Record<string, unknown>;

const actor: AdminIdentity = {
  id: "17",
  operatorId: "52c7c3e4-1b50-4b15-9cc7-9d55b1db4b7b",
  name: "Export owner",
  email: "owner@example.invalid",
  role: "owner",
  openId: "owner-open-id",
  isPlatformAdmin: true,
  sessionFingerprint: "a".repeat(64),
  expiresAt: new Date("2099-01-01"),
};

const input = {
  start: "2026-10-01T00:00:00.000Z",
  end: "2026-10-10T00:00:00.000Z",
  cap: 1_000,
};

class MockClient implements AdminTransactionClient {
  readonly calls: Array<{
    sql: string;
    values: readonly unknown[] | undefined;
  }> = [];
  released = false;

  constructor(
    private readonly responder: (
      sql: string,
      values?: readonly unknown[]
    ) => Row[]
  ) {}

  async query<R extends Record<string, unknown> = Row>(
    sql: string,
    values?: readonly unknown[]
  ): Promise<QueryResult<R>> {
    this.calls.push({ sql, values });
    return { rows: this.responder(sql, values) as R[] };
  }

  release() {
    this.released = true;
  }
}

function poolFor(
  responder: (sql: string, values?: readonly unknown[]) => Row[]
): { pool: AdminTransactionalPool; client: MockClient } {
  const client = new MockClient(responder);
  return {
    pool: { query: client.query.bind(client), connect: async () => client },
    client,
  };
}

function current(role = "owner"): Row[] {
  return [
    {
      operator_id: actor.operatorId,
      name: "Fresh database operator",
      open_id: actor.openId,
      role,
    },
  ];
}

function auditRows(count: number): Row[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
    actor_name: `Operator ${index + 1}`,
    actor_role: "admin",
    action: "report.resolve",
    target_kind: "report",
    target_id: String(index + 1),
    note: `Synthetic audit note ${index + 1}`,
    created_at: "2026-10-05T12:00:00.000Z",
  }));
}

function standardResponder(rows: Row[], role = "owner") {
  return (sql: string): Row[] => {
    if (sql.includes("FROM circles_admin.operators o")) return current(role);
    if (sql === "SELECT now() AS as_of")
      return [{ as_of: "2026-10-06T12:00:00.000Z" }];
    if (sql.includes("FROM circles_admin.audit a")) return rows;
    return [];
  };
}

describe("bounded audit exports", () => {
  it("requires a canonical UTC interval, exact bounded action, explicit cap, and no caller-supplied identity fields", () => {
    expect(() => parseAuditExportInput({ ...input, cap: undefined })).toThrow(
      "cap must be an integer"
    );
    expect(() =>
      parseAuditExportInput({
        ...input,
        start: "2026-10-01T00:00:00+00:00",
      })
    ).toThrow("UTC ISO");
    expect(() =>
      parseAuditExportInput({
        ...input,
        end: "2027-10-03T00:00:00.000Z",
      })
    ).toThrow("may not exceed 366 days");
    expect(() =>
      parseAuditExportInput({ ...input, action: "x".repeat(65) })
    ).toThrow("at most 64 characters");
    expect(() =>
      parseAuditExportInput({ ...input, operatorId: actor.operatorId })
    ).toThrow("unsupported field");
  });

  it("denies a moderator returned by the current durable role recheck before any audit projection", async () => {
    const { pool, client } = poolFor(standardResponder([], "moderator"));
    await expect(loadAuditExport(pool, actor, input)).rejects.toMatchObject({
      status: 403,
    });
    expect(
      client.calls.some(call => call.sql.includes("FROM circles_admin.audit a"))
    ).toBe(false);
    expect(client.calls.map(call => call.sql)).toContain("ROLLBACK");
    expect(client.released).toBe(true);
  });

  it("uses a signed cursor bound to identical filters and stable created_at/id ordering", async () => {
    const { pool, client } = poolFor(standardResponder(auditRows(101)));
    const first = await loadAuditExport(pool, actor, { ...input, cap: 200 });
    expect(first.entries).toHaveLength(100);
    expect(first.nextCursor).toEqual(expect.any(String));
    expect(first.truncated).toBe(false);
    const auditQuery = client.calls.find(call =>
      call.sql.includes("FROM circles_admin.audit a")
    );
    expect(auditQuery?.sql).toContain("ORDER BY a.created_at DESC, a.id DESC");
    expect(auditQuery?.sql).toContain("a.id < $6::uuid");
    expect(auditQuery?.values).toEqual([
      input.start,
      input.end,
      "2026-10-06T12:00:00.000Z",
      null,
      null,
      null,
      101,
    ]);

    const second = poolFor(standardResponder([]));
    await expect(
      loadAuditExport(second.pool, actor, {
        ...input,
        cap: 200,
        action: "different.action",
        cursor: first.nextCursor!,
      })
    ).rejects.toMatchObject({ status: 400 });
    expect(
      second.client.calls.some(call =>
        call.sql.includes("FROM circles_admin.audit a")
      )
    ).toBe(false);
    expect(second.client.calls.map(call => call.sql)).toContain("ROLLBACK");
  });

  it("queries at most the fixed 100-record chunk plus one while preserving the 1000-row signed cap", async () => {
    const { pool, client } = poolFor(standardResponder(auditRows(101)));
    const result = await loadAuditExport(pool, actor, input);
    expect(result.entries).toHaveLength(100);
    expect(result.cap).toBe(1_000);
    expect(result.nextCursor).toEqual(expect.any(String));
    expect(result.truncated).toBe(false);
    const dataQuery = client.calls.find(call =>
      call.sql.includes("FROM circles_admin.audit a")
    );
    expect(dataQuery?.sql).toContain("LIMIT $7");
    expect(dataQuery?.values?.at(-1)).toBe(101);
    expect(dataQuery?.values?.at(-1)).not.toBe(1001);
  });

  it("rolls back the export when its immutable outcome audit insert fails", async () => {
    const { pool, client } = poolFor(sql => {
      if (sql.includes("FROM circles_admin.operators o")) return current();
      if (sql === "SELECT now() AS as_of")
        return [{ as_of: "2026-10-06T12:00:00.000Z" }];
      if (sql.includes("FROM circles_admin.audit a")) return auditRows(1);
      if (sql.includes("INSERT INTO circles_admin.audit"))
        throw new Error("immutable audit write rejected");
      return [];
    });
    await expect(loadAuditExport(pool, actor, input)).rejects.toThrow(
      "immutable audit write rejected"
    );
    expect(
      client.calls.some(call =>
        call.sql.includes("INSERT INTO circles_admin.audit")
      )
    ).toBe(true);
    expect(client.calls.map(call => call.sql)).toContain("ROLLBACK");
    expect(client.calls.map(call => call.sql)).not.toContain("COMMIT");
  });
});
