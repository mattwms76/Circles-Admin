import { describe, expect, it, vi } from "vitest";
import { MOBILE_SCHEMA } from "../../shared/parity";
import { TABLE_POLICIES } from "../../shared/parity-policy";
import {
  executeNativeAction,
  loadDataPage,
  sourceParityStatus,
} from "./parity-service";
import { AdminServiceError } from "./service";
import type {
  AdminIdentity,
  AdminTransactionalPool,
  AdminTransactionClient,
  QueryResult,
} from "./types";

vi.mock("./parity-capabilities", () => ({
  nativeCapabilityIssues: vi.fn(async () => []),
}));

type Row = Record<string, unknown>;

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
): {
  pool: AdminTransactionalPool;
  client: MockClient;
} {
  const client = new MockClient(responder);
  return {
    pool: { query: client.query.bind(client), connect: async () => client },
    client,
  };
}

function readerRow(overrides: Row = {}): Row {
  return {
    operator_role: "admin",
    source_user_id: 17,
    source_user_role: "admin",
    ...overrides,
  };
}

function sourceContractResponder(
  sql: string,
  values?: readonly unknown[]
): Row[] {
  if (sql.includes("SELECT now() AS checked_at"))
    return [{ checked_at: new Date("2026-10-24T10:00:00.000Z") }];
  if (sql.includes("c.relrowsecurity AS rls_enabled")) {
    return MOBILE_SCHEMA.tables.map(table => ({
      table_name: table.table_name,
      rls_enabled: table.rls_enabled,
      rls_forced: table.rls_forced,
    }));
  }
  if (sql.includes("a.attname AS name")) {
    return MOBILE_SCHEMA.tables.flatMap(table =>
      table.columns.map(column => ({
        table_name: table.table_name,
        name: column.name,
        type: column.type,
        default: column.default,
        identity: column.identity,
        nullable: column.nullable,
        udt_name: column.udt_name,
        udt_schema: column.udt_schema,
        max_length: column.maxLength,
      }))
    );
  }
  if (sql.includes("con.conname AS constraint_name")) {
    return MOBILE_SCHEMA.tables.flatMap(table =>
      table.constraints.map(constraint => ({
        table_name: table.table_name,
        constraint_name: constraint.constraint_name,
        constraint_type: constraint.constraint_type,
        validated: constraint.validated,
        definition: constraint.definition,
      }))
    );
  }
  if (sql.includes("FROM pg_catalog.pg_policies")) {
    return MOBILE_SCHEMA.tables.flatMap(table =>
      table.policies.map(policy => ({
        ...policy,
        roles: policy.roles,
      }))
    );
  }
  if (sql.includes("JOIN pg_catalog.pg_enum"))
    return MOBILE_SCHEMA.enums.map(item => ({ ...item }));
  if (sql.includes("pg_get_indexdef")) {
    return MOBILE_SCHEMA.tables.flatMap(table =>
      (
        (table as typeof table & { indexes?: readonly Row[] }).indexes ?? []
      ).map(index => ({
        ...index,
      }))
    );
  }
  if (sql.includes("has_function_privilege")) {
    return (values?.[0] as string[]).map(proname => ({
      proname,
      executable: true,
    }));
  }
  return [];
}

describe("source parity policy", () => {
  it("accounts for all 27 captured mobile relations with no raw protected browse fields", () => {
    expect(Object.keys(TABLE_POLICIES).sort()).toEqual(
      MOBILE_SCHEMA.tables.map(table => table.table_name).sort()
    );
    expect(TABLE_POLICIES.messages).toMatchObject({
      classification: "protected",
      fields: [],
    });
    expect(TABLE_POLICIES.applicationSessions).toMatchObject({
      classification: "protected",
      fields: [],
    });
    expect(TABLE_POLICIES.profiles.fields).not.toContain("interests");
    expect(TABLE_POLICIES.profiles.fields).not.toContain("onboardingStep");
    expect(TABLE_POLICIES.users.fields).not.toContain("openId");
  });
});

describe("safe source data pages", () => {
  it("rejects oversized code-point search and protected raw relation browse before querying", async () => {
    const { pool, client } = poolFor(() => []);
    await expect(
      loadDataPage(pool, actor, { table: "users", q: "😀".repeat(129) })
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      loadDataPage(pool, actor, { table: "messages" })
    ).rejects.toMatchObject({ status: 403 });
    expect(client.calls).toHaveLength(0);
  });

  it("uses an escaped literal LIKE pattern and never exports user openId", async () => {
    const { pool, client } = poolFor(sql => {
      if (sql.includes("FROM circles_admin.sessions s")) return [readerRow()];
      if (sql.includes("SELECT u.id")) {
        return [
          {
            id: 17,
            name: "A%_User",
            role: "user",
            createdAt: "2026-10-01T00:00:00.000Z",
            lastSignedIn: "2026-10-02T00:00:00.000Z",
            profileName: "A%_User",
            handle: "a-user",
            avatar: "",
            postCount: 2,
            circleCount: 1,
            openId: "must-never-leave-query",
          },
        ];
      }
      if (sql.includes("SELECT count(*)::int AS total")) return [{ total: 1 }];
      return [];
    });
    const page = await loadDataPage(pool, actor, {
      table: "users",
      q: "%_",
      offset: "0",
      limit: "20",
    });
    expect(page.rows[0]).toHaveProperty("id", 17);
    expect(page.fields).not.toContain("openId");
    const userQuery = client.calls.find(call =>
      call.sql.includes("SELECT u.id")
    );
    expect(userQuery?.values).toContain("%\\%\\_%");
    expect(userQuery?.sql).toContain("ESCAPE '\\'");
  });

  it("denies a private-circle scope without current source membership before source content projection", async () => {
    const { pool, client } = poolFor(sql => {
      if (sql.includes("FROM circles_admin.sessions s"))
        return [readerRow({ source_user_role: "user" })];
      if (sql.includes("SELECT privacy::text")) return [{ privacy: "private" }];
      if (sql.includes("FROM circles_app.memberships")) return [];
      return [];
    });
    await expect(
      loadDataPage(pool, actor, { table: "posts", scope: 44, limit: 10 })
    ).rejects.toMatchObject({ status: 403 });
    expect(
      client.calls.some(call => call.sql.includes('SELECT p.id, p."authorId"'))
    ).toBe(false);
  });

  it("permits a current exact-circle moderator scope to select the matching private source projection only", async () => {
    const scopedActor = { ...actor, role: "moderator" as const };
    const { pool, client } = poolFor(sql => {
      if (sql.includes("FROM circles_admin.sessions s"))
        return [
          readerRow({ operator_role: "moderator", source_user_role: "user" }),
        ];
      if (sql.includes("SELECT privacy::text")) return [{ privacy: "private" }];
      if (sql.includes("SELECT role::text AS role"))
        return [{ role: "moderator" }];
      if (sql.includes('SELECT p.id, p."authorId"'))
        return [{ id: 91, text: "private scoped post" }];
      if (sql.includes("SELECT count(*)::int AS total FROM circles_app.posts"))
        return [{ total: 1 }];
      return [];
    });
    const page = await loadDataPage(pool, scopedActor, {
      table: "posts",
      scope: 44,
      limit: 10,
    });
    expect(page.rows).toEqual([{ id: 91, text: "private scoped post" }]);
    const projection = client.calls.find(call =>
      call.sql.includes('SELECT p.id, p."authorId"')
    );
    expect(projection?.values?.[1]).toBe(true);
  });
});

describe("native actions", () => {
  const requestId = "7f5c944b-4681-4ec5-b6d2-2b30f5c7c260";
  const profileAction = {
    type: "profile.correct",
    id: "42",
    value: {
      name: "Correct Name",
      handle: "@correct-name",
      bio: "Corrected public profile",
    },
    note: "Correct public profile typo",
  };

  it("uses a serializable transaction and one named operation, never direct source CRUD", async () => {
    const { pool, client } = poolFor(sql => {
      if (sql.startsWith("SELECT o.id::text"))
        return [{ id: actor.operatorId }];
      if (sql.includes("FROM circles_admin.audit")) return [];
      if (sql.includes("native_profile_correct")) return [{}];
      return [];
    });
    const result = await executeNativeAction(
      pool,
      actor,
      profileAction,
      requestId
    );
    expect(result).toMatchObject({
      action: "profile.correct",
      targetId: "42",
      sourceApplied: true,
      idempotent: false,
    });
    expect(client.calls[0]?.sql).toBe("BEGIN ISOLATION LEVEL SERIALIZABLE");
    expect(
      client.calls.some(call => call.sql.includes("native_profile_correct"))
    ).toBe(true);
    expect(
      client.calls.some(call =>
        /UPDATE\s+circles_app\.profiles/i.test(call.sql)
      )
    ).toBe(false);
    expect(client.calls.some(call => call.sql === "COMMIT")).toBe(true);
    expect(client.released).toBe(true);
  });

  it("returns only an exact action/payload digest replay and rejects request-id reuse with a different payload", async () => {
    const { pool, client } = poolFor(sql => {
      if (sql.startsWith("SELECT o.id::text"))
        return [{ id: actor.operatorId }];
      if (sql.includes("FROM circles_admin.audit")) {
        return [
          {
            action: "profile.correct",
            target_id: "42",
            request_digest: "different-digest",
          },
        ];
      }
      return [];
    });
    await expect(
      executeNativeAction(pool, actor, profileAction, requestId)
    ).rejects.toMatchObject({ status: 409 });
    expect(
      client.calls.some(call => call.sql.includes("native_profile_correct"))
    ).toBe(false);
    expect(client.calls.some(call => call.sql === "ROLLBACK")).toBe(true);
  });

  it("rejects missing request UUID and invalid native notes without opening a transaction", async () => {
    const { pool, client } = poolFor(() => []);
    await expect(
      executeNativeAction(pool, actor, profileAction, undefined)
    ).rejects.toBeInstanceOf(AdminServiceError);
    await expect(
      executeNativeAction(
        pool,
        actor,
        { ...profileAction, note: "tiny" },
        requestId
      )
    ).rejects.toMatchObject({ status: 400 });
    expect(client.calls).toHaveLength(0);
  });
});

describe("source parity status", () => {
  it("compares all captured source contract categories and named-operation grants", async () => {
    const { pool } = poolFor(sourceContractResponder);
    const status = await sourceParityStatus(pool, actor);
    expect(status).toMatchObject({
      schema: "circles_app",
      source: "live",
      tableCount: 27,
      ready: true,
      sourceWritesReady: true,
      issues: [],
    });
    expect(status.policies).toBe(TABLE_POLICIES);
  });

  it("reports contract drift without surfacing raw database errors", async () => {
    const { pool } = poolFor((sql, values) => {
      const rows = sourceContractResponder(sql, values);
      if (sql.includes("c.relrowsecurity AS rls_enabled"))
        return rows.filter(row => row.table_name !== "users");
      return rows;
    });
    const status = await sourceParityStatus(pool, actor);
    expect(status.ready).toBe(false);
    expect(status.issues).toContain("users: missing relation");
  });
});
