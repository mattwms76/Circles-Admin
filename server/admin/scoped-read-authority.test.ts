// Author: Grok
import { describe, expect, it, vi } from "vitest";
import {
  scopedReadAuthorityIssues,
  withScopedReadAuthority,
} from "./scoped-read-authority";
import type {
  AdminIdentity,
  AdminTransactionalPool,
  QueryResult,
} from "./types";

type Row = Record<string, unknown>;

const actor: AdminIdentity = {
  id: "17",
  operatorId: "52c7c3e4-1b50-4b15-9cc7-9d55b1db4b7b",
  name: "Synthetic operator",
  email: "operator@example.test",
  role: "moderator",
  openId: "synthetic-operator",
  isPlatformAdmin: false,
  sessionFingerprint: "a".repeat(64),
  expiresAt: new Date("2099-01-01"),
};

class MockClient {
  readonly calls: Array<{ sql: string; values?: readonly unknown[] }> = [];
  released = false;

  constructor(private readonly responder: (sql: string) => Row[] = () => []) {}

  async query<R extends Record<string, unknown> = Row>(
    sql: string,
    values?: readonly unknown[]
  ): Promise<QueryResult<R>> {
    this.calls.push({ sql, values });
    return { rows: this.responder(sql) as R[] };
  }

  release(): void {
    this.released = true;
  }
}

function helperRow(overrides: Row = {}): Row {
  return {
    proname: "scoped_read_allowed",
    argtypes: "uuid, text, text, text, text, integer, text",
    prokind: "f",
    prosecdef: true,
    provolatile: "v",
    function_owner: "postgres",
    schema_owner: "postgres",
    function_config: ["search_path=pg_catalog, circles_admin, circles_app"],
    runtime_execute: true,
    public_execute: false,
    anon_execute: false,
    authenticated_execute: false,
    service_role_execute: false,
    named_execute_grantees: ["circles_admin_runtime"],
    ...overrides,
  };
}

function readinessQuery(rows: Row[]) {
  return async <R extends Record<string, unknown> = Row>(
    _sql: string,
    _values?: readonly unknown[]
  ): Promise<QueryResult<R>> => ({ rows: rows as R[] });
}

describe("transaction-bound scoped read authority", () => {
  it("uses one read-committed client for helper, fresh read, and final projection", async () => {
    const client = new MockClient(sql =>
      sql.includes("scoped_read_allowed") ? [{ allowed: true }] : []
    );
    const poolQuery = vi.fn(async () => ({ rows: [] }));
    const pool = {
      query: poolQuery,
      connect: vi.fn(async () => client),
    } as unknown as AdminTransactionalPool;
    const projection = vi.fn(async () => {
      await client.query("SELECT final scoped projection LIMIT 1");
      return "complete";
    });

    await expect(
      withScopedReadAuthority(
        pool,
        actor,
        "current-app",
        { resource: "post", resourceId: 44, requirement: "content" },
        projection
      )
    ).resolves.toBe("complete");

    expect(poolQuery).not.toHaveBeenCalled();
    expect(client.calls.map(call => call.sql)).toEqual([
      "BEGIN ISOLATION LEVEL READ COMMITTED",
      "SET LOCAL statement_timeout = '8s'",
      "SET LOCAL lock_timeout = '8s'",
      expect.stringContaining("scoped_read_allowed"),
      "SELECT final scoped projection LIMIT 1",
      "COMMIT",
    ]);
    expect(client.calls[3]?.values).toEqual([
      actor.operatorId,
      actor.openId,
      actor.sessionFingerprint,
      "current-app",
      "post",
      44,
      "content",
    ]);
    expect(projection).toHaveBeenCalledWith(client);
    expect(client.released).toBe(true);
  });

  it("retains an explicit authority denial and never enters the projection", async () => {
    const client = new MockClient(sql =>
      sql.includes("scoped_read_allowed") ? [{ allowed: false }] : []
    );
    const pool = {
      query: vi.fn(),
      connect: vi.fn(async () => client),
    } as unknown as AdminTransactionalPool;
    const projection = vi.fn(async () => "unsafe");

    await expect(
      withScopedReadAuthority(
        pool,
        actor,
        "current-app",
        { resource: "circle", resourceId: 44, requirement: "moderator" },
        projection
      )
    ).rejects.toMatchObject({ status: 403 });
    expect(projection).not.toHaveBeenCalled();
    expect(client.calls.at(-1)?.sql).toBe("ROLLBACK");
  });

  it("maps an unclassified helper failure to a safe read-unavailable response", async () => {
    const client = new MockClient(sql => {
      if (sql.includes("scoped_read_allowed")) {
        throw new Error("private source failure");
      }
      return [];
    });
    const pool = {
      query: vi.fn(),
      connect: vi.fn(async () => client),
    } as unknown as AdminTransactionalPool;

    await expect(
      withScopedReadAuthority(
        pool,
        actor,
        "current-app",
        { resource: "circle", resourceId: 44, requirement: "content" },
        async () => "unsafe"
      )
    ).rejects.toMatchObject({
      status: 503,
      message: "Live source data is unavailable",
    });
  });
});

describe("scoped read authority source readiness", () => {
  it("accepts only the reviewed schema-owner boolean helper contract", async () => {
    const query = readinessQuery([helperRow()]);
    await expect(scopedReadAuthorityIssues({ query })).resolves.toEqual([]);
  });

  it.each([
    ["missing helper", []],
    [
      "unsafe search path",
      [helperRow({ function_config: ["search_path=pg_catalog, circles_app"] })],
    ],
    ["PUBLIC grant", [helperRow({ public_execute: true })]],
    [
      "foreign named grant",
      [helperRow({ named_execute_grantees: ["analyst"] })],
    ],
  ])("fails closed for %s", async (_label, rows) => {
    const query = readinessQuery(rows);
    const issues = await scopedReadAuthorityIssues({ query });
    expect(issues.length).toBeGreaterThan(0);
  });
});
