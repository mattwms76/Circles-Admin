import { describe, expect, it } from "vitest";
import { loadAuditControlPage, loadTeamControlPage } from "./control-pages";
import type {
  AdminIdentity,
  AdminTransactionalPool,
  AdminTransactionClient,
  QueryResult,
} from "./types";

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

  release() {}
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

function currentOperator(role = "admin"): Row[] {
  return [{ role }];
}

describe("admin control pages", () => {
  it("denies the team reader to moderator and analyst sessions after its durable-session recheck", async () => {
    for (const role of ["moderator", "analyst"] as const) {
      const { pool, client } = poolFor(sql =>
        sql.includes("FROM circles_admin.sessions s")
          ? currentOperator(role)
          : []
      );
      await expect(
        loadTeamControlPage(pool, { ...actor, role }, { page: "1" })
      ).rejects.toMatchObject({ status: 403 });
      expect(
        client.calls.some(call =>
          call.sql.includes("FROM circles_admin.operators o")
        )
      ).toBe(false);
    }
  });

  it("rejects out-of-range pagination, oversized search, and invalid role filters before querying", async () => {
    const { pool, client } = poolFor(() => []);
    await expect(
      loadTeamControlPage(pool, actor, { page: "0" })
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      loadTeamControlPage(pool, actor, { pageSize: "101" })
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      loadTeamControlPage(pool, actor, { q: "😀".repeat(129) })
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      loadAuditControlPage(pool, actor, { role: "source-admin" })
    ).rejects.toMatchObject({ status: 400 });
    expect(client.calls).toHaveLength(0);
  });

  it("uses a bounded LIMIT plus one, stable created-at/id ordering, and reports overflow records", async () => {
    const rows: Row[] = [
      {
        id: "00000000-0000-4000-8000-000000000005",
        name: "Five",
        email: "five@example.test",
        open_id: "five",
        role: "analyst",
        status: "active",
        last_active_at: "2026-10-24T10:00:00.000Z",
      },
      {
        id: "00000000-0000-4000-8000-000000000004",
        name: "Four",
        email: "four@example.test",
        open_id: "four",
        role: "moderator",
        status: "active",
        last_active_at: "2026-10-24T10:00:00.000Z",
      },
      {
        id: "00000000-0000-4000-8000-000000000003",
        name: "Three",
        email: "three@example.test",
        open_id: "three",
        role: "analyst",
        status: "revoked",
        last_active_at: "2026-10-24T10:00:00.000Z",
      },
    ];
    const { pool, client } = poolFor(sql => {
      if (sql.includes("FROM circles_admin.sessions s"))
        return currentOperator();
      if (sql.includes("FROM circles_admin.operators o")) return rows;
      return [];
    });
    const page = await loadTeamControlPage(pool, actor, {
      page: "2",
      pageSize: "2",
    });
    expect(page).toMatchObject({
      page: 2,
      pageSize: 2,
      hasNext: true,
      items: [{ name: "Five" }, { name: "Four" }],
    });
    const dataQuery = client.calls.find(call =>
      call.sql.includes("FROM circles_admin.operators o")
    );
    expect(dataQuery?.sql).toContain("ORDER BY o.created_at DESC, o.id DESC");
    expect(dataQuery?.values).toEqual([null, null, 3, 2]);
  });

  it("denies analysts before any raw audit query after its durable-session recheck", async () => {
    const analyst = { ...actor, role: "analyst" as const };
    const { pool, client } = poolFor(sql => {
      if (sql.includes("FROM circles_admin.sessions s"))
        return currentOperator("analyst");
      return [];
    });
    await expect(
      loadAuditControlPage(pool, analyst, { q: "post" })
    ).rejects.toMatchObject({ status: 403 });
    expect(
      client.calls.some(call => call.sql.includes("FROM circles_admin.audit a"))
    ).toBe(false);
  });

  it("gives moderators SQL-projected audit event summaries without identities, target IDs, or notes", async () => {
    const moderator = { ...actor, role: "moderator" as const };
    const { pool, client } = poolFor(sql => {
      if (sql.includes("FROM circles_admin.sessions s"))
        return currentOperator("moderator");
      if (sql.includes("FROM circles_admin.audit a")) {
        return [
          {
            id: "00000000-0000-4000-8000-000000000001",
            actor_name: "",
            actor_role: "admin",
            action: "post.status",
            target_kind: "post",
            target_id: "",
            note: "Audit details are redacted",
            created_at: "2026-10-24T10:00:00.000Z",
          },
        ];
      }
      return [];
    });
    const page = await loadAuditControlPage(pool, moderator, { q: "post" });
    expect(page.items[0]).toMatchObject({
      actor: "",
      target: "post",
      targetId: "",
      note: "Audit details are redacted",
    });
    const auditQuery = client.calls.find(call =>
      call.sql.includes("FROM circles_admin.audit a")
    );
    expect(auditQuery?.sql).toContain("''::text AS actor_name");
    expect(auditQuery?.sql).toContain("''::text AS target_id");
    expect(auditQuery?.sql).toContain("'Audit details are redacted'::text");
    expect(auditQuery?.sql).not.toContain("a.actor_name");
    expect(auditQuery?.sql).not.toContain("a.target_id");
    expect(auditQuery?.sql).not.toContain("a.note");
  });
});
