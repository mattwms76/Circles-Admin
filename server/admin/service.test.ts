import { describe, expect, it } from "vitest";
import { executeAdminAction, AdminServiceError } from "./service";
import type {
  AdminIdentity,
  AdminTransactionClient,
  AdminTransactionalPool,
  QueryResult,
} from "./types";

const actor: AdminIdentity = {
  id: "17",
  operatorId: "52c7c3e4-1b50-4b15-9cc7-9d55b1db4b7b",
  name: "Admin",
  email: "admin@example.test",
  role: "admin",
  openId: "operator-open-id",
  isPlatformAdmin: true,
  sessionFingerprint: "a".repeat(64),
  expiresAt: new Date(Date.now() + 60_000),
};

class MockClient implements AdminTransactionClient {
  calls: Array<{ sql: string; values: readonly unknown[] | undefined }> = [];
  released = false;
  constructor(
    private readonly responder: (sql: string) => Record<string, unknown>[]
  ) {}
  async query<Row extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    values?: readonly unknown[]
  ): Promise<QueryResult<Row>> {
    this.calls.push({ sql, values });
    return { rows: this.responder(sql) as Row[] };
  }
  release() {
    this.released = true;
  }
}

function poolFor(responder: (sql: string) => Record<string, unknown>[]): {
  pool: AdminTransactionalPool;
  client: MockClient;
} {
  const client = new MockClient(responder);
  return {
    pool: { connect: async () => client, query: client.query.bind(client) },
    client,
  };
}

describe("admin action transactions", () => {
  it("rejects new live writes before explicit mobile integration activation", async () => {
    const { pool, client } = poolFor(sql =>
      sql.includes("FROM circles_admin.operators WHERE id")
        ? [{ id: actor.operatorId, name: "Admin", role: "admin" }]
        : []
    );
    await expect(
      executeAdminAction(
        pool,
        actor,
        {
          type: "user.status",
          id: "42",
          value: "suspended",
          note: "Policy review",
        },
        requestId(),
        false
      )
    ).rejects.toThrow("Live writes are disabled");
    expect(
      client.calls.some(call =>
        call.sql.includes("INSERT INTO circles_admin.entity_state")
      )
    ).toBe(false);
    expect(client.calls.some(call => call.sql === "ROLLBACK")).toBe(true);
  });
  it.each([{ platform_role: "admin" }, { is_operator: true }])(
    "protects privileged target accounts server-side: %j",
    async flags => {
      const { pool, client } = poolFor(sql => {
        if (sql.includes("FROM circles_admin.operators WHERE id"))
          return [{ id: actor.operatorId, name: "Admin", role: "admin" }];
        if (sql.includes("FROM circles_app.users"))
          return [{ id: "42", open_id: "other", ...flags }];
        return [];
      });
      await expect(
        executeAdminAction(
          pool,
          actor,
          {
            type: "user.status",
            id: "42",
            value: "suspended",
            note: "Policy review",
          },
          requestId(),
          true
        )
      ).rejects.toThrow("protected");
      expect(
        client.calls.some(call =>
          call.sql.includes("INSERT INTO circles_admin.entity_state")
        )
      ).toBe(false);
    }
  );
  it("rechecks a live admin role, serializes the desired-state target, and parameterizes state writes", async () => {
    const { pool, client } = poolFor(sql => {
      if (sql.includes("FROM circles_admin.operators WHERE id"))
        return [{ id: actor.operatorId, name: "Admin", role: "admin" }];
      if (sql.includes("FROM circles_admin.audit")) return [];
      if (sql.includes("FROM circles_app.users"))
        return [{ id: "42", open_id: "other" }];
      return [];
    });
    const result = await executeAdminAction(
      pool,
      actor,
      { type: "user.status", id: "42", value: "suspended", note: "Abuse" },
      requestId(),
      true
    );
    expect(result).toMatchObject({
      idempotent: false,
      enforcement: "awaiting-mobile-adapter",
      targetId: "42",
    });
    expect(
      client.calls.some(
        call =>
          call.sql.includes("INSERT INTO circles_admin.entity_state") &&
          call.sql.includes("$1") &&
          call.values?.includes("42")
      )
    ).toBe(true);
    expect(client.calls.some(call => call.sql.includes("COMMIT"))).toBe(true);
    expect(client.released).toBe(true);
  });

  it("fails a mutation after a live role downgrade without touching platform target SQL", async () => {
    const { pool, client } = poolFor(sql =>
      sql.includes("FROM circles_admin.operators WHERE id")
        ? [{ id: actor.operatorId, name: "Admin", role: "analyst" }]
        : []
    );
    await expect(
      executeAdminAction(
        pool,
        actor,
        { type: "post.status", id: "9", value: "removed", note: "Review" },
        requestId(),
        false
      )
    ).rejects.toBeInstanceOf(AdminServiceError);
    expect(
      client.calls.some(call => call.sql.includes("FROM circles_app.posts"))
    ).toBe(false);
    expect(client.calls.some(call => call.sql === "ROLLBACK")).toBe(true);
  });

  it("returns a transactionally stored request replay without running a second source mutation", async () => {
    const { pool, client } = poolFor(sql => {
      if (sql.includes("FROM circles_admin.operators WHERE id"))
        return [{ id: actor.operatorId, name: "Admin", role: "admin" }];
      if (sql.includes("FROM circles_admin.audit"))
        return [{ action: "stream.end", target_id: "7" }];
      return [];
    });
    const result = await executeAdminAction(
      pool,
      actor,
      { type: "stream.end", id: "7", note: "Stop" },
      requestId(),
      false
    );
    expect(result).toMatchObject({ idempotent: true, targetId: "7" });
    expect(
      client.calls.some(call => call.sql.includes("circles_app.streams"))
    ).toBe(false);
  });
});

function requestId(): string {
  return "7f5c944b-4681-4ec5-b6d2-2b30f5c7c260";
}
