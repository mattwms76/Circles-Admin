// Author: Grok
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  formatAuditExportCsv,
  formatAuditExportNdjson,
  loadAuditExport,
  parseAuditExportInput,
} from "./audit-export";

const CURSOR_TEST_SECRET = "cursor-test-secret-0123456789abcdef";

beforeEach(() => {
  // Cursor keys derive from the server-only signing secret.
  vi.stubEnv("CIRCLES_ADMIN_SESSION_SECRET", CURSOR_TEST_SECRET);
});
afterEach(() => {
  vi.unstubAllEnvs();
});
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
const DATABASE_AS_OF_QUERY = `SELECT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS as_of`;
const DEFAULT_AS_OF = "2026-10-06T12:00:00.000000Z";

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

function auditRows(
  count: number,
  createdAt = "2026-10-05T12:00:00.000000Z"
): Row[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
    actor_name: `Operator ${index + 1}`,
    actor_role: "admin",
    action: "report.resolve",
    target_kind: "report",
    target_id: String(index + 1),
    note: `Synthetic audit note ${index + 1}`,
    created_at_utc: createdAt,
    cursor_created_at: createdAt,
  }));
}

function standardResponder(rows: Row[], role = "owner") {
  return (sql: string): Row[] => {
    if (sql.includes("FROM circles_admin.operators o")) return current(role);
    if (sql === DATABASE_AS_OF_QUERY) return [{ as_of: DEFAULT_AS_OF }];
    if (sql.includes("FROM circles_admin.audit a")) return rows;
    return [];
  };
}

function cursorPayload(cursor: string): Record<string, unknown> {
  return JSON.parse(
    Buffer.from(cursor.split(".")[0]!, "base64url").toString("utf8")
  ) as Record<string, unknown>;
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
      DEFAULT_AS_OF,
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

  it("preserves the exact six-digit SQL as-of in the response, predicate, and signed continuation", async () => {
    const asOf = "2026-10-06T12:00:00.123789Z";
    const createdAt = "2026-10-06T12:00:00.123788Z";
    const firstChunk = auditRows(101, createdAt);
    const predicateCalls: Array<readonly unknown[] | undefined> = [];
    const { pool, client } = poolFor((sql, values) => {
      if (sql.includes("FROM circles_admin.operators o")) return current();
      if (sql === DATABASE_AS_OF_QUERY) return [{ as_of: asOf }];
      if (sql.includes("FROM circles_admin.audit a")) {
        predicateCalls.push(values);
        return predicateCalls.length === 1 ? firstChunk : [];
      }
      return [];
    });

    const first = await loadAuditExport(pool, actor, { ...input, cap: 200 });
    expect(first.asOf).toBe(asOf);
    expect(first.entries[0]?.createdAt).toBe(createdAt);
    expect(first.nextCursor).toEqual(expect.any(String));
    expect(cursorPayload(first.nextCursor!)).toMatchObject({
      asOf,
      createdAt,
    });
    expect(predicateCalls[0]).toEqual([
      input.start,
      input.end,
      asOf,
      null,
      null,
      null,
      101,
    ]);

    const second = await loadAuditExport(pool, actor, {
      ...input,
      cap: 200,
      cursor: first.nextCursor!,
    });
    expect(second.asOf).toBe(asOf);
    expect(predicateCalls[1]).toEqual([
      input.start,
      input.end,
      asOf,
      null,
      createdAt,
      first.entries.at(-1)?.id,
      101,
    ]);
    expect(
      client.calls.filter(call => call.sql === DATABASE_AS_OF_QUERY)
    ).toHaveLength(1);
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
      if (sql === DATABASE_AS_OF_QUERY) return [{ as_of: DEFAULT_AS_OF }];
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

describe("streamed CSV and NDJSON audit export formatting", () => {
  const sampleEntry = {
    id: "11111111-1111-4111-8111-111111111111",
    createdAt: "2026-11-01T10:00:00.000000Z",
    actor: "Owner",
    actorRole: "owner" as const,
    action: "user.suspend",
    target: "user",
    targetId: "42",
    note: "=cmd|'/C calc'!A0, reason",
  };

  it("neutralizes spreadsheet formulas and quotes commas in CSV output", () => {
    const csv = formatAuditExportCsv([sampleEntry]);
    expect(
      csv.startsWith(
        "id,createdAt,actor,actorRole,action,target,targetId,note\r\n"
      )
    ).toBe(true);
    expect(csv).toContain(`"'=cmd|'/C calc'!A0, reason"`);
  });

  it("formats entries and trailing metadata as newline-delimited JSON", () => {
    const ndjson = formatAuditExportNdjson({
      entries: [sampleEntry],
      nextCursor: null,
      cap: 100,
      truncated: false,
      asOf: "2026-11-01T12:00:00.000000Z",
    });
    const lines = ndjson
      .trim()
      .split("\n")
      .map(line => JSON.parse(line));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({
      id: sampleEntry.id,
      action: "user.suspend",
    });
    expect(lines[1]).toEqual({
      type: "meta",
      asOf: "2026-11-01T12:00:00.000000Z",
      cap: 100,
      truncated: false,
      nextCursor: null,
    });
  });
});
