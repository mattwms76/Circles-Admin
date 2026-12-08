import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { ADMIN_ROLES } from "../../shared/admin";
import { MOBILE_SCHEMA, canNativeAct } from "../../shared/parity";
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

const capabilityMocks = vi.hoisted(() => ({
  nativeCapabilityIssues: vi.fn(),
  nativeActionCapabilityIssues: vi.fn(),
}));

vi.mock("./parity-capabilities", () => ({
  nativeCapabilityIssues: capabilityMocks.nativeCapabilityIssues,
  nativeActionCapabilityIssues: capabilityMocks.nativeActionCapabilityIssues,
  isReadBoundaryCapabilityIssue: (issue: string) =>
    issue.startsWith("Private read boundary:"),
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

function scopedHelperRow(overrides: Row = {}): Row {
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

function sourceContractResponder(
  sql: string,
  values?: readonly unknown[]
): Row[] {
  if (sql.includes("p.provolatile")) return [scopedHelperRow()];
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
      table.policies.map(policy => ({ ...policy, roles: policy.roles }))
    );
  }
  if (sql.includes("JOIN pg_catalog.pg_enum"))
    return MOBILE_SCHEMA.enums.map(item => ({ ...item }));
  if (sql.includes("pg_get_indexdef")) {
    return MOBILE_SCHEMA.tables.flatMap(table =>
      (
        (table as typeof table & { indexes?: readonly Row[] }).indexes ?? []
      ).map(index => ({ ...index }))
    );
  }
  if (sql.includes("has_function_privilege")) {
    return (values?.[0] as string[]).map(proname => ({
      proname,
      executable: true,
    }));
  }
  // Default to fully bound: every app-bound routine signature resolves.
  if (sql.includes("to_regprocedure")) {
    const count = (values ?? []).length;
    return [
      Object.fromEntries(
        Array.from({ length: count }, (_v, index) => [
          `f${index}`,
          "circles_admin.native_x",
        ])
      ),
    ];
  }
  return [];
}

function sourceThen(
  responder: (sql: string, values?: readonly unknown[]) => Row[]
): (sql: string, values?: readonly unknown[]) => Row[] {
  return (sql, values) => {
    const source = sourceContractResponder(sql, values);
    return source.length ? source : responder(sql, values);
  };
}

const nativeSemanticFailures = [
  {
    name: "NATIVE_BAD_REQUEST",
    status: 400,
    message: "Native operation input is invalid",
  },
  {
    name: "NATIVE_FORBIDDEN",
    status: 403,
    message: "Native operation is not authorized",
  },
  {
    name: "NATIVE_NOT_FOUND",
    status: 404,
    message: "Native operation target was not found",
  },
  {
    name: "NATIVE_CONFLICT",
    status: 409,
    message: "Native operation conflicts with current source state",
  },
] as const;

beforeEach(() => {
  vi.stubEnv("CIRCLES_ADMIN_APP_ID", "current-admin-app");
  // Data-page cursors are keyed on a derivation of the server signing secret.
  vi.stubEnv(
    "CIRCLES_ADMIN_SESSION_SECRET",
    "cursor-test-secret-0123456789abcdef"
  );
  capabilityMocks.nativeCapabilityIssues.mockResolvedValue([]);
  capabilityMocks.nativeActionCapabilityIssues.mockImplementation(
    async (_client: unknown, action: string) =>
      ["user.suspend", "user.unsuspend", "post.takedown"].includes(action)
        ? ["Exact safety successor is not installed"]
        : []
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
});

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
    for (const table of [
      "messageReactions",
      "messageReplies",
      "conversationMutes",
      "commentClientIds",
    ]) {
      await expect(loadDataPage(pool, actor, { table })).rejects.toMatchObject({
        status: 403,
        message: "This source relation is protected metadata only",
      });
    }
    expect(client.calls).toHaveLength(0);
  });

  it("requires structural source readiness before a live projection", async () => {
    const { pool, client } = poolFor(() => []);
    await expect(
      loadDataPage(pool, actor, { table: "users", limit: "20" })
    ).rejects.toMatchObject({
      status: 503,
      message: "Live source data is unavailable",
    });
    expect(client.calls.some(call => call.sql.includes("SELECT u.id"))).toBe(
      false
    );
  });

  it("fails source readiness and rejects data before projection on private read-boundary drift", async () => {
    capabilityMocks.nativeCapabilityIssues.mockResolvedValue([
      "Private read boundary: circles_app.activityItems.recipientId has an unapproved runtime SELECT grant",
    ]);
    const { pool, client } = poolFor(sourceThen(() => []));

    const status = await sourceParityStatus(pool, actor);
    expect(status.ready).toBe(false);
    expect(status.sourceWritesReady).toBe(false);
    expect(status.issues).toContain(
      "Private read boundary: circles_app.activityItems.recipientId has an unapproved runtime SELECT grant"
    );

    await expect(
      loadDataPage(pool, actor, { table: "activityItems", limit: "20" })
    ).rejects.toMatchObject({
      status: 503,
      message: "Live source data is unavailable",
    });
    expect(
      client.calls.some(call =>
        call.sql.includes('FROM circles_app."activityItems" GROUP BY kind')
      )
    ).toBe(false);
  });

  it("maps a reader connection failure to a fixed 503 without the driver detail", async () => {
    const detail = "connect ECONNREFUSED db.internal.example:5432";
    const { pool } = poolFor(
      sourceThen(sql => {
        if (sql.includes("FROM circles_admin.sessions s")) return [readerRow()];
        if (sql.includes("SELECT u.id")) throw new Error(detail);
        if (sql.includes("SELECT count(*)::int AS total"))
          return [{ total: 1 }];
        return [];
      })
    );
    await expect(
      loadDataPage(pool, actor, { table: "users", limit: "20" })
    ).rejects.toMatchObject({
      status: 503,
      message: "Administrative service is temporarily unavailable",
    });
  });

  describe.each([
    {
      table: "users",
      probe: "native_user_suspended",
      projection: "SELECT u.id",
      stateField: "suspended",
      stateExpression: "circles_admin.native_user_suspended(u.id)",
      bounds: "LIMIT $3 OFFSET $4",
      filterValues: ["probe", "%probe%"],
    },
    {
      table: "posts",
      probe: "native_post_taken_down",
      projection: 'SELECT p.id, p."authorId"',
      stateField: "takenDown",
      stateExpression: "circles_admin.native_post_taken_down(p.id)",
      bounds: "LIMIT $5 OFFSET $6",
      filterValues: [null, true, "probe", "%probe%"],
    },
  ] as const)("$probe reader catalog probe", contract => {
    describe.each(["offset", "cursor"] as const)("%s paging", mode => {
      it.each([
        {
          kind: "connection",
          code: "ECONNREFUSED",
          message: "connect ECONNREFUSED db.internal.example:5432",
        },
        {
          kind: "permission",
          code: "42501",
          message: "permission denied for private catalog relation",
        },
        {
          kind: "timeout",
          code: "57014",
          message: "canceling statement due to statement timeout",
        },
      ])(
        "maps a raw $kind failure to a sanitized reader 503",
        async failure => {
          const driverError = Object.assign(new Error(failure.message), {
            code: failure.code,
            detail: "private database diagnostic",
          });
          const { pool, client } = poolFor(
            sourceThen(sql => {
              if (sql.includes("FROM circles_admin.sessions s"))
                return [readerRow()];
              if (sql.includes(`p.proname = '${contract.probe}'`))
                throw driverError;
              return [];
            })
          );

          const error = await loadDataPage(pool, actor, {
            table: contract.table,
            limit: 10,
            ...(mode === "cursor" ? { cursor: "" } : { offset: 5 }),
          }).catch(error => error);

          expect(error).toBeInstanceOf(AdminServiceError);
          expect(error).toMatchObject({
            status: 503,
            message: "Administrative service is temporarily unavailable",
          });
          expect(String(error)).not.toContain(failure.message);
          expect(error).not.toHaveProperty("code");
          expect(error).not.toHaveProperty("detail");
          const probes = client.calls.filter(call =>
            call.sql.includes(`p.proname = '${contract.probe}'`)
          );
          expect(probes).toHaveLength(1);
          expect(probes[0]?.sql).toContain("SELECT EXISTS (");
          expect(probes[0]?.values).toEqual([]);
          const readerIndex = client.calls.findIndex(call =>
            call.sql.includes("FROM circles_admin.sessions s")
          );
          expect(readerIndex).toBeGreaterThanOrEqual(0);
          expect(client.calls.indexOf(probes[0]!)).toBeGreaterThan(readerIndex);
          expect(
            client.calls.some(call => call.sql.includes(contract.projection))
          ).toBe(false);
          expect(
            client.calls.some(call =>
              call.sql.includes("SELECT count(*)::int AS total")
            )
          ).toBe(false);
          expect(
            client.calls.some(call =>
              /\b(INSERT|UPDATE|DELETE|CALL)\b/i.test(call.sql)
            )
          ).toBe(false);
        }
      );
    });

    it.each([false, true])(
      "preserves bounded page/count and optional state projection when presence is %s",
      async present => {
        const row = { id: 17, [contract.stateField]: present ? false : null };
        const { pool, client } = poolFor(
          sourceThen(sql => {
            if (sql.includes("FROM circles_admin.sessions s"))
              return [readerRow()];
            if (sql.includes(`p.proname = '${contract.probe}'`))
              return [{ present }];
            if (sql.includes(contract.projection)) return [row];
            if (sql.includes("SELECT count(*)::int AS total"))
              return [{ total: 23 }];
            return [];
          })
        );

        const page = await loadDataPage(pool, actor, {
          table: contract.table,
          q: "probe",
          offset: 5,
          limit: 10,
        });

        expect(page).toMatchObject({
          rows: [row],
          total: 23,
          offset: 5,
          limit: 10,
        });
        expect(page).not.toHaveProperty("nextCursor");
        const projection = client.calls.find(call =>
          call.sql.includes(contract.projection)
        );
        expect(projection?.sql).toContain(contract.bounds);
        expect(projection?.sql).toContain(
          `${present ? contract.stateExpression : "NULL::boolean"} AS ${
            contract.table === "posts" ? '"takenDown"' : "suspended"
          }`
        );
        expect(projection?.values).toEqual([...contract.filterValues, 10, 5]);
        const counts = client.calls.filter(call =>
          call.sql.includes("SELECT count(*)::int AS total")
        );
        expect(counts).toHaveLength(1);
        expect(counts[0]?.values).toEqual(contract.filterValues);
      }
    );
  });

  it("rolls back and releases an authorized scoped-post read on a takedown probe timeout", async () => {
    const { pool, client } = poolFor(
      sourceThen(sql => {
        if (sql.includes("scoped_read_allowed")) return [{ allowed: true }];
        if (sql.includes("FROM circles_admin.sessions s"))
          return [
            readerRow({ operator_role: "moderator", source_user_role: "user" }),
          ];
        if (sql.includes("p.proname = 'native_post_taken_down'"))
          throw Object.assign(new Error("private catalog timeout"), {
            code: "57014",
          });
        return [];
      })
    );

    await expect(
      loadDataPage(
        pool,
        { ...actor, role: "moderator" },
        {
          table: "posts",
          scope: 44,
          limit: 10,
        }
      )
    ).rejects.toMatchObject({
      status: 503,
      message: "Administrative service is temporarily unavailable",
    });
    expect(
      client.calls.some(call => call.sql.includes("scoped_read_allowed"))
    ).toBe(true);
    expect(
      client.calls.some(call => call.sql.includes('SELECT p.id, p."authorId"'))
    ).toBe(false);
    expect(client.calls.some(call => call.sql === "COMMIT")).toBe(false);
    expect(client.calls.at(-1)?.sql).toBe("ROLLBACK");
    expect(client.released).toBe(true);
  });

  it("uses an escaped literal LIKE pattern and never exports user openId", async () => {
    const { pool, client } = poolFor(
      sourceThen(sql => {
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
        if (sql.includes("SELECT count(*)::int AS total"))
          return [{ total: 1 }];
        return [];
      })
    );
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
    const readerQuery = client.calls.find(call =>
      call.sql.includes("FROM circles_admin.sessions s")
    );
    expect(readerQuery?.values?.at(-1)).toBe("current-admin-app");
  });

  it("denies a scoped source page through the helper before any projection", async () => {
    const { pool, client } = poolFor(
      sourceThen(sql =>
        sql.includes("scoped_read_allowed") ? [{ allowed: false }] : []
      )
    );
    await expect(
      loadDataPage(pool, actor, { table: "posts", scope: 44, limit: 10 })
    ).rejects.toMatchObject({ status: 403 });
    expect(
      client.calls.some(call => call.sql.includes('SELECT p.id, p."authorId"'))
    ).toBe(false);
  });

  it("uses one transaction client from scoped helper through page and count without returning to pool.query", async () => {
    const client = new MockClient(sql => {
      if (sql.includes("scoped_read_allowed")) return [{ allowed: true }];
      if (sql.includes("FROM circles_admin.sessions s")) {
        return [
          readerRow({ operator_role: "moderator", source_user_role: "user" }),
        ];
      }
      if (sql.includes('SELECT p.id, p."authorId"')) {
        return [{ id: 91, text: "private scoped post" }];
      }
      if (
        sql.includes("SELECT count(*)::int AS total FROM circles_app.posts")
      ) {
        return [{ total: 1 }];
      }
      return [];
    });
    let connected = false;
    const poolCalls: string[] = [];
    const pool = {
      query: async (sql: string, values?: readonly unknown[]) => {
        if (connected) throw new Error("pool query after scoped authority");
        poolCalls.push(sql);
        return { rows: sourceContractResponder(sql, values) };
      },
      connect: async () => {
        connected = true;
        return client;
      },
    } as AdminTransactionalPool;

    const page = await loadDataPage(
      pool,
      { ...actor, role: "moderator" },
      {
        table: "posts",
        scope: 44,
        limit: 10,
      }
    );

    expect(page.rows).toEqual([{ id: 91, text: "private scoped post" }]);
    expect(poolCalls).not.toContainEqual(
      expect.stringContaining('SELECT p.id, p."authorId"')
    );
    expect(client.calls[0]?.sql).toBe("BEGIN ISOLATION LEVEL READ COMMITTED");
    const helper = client.calls.find(call =>
      call.sql.includes("scoped_read_allowed")
    );
    expect(helper?.values).toEqual([
      actor.operatorId,
      actor.openId,
      actor.sessionFingerprint,
      "current-admin-app",
      "circle",
      44,
      "content",
    ]);
    expect(
      client.calls.some(call =>
        call.sql.includes(
          "SELECT count(*)::int AS total FROM circles_app.posts"
        )
      )
    ).toBe(true);
    expect(client.calls.at(-1)?.sql).toBe("COMMIT");
    expect(client.released).toBe(true);
  });

  it.each(ADMIN_ROLES)(
    "keeps unscoped private circle metadata and counts hidden for %s even with source-platform authority",
    async role => {
      const publicCircle = { id: 70, name: "Public circle", privacy: "public" };
      const privateCircle = {
        id: 71,
        name: "Private metadata",
        privacy: "private",
      };
      const { pool, client } = poolFor(
        sourceThen((sql, values) => {
          if (sql.includes("FROM circles_admin.sessions s")) {
            return [
              readerRow({ operator_role: role, source_user_role: "admin" }),
            ];
          }
          if (sql.includes("SELECT c.id, c.name")) {
            return values?.[1] ? [publicCircle, privateCircle] : [publicCircle];
          }
          if (
            sql.includes(
              "SELECT count(*)::int AS total FROM circles_app.circles c"
            )
          ) {
            return [{ total: values?.[1] ? 2 : 1 }];
          }
          return [];
        })
      );
      const page = await loadDataPage(
        pool,
        { ...actor, role },
        {
          table: "circles",
          scope: "",
          q: "circle",
          limit: 10,
        }
      );
      expect(page.rows).toEqual([publicCircle]);
      expect(page.total).toBe(1);
      const queries = client.calls.filter(
        call =>
          call.sql.includes("FROM circles_app.circles c") &&
          !call.sql.includes("pg_catalog")
      );
      expect(queries).toHaveLength(2);
      for (const query of queries) {
        expect(query.values?.slice(0, 2)).toEqual([null, false]);
        expect(query.sql).toContain("($2::boolean OR c.privacy = 'public')");
      }
      expect(page.notice).not.toContain("source-platform administrators");
    }
  );

  it("rejects a denied exact circle before either directory projection or count", async () => {
    const { pool, client } = poolFor(
      sourceThen(sql =>
        sql.includes("scoped_read_allowed") ? [{ allowed: false }] : []
      )
    );
    await expect(
      loadDataPage(pool, actor, {
        table: "circles",
        scope: 71,
        limit: 10,
      })
    ).rejects.toMatchObject({ status: 403 });
    expect(
      client.calls.some(call => call.sql.includes("SELECT c.id, c.name"))
    ).toBe(false);
    expect(
      client.calls.some(call =>
        call.sql.includes(
          "SELECT count(*)::int AS total FROM circles_app.circles c"
        )
      )
    ).toBe(false);
    expect(client.calls.at(-1)?.sql).toBe("ROLLBACK");
  });

  it("allows only the selected private circle after current exact-resource authority without exposing Home fields to a member", async () => {
    const privateCircle = {
      id: 71,
      name: "Selected private circle",
      privacy: "private",
    };
    const { pool, client } = poolFor(
      sourceThen((sql, values) => {
        if (sql.includes("scoped_read_allowed")) return [{ allowed: true }];
        if (sql.includes("FROM circles_admin.sessions s")) {
          return [
            readerRow({ operator_role: "moderator", source_user_role: "user" }),
          ];
        }
        if (sql.includes("SELECT c.id, c.name"))
          return values?.[0] === 71 && values?.[1] === true
            ? [privateCircle]
            : [];
        if (
          sql.includes(
            "SELECT count(*)::int AS total FROM circles_app.circles c"
          )
        )
          return [{ total: 1 }];
        if (sql.includes("SELECT m.role")) return [{ role: "member" }];
        return [];
      })
    );
    const page = await loadDataPage(
      pool,
      { ...actor, role: "moderator", isPlatformAdmin: false },
      {
        table: "circles",
        scope: 71,
        limit: 10,
      }
    );
    expect(page.rows).toEqual([privateCircle]);
    expect(page.total).toBe(1);
    const helper = client.calls.find(call =>
      call.sql.includes("scoped_read_allowed")
    );
    expect(helper?.values?.slice(-3)).toEqual(["circle", 71, "content"]);
    expect(
      client.calls.some(call => call.sql.includes("native_circle_home_read"))
    ).toBe(false);
    expect(page.fields).not.toContain("rules");
    expect(client.calls.at(-1)?.sql).toBe("COMMIT");
  });

  it("preserves the approved platform-admin unscoped private-post exception", async () => {
    const { pool, client } = poolFor(
      sourceThen(sql => {
        if (sql.includes("FROM circles_admin.sessions s")) return [readerRow()];
        if (sql.includes('SELECT p.id, p."authorId"'))
          return [{ id: 92, text: "Approved platform private-post scope" }];
        if (
          sql.includes("SELECT count(*)::int AS total FROM circles_app.posts")
        )
          return [{ total: 1 }];
        return [];
      })
    );
    const page = await loadDataPage(pool, actor, { table: "posts", limit: 10 });
    expect(page.rows).toHaveLength(1);
    const queries = client.calls.filter(
      call =>
        call.sql.includes("FROM circles_app.posts p") &&
        !call.sql.includes("pg_catalog")
    );
    expect(queries).toHaveLength(2);
    for (const query of queries)
      expect(query.values?.slice(0, 2)).toEqual([null, true]);
  });
});

describe("native_circle_home_read error boundary", () => {
  const query = { table: "circles", scope: 71, limit: 10 };
  const circle = { id: 71, name: "Selected circle", privacy: "private" };

  function homePool(
    readHome: () => Row[],
    {
      allowed = true,
      reader = readerRow(),
      membership = "moderator",
      rows = [circle],
    }: {
      allowed?: boolean;
      reader?: Row | null;
      membership?: string;
      rows?: Row[];
    } = {}
  ) {
    return poolFor(
      sourceThen(sql => {
        if (sql.includes("scoped_read_allowed")) return [{ allowed }];
        if (sql.includes("FROM circles_admin.sessions s"))
          return reader ? [reader] : [];
        if (sql.includes("SELECT c.id, c.name")) return rows;
        if (sql.includes("SELECT count(*)::int AS total"))
          return [{ total: rows.length }];
        if (sql.includes("SELECT role::text AS role"))
          return [{ role: membership }];
        if (sql.includes("native_circle_home_read")) return readHome();
        return [];
      })
    );
  }

  function expectFailedHomeRead(client: MockClient) {
    const helperIndex = client.calls.findIndex(call =>
      call.sql.includes("scoped_read_allowed")
    );
    const readerIndex = client.calls.findIndex(call =>
      call.sql.includes("FROM circles_admin.sessions s")
    );
    const homeCalls = client.calls.filter(call =>
      call.sql.includes("native_circle_home_read")
    );
    expect(homeCalls).toHaveLength(1);
    expect(homeCalls[0]?.values).toEqual([
      actor.operatorId,
      actor.openId,
      actor.sessionFingerprint,
      "current-admin-app",
      71,
    ]);
    expect(helperIndex).toBeGreaterThanOrEqual(0);
    expect(readerIndex).toBeGreaterThan(helperIndex);
    expect(client.calls.indexOf(homeCalls[0]!)).toBeGreaterThan(readerIndex);
    expect(client.calls[helperIndex]?.values?.slice(-3)).toEqual([
      "circle",
      71,
      "content",
    ]);
    expect(client.calls.some(call => call.sql === "COMMIT")).toBe(false);
    expect(client.calls.at(-1)?.sql).toBe("ROLLBACK");
    expect(client.released).toBe(true);
    expect(
      client.calls.some(call =>
        /\b(INSERT|UPDATE|DELETE|CALL)\b/i.test(call.sql)
      )
    ).toBe(false);
  }

  describe.each(["", ": private source diagnostic"])(
    "named error suffix %j",
    suffix => {
      it.each(nativeSemanticFailures)(
        "preserves P0001/$name as sanitized $status",
        async failure => {
          const { pool, client } = homePool(() => {
            throw Object.assign(new Error(`${failure.name}${suffix}`), {
              code: "P0001",
              detail: "private database diagnostic",
            });
          });

          const error = await loadDataPage(pool, actor, query).catch(
            error => error
          );

          expect(error).toBeInstanceOf(AdminServiceError);
          expect(error).toMatchObject({
            status: failure.status,
            message: failure.message,
          });
          expect(String(error)).not.toContain(failure.name);
          expect(String(error)).not.toContain("private");
          expect(error).not.toHaveProperty("code");
          expect(error).not.toHaveProperty("detail");
          expectFailedHomeRead(client);
        }
      );
    }
  );

  it.each([
    {
      kind: "unclassified driver",
      code: undefined,
      message: "private driver failure",
    },
    {
      kind: "connection refused",
      code: "ECONNREFUSED",
      message: "connect ECONNREFUSED db.internal.example:5432",
    },
    {
      kind: "lost connection",
      code: "08006",
      message: "private connection failure",
    },
    {
      kind: "permission",
      code: "42501",
      message: "permission denied for private source routine",
    },
    {
      kind: "timeout",
      code: "57014",
      message: "canceling statement due to statement timeout",
    },
    {
      kind: "unique violation",
      code: "23505",
      message: "private constraint violation",
    },
    {
      kind: "serialization failure",
      code: "40001",
      message: "private serialization failure",
    },
    ...nativeSemanticFailures.map(failure => ({
      kind: `non-P0001 fake ${failure.name}`,
      code: "42501",
      message: `${failure.name}: private diagnostic`,
    })),
    {
      kind: "unknown P0001",
      code: "P0001",
      message: "NATIVE_UNKNOWN: private source diagnostic",
    },
  ])("maps $kind to a sanitized reader 503", async failure => {
    const { pool, client } = homePool(() => {
      throw Object.assign(new Error(failure.message), {
        code: failure.code,
        detail: "private database diagnostic",
      });
    });

    const error = await loadDataPage(pool, actor, query).catch(error => error);

    expect(error).toBeInstanceOf(AdminServiceError);
    expect(error).toMatchObject({
      status: 503,
      message: "Administrative service is temporarily unavailable",
    });
    expect(String(error)).not.toContain(failure.message);
    expect(error).not.toHaveProperty("code");
    expect(error).not.toHaveProperty("detail");
    expectFailedHomeRead(client);
  });

  it.each(nativeSemanticFailures)(
    "does not apply $name semantics to ordinary reader queries",
    async failure => {
      const { pool } = poolFor(
        sourceThen(sql => {
          if (sql.includes("FROM circles_admin.sessions s"))
            return [readerRow()];
          if (sql.includes("SELECT u.id"))
            throw Object.assign(new Error(failure.name), { code: "P0001" });
          return [];
        })
      );
      await expect(
        loadDataPage(pool, actor, { table: "users", limit: 10 })
      ).rejects.toMatchObject({
        status: 503,
        message: "Administrative service is temporarily unavailable",
      });
    }
  );

  it("preserves an existing trusted service error", async () => {
    const trusted = new AdminServiceError(
      403,
      "Native operation is not authorized"
    );
    const { pool, client } = homePool(() => {
      throw trusted;
    });
    await expect(loadDataPage(pool, actor, query)).rejects.toBe(trusted);
    expectFailedHomeRead(client);
  });

  it.each([
    {
      reason: "denied scoped authority",
      options: { allowed: false },
      status: 403,
    },
    { reason: "lost durable session", options: { reader: null }, status: 403 },
    { reason: "ordinary member", options: { membership: "member" } },
    {
      reason: "analyst",
      options: { reader: readerRow({ operator_role: "analyst" }) },
    },
    { reason: "empty scoped page", options: { rows: [] } },
  ])("does not invoke Home for $reason", async contract => {
    const readHome = vi.fn(() => [{ home: { rules: "private rules" } }]);
    const { pool, client } = homePool(readHome, contract.options);
    if ("status" in contract) {
      await expect(loadDataPage(pool, actor, query)).rejects.toMatchObject({
        status: contract.status,
      });
      expect(client.calls.at(-1)?.sql).toBe("ROLLBACK");
    } else {
      const page = await loadDataPage(pool, actor, query);
      expect(page.fields).not.toContain("rules");
      expect(client.calls.at(-1)?.sql).toBe("COMMIT");
    }
    expect(readHome).not.toHaveBeenCalled();
    expect(client.released).toBe(true);
  });

  it.each(["owner", "moderator"])(
    "retains scoped Home projection for an authorized circle %s",
    async membership => {
      const home = { rules: "Reviewed rules", pinnedPostId: null };
      const { pool, client } = homePool(() => [{ home }], { membership });
      const page = await loadDataPage(pool, actor, query);
      expect(page.rows).toEqual([{ ...circle, ...home }]);
      expect(page.fields).toContain("rules");
      expect(client.calls.at(-1)?.sql).toBe("COMMIT");
      expect(client.released).toBe(true);
    }
  );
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
    const { pool, client } = poolFor(
      sourceThen(sql => {
        if (sql.startsWith("SELECT o.id::text"))
          return [{ id: actor.operatorId, role: actor.role }];
        if (sql.includes("FROM circles_admin.audit")) return [];
        if (sql.includes("native_profile_correct")) return [{}];
        return [];
      })
    );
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

  it.each([
    ...nativeSemanticFailures.map(failure => ({
      name: failure.name,
      code: "P0001",
      status: failure.status,
      message: failure.message,
    })),
    {
      name: "unique violation",
      code: "23505",
      status: 409,
      message: "Native operation conflicts with current source state",
    },
    {
      name: "serialization failure",
      code: "40001",
      status: 409,
      message: "Native operation conflicts with current source state",
    },
    ...["ECONNREFUSED", "42501", "57014", "P0001"].map(code => ({
      name: `unrecognized ${code}`,
      code,
      status: 409,
      message: "Native source operation could not be completed",
    })),
  ])("retains mutation translation for $name", async failure => {
    const { pool, client } = poolFor(
      sourceThen(sql => {
        if (sql.startsWith("SELECT o.id::text"))
          return [{ id: actor.operatorId, role: actor.role }];
        if (sql.includes("native_profile_correct"))
          throw Object.assign(
            new Error(`${failure.name}: private source diagnostic`),
            {
              code: failure.code,
              detail: "private database diagnostic",
            }
          );
        return [];
      })
    );
    const error = await executeNativeAction(
      pool,
      actor,
      profileAction,
      requestId
    ).catch(error => error);
    expect(error).toBeInstanceOf(AdminServiceError);
    expect(error).toMatchObject({
      status: failure.status,
      message: failure.message,
    });
    expect(String(error)).not.toContain("private");
    expect(error).not.toHaveProperty("code");
    expect(error).not.toHaveProperty("detail");
    expect(client.calls.some(call => call.sql === "COMMIT")).toBe(false);
    expect(client.calls.at(-1)?.sql).toBe("ROLLBACK");
    expect(client.released).toBe(true);
  });

  it("returns only an exact action/payload digest replay and rejects request-id reuse with a different payload", async () => {
    const { pool, client } = poolFor(
      sourceThen(sql => {
        if (sql.startsWith("SELECT o.id::text"))
          return [{ id: actor.operatorId, role: actor.role }];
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
      })
    );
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

  it("matches app trim and UTF-16 profile limits while retaining the public correction allowlist", async () => {
    const { pool, client } = poolFor(
      sourceThen(sql => {
        if (sql.startsWith("SELECT o.id::text"))
          return [{ id: actor.operatorId, role: actor.role }];
        if (sql.includes("FROM circles_admin.audit")) return [];
        if (sql.includes("native_profile_correct")) return [{}];
        return [];
      })
    );
    const astral = "😀";
    await expect(
      executeNativeAction(
        pool,
        actor,
        {
          ...profileAction,
          value: {
            name: `\u00a0\ufeff${astral.repeat(60)}\u00a0`,
            handle: " @A ",
            bio: `\ufeff${astral.repeat(1000)}\u00a0`,
          },
        },
        requestId
      )
    ).resolves.toMatchObject({ sourceApplied: true });
    const nativeCall = client.calls.find(call =>
      call.sql.includes("native_profile_correct")
    );
    expect(nativeCall?.values?.slice(7)).toEqual([
      42,
      astral.repeat(60),
      "@a",
      astral.repeat(1000),
    ]);
    await expect(
      executeNativeAction(
        pool,
        actor,
        {
          ...profileAction,
          value: { ...profileAction.value, bio: " \u00a0 " },
        },
        "c2f0ffde-b77c-4f90-b5c3-bffaf8f9493c"
      )
    ).resolves.toMatchObject({ sourceApplied: true });
    const blankBioCall = client.calls
      .filter(call => call.sql.includes("native_profile_correct"))
      .at(-1);
    expect(blankBioCall?.values?.[10]).toBe("");

    const rejected = poolFor(() => []);
    await expect(
      executeNativeAction(
        rejected.pool,
        actor,
        {
          ...profileAction,
          value: {
            ...profileAction.value,
            name: astral.repeat(61),
          },
        },
        requestId
      )
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      executeNativeAction(
        rejected.pool,
        actor,
        {
          ...profileAction,
          value: {
            ...profileAction.value,
            bio: astral.repeat(1001),
          },
        },
        requestId
      )
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      executeNativeAction(
        rejected.pool,
        actor,
        {
          ...profileAction,
          value: { ...profileAction.value, handle: "@@a" },
        },
        requestId
      )
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      executeNativeAction(
        rejected.pool,
        actor,
        {
          ...profileAction,
          value: { ...profileAction.value, handle: "éa" },
        },
        requestId
      )
    ).rejects.toMatchObject({ status: 400 });
    expect(rejected.client.calls).toHaveLength(0);
  });

  it("accepts a blank normalized moderation note only for moderation and keeps its replay digest stable", async () => {
    const moderationAction = {
      type: "moderation.resolve" as const,
      circleId: "7",
      id: "9",
      value: "keep" as const,
      note: " \n\t ",
    };
    const blankDigest = createHash("sha256")
      .update(
        JSON.stringify({
          circleId: "7",
          id: "9",
          note: "",
          type: "moderation.resolve",
          value: "keep",
        }),
        "utf8"
      )
      .digest("hex");
    const { pool, client } = poolFor(
      sourceThen(sql => {
        if (sql.startsWith("SELECT o.id::text"))
          return [{ id: actor.operatorId, role: actor.role }];
        if (sql.includes("FROM circles_admin.audit")) {
          return [
            {
              action: "moderation.resolve",
              target_id: "9",
              request_digest: blankDigest,
              actor_operator_id: actor.operatorId,
              request_id: requestId,
              target_kind: "moderationCase",
              note: "",
            },
          ];
        }
        return [];
      })
    );
    await expect(
      executeNativeAction(pool, actor, moderationAction, requestId)
    ).resolves.toMatchObject({ idempotent: true, sourceApplied: true });
    expect(
      client.calls.some(call => call.sql.includes("native_moderation_resolve"))
    ).toBe(false);
    expect(
      client.calls.some(call => call.sql.includes("native_assert_replay"))
    ).toBe(true);

    const direct = poolFor(
      sourceThen(sql => {
        if (sql.startsWith("SELECT o.id::text"))
          return [{ id: actor.operatorId, role: actor.role }];
        if (sql.includes("FROM circles_admin.audit")) return [];
        if (sql.includes("native_moderation_resolve")) return [{}];
        return [];
      })
    );
    await expect(
      executeNativeAction(
        direct.pool,
        actor,
        { ...moderationAction, note: "😀".repeat(500) },
        "1f7dfc5c-b7b4-4d66-9cbe-f4ea98044d82"
      )
    ).resolves.toMatchObject({ sourceApplied: true });
    const resolveCall = direct.client.calls.find(call =>
      call.sql.includes("native_moderation_resolve")
    );
    expect(resolveCall?.values?.[6]).toBe("😀".repeat(500));

    const rejected = poolFor(() => []);
    await expect(
      executeNativeAction(
        rejected.pool,
        actor,
        { ...moderationAction, note: "😀".repeat(501) },
        requestId
      )
    ).rejects.toMatchObject({ status: 400 });
    for (const type of [
      "profile.correct",
      "circle.home",
      "membership.approve",
      "stream.forceEnd",
    ]) {
      await expect(
        executeNativeAction(rejected.pool, actor, { type, note: "" }, requestId)
      ).rejects.toMatchObject({ status: 400 });
    }
    expect(rejected.client.calls).toHaveLength(0);
  });
});

describe("native action role gate", () => {
  const requestId = "7f5c944b-4681-4ec5-b6d2-2b30f5c7c260";
  const moderation = {
    type: "moderation.resolve",
    circleId: "1",
    id: "1",
    value: "remove",
    note: "Remove reported post",
  };
  const forceEnd = { type: "stream.forceEnd", id: "5", note: "Policy" };
  const profile = {
    type: "profile.correct",
    id: "42",
    value: { name: "Name", handle: "@name", bio: "Bio" },
    note: "Fix typo",
  };

  function lockedAs(role: string) {
    return poolFor(
      sourceThen(sql => {
        if (sql.startsWith("SELECT o.id::text"))
          return [{ id: actor.operatorId, role }];
        if (sql.includes("FROM circles_admin.audit")) return [];
        if (sql.includes("circles_admin.native_")) return [{}];
        return [];
      })
    );
  }

  function calledNative(client: { calls: Array<{ sql: string }> }) {
    return client.calls.some(call =>
      /circles_admin\.native_(?!assert)/.test(call.sql)
    );
  }

  it("matches the capability matrix for every role and action", () => {
    const all = [
      "profile.correct",
      "circle.home",
      "circle.pin",
      "membership.approve",
      "membership.role",
      "membership.remove",
      "moderation.resolve",
      "stream.forceEnd",
    ] as const;
    for (const action of all) {
      expect(canNativeAct("owner", action)).toBe(true);
      expect(canNativeAct("admin", action)).toBe(true);
      expect(canNativeAct("analyst", action)).toBe(false);
    }
    expect(canNativeAct("moderator", "moderation.resolve")).toBe(true);
    expect(canNativeAct("moderator", "membership.remove")).toBe(true);
    expect(canNativeAct("moderator", "profile.correct")).toBe(false);
    expect(canNativeAct("moderator", "stream.forceEnd")).toBe(false);
  });

  it("refuses an analyst before any source function runs", async () => {
    const { pool, client } = lockedAs("analyst");
    await expect(
      executeNativeAction(pool, actor, moderation, requestId)
    ).rejects.toMatchObject({ status: 403 });
    expect(calledNative(client)).toBe(false);
    expect(client.calls.some(call => call.sql === "COMMIT")).toBe(false);
    expect(client.released).toBe(true);
  });

  it("refuses a moderator the owner/admin-only operations", async () => {
    for (const action of [profile, forceEnd]) {
      const { pool, client } = lockedAs("moderator");
      await expect(
        executeNativeAction(pool, actor, action, requestId)
      ).rejects.toMatchObject({ status: 403 });
      expect(calledNative(client)).toBe(false);
    }
  });

  it("lets a moderator run a circle-scoped operation", async () => {
    const { pool, client } = lockedAs("moderator");
    await expect(
      executeNativeAction(pool, actor, moderation, requestId)
    ).resolves.toMatchObject({ action: "moderation.resolve" });
    expect(
      client.calls.some(call => call.sql.includes("native_moderation_resolve"))
    ).toBe(true);
  });

  it("uses the role read under the lock, not the request's cached role", async () => {
    // actor.role says admin, but the locked row says the operator was demoted.
    const { pool, client } = lockedAs("analyst");
    expect(actor.role).not.toBe("analyst");
    await expect(
      executeNativeAction(pool, actor, profile, requestId)
    ).rejects.toMatchObject({ status: 403 });
    expect(calledNative(client)).toBe(false);
  });

  it("fails closed on an unrecognised role value", async () => {
    const { pool, client } = lockedAs("superuser");
    await expect(
      executeNativeAction(pool, actor, moderation, requestId)
    ).rejects.toMatchObject({ status: 403 });
    expect(calledNative(client)).toBe(false);
  });
});

describe("source parity status", () => {
  it("compares all captured source contract categories, named operations, and scoped-read helper", async () => {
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

  it("fails read readiness for missing helper, unsafe path, and unsafe grant without surfacing catalog detail", async () => {
    for (const helper of [
      [] as Row[],
      [
        scopedHelperRow({
          function_config: ["search_path=pg_catalog, circles_app"],
        }),
      ],
      [scopedHelperRow({ public_execute: true })],
    ]) {
      const { pool } = poolFor((sql, values) => {
        if (sql.includes("p.provolatile")) return helper;
        return sourceContractResponder(sql, values);
      });
      const status = await sourceParityStatus(pool, actor);
      expect(status.ready).toBe(false);
      expect(
        status.issues.some((issue: string) =>
          issue.includes("Scoped read authority")
        )
      ).toBe(true);
    }
  });

  it("refuses to report native writes ready when the app binding is not applied", async () => {
    // The immutable baseline carries 10-argument routines; the server calls the
    // 11-argument app-bound successors. Name-level executability matches both, so
    // without the exact-signature check readiness claimed writes were ready while
    // every native action failed at call time.
    const { pool } = poolFor((sql, values) => {
      if (sql.includes("to_regprocedure")) {
        const count = (values ?? []).length;
        return [
          Object.fromEntries(
            Array.from({ length: count }, (_v, index) => [`f${index}`, null])
          ),
        ];
      }
      return sourceContractResponder(sql, values);
    });
    const status = await sourceParityStatus(pool, actor);
    expect(status.sourceWritesReady).toBe(false);
    const issues = status.issues.join(" ");
    expect(issues).toContain("native application binding is not applied");
    expect(issues).toContain("004_native_application_binding.sql");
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

describe("cursor pagination for the heaviest source tables", () => {
  const USER_COUNT = 25;
  const users = Array.from({ length: USER_COUNT }, (_, index) => ({
    id: index + 1,
    name: `User ${String(index + 1).padStart(2, "0")}`,
    role: "user",
    createdAt: new Date(Date.UTC(2026, 0, 1 + index)),
    postCount: 0,
    circleCount: 0,
  }));
  // Three posts share each millisecond, distinct at microsecond precision, so a page
  // boundary can fall inside one millisecond. A cursor truncated to milliseconds
  // therefore skips rows, which is what the keyset test must catch.
  const POST_MICROS = [900_000, 500_000, 100_000];
  const posts = Array.from({ length: USER_COUNT }, (_, index) => {
    const createdAt = new Date(
      Date.UTC(2026, 9, 1, 12) - Math.floor(index / 3) * 60_000
    );
    return {
      id: 900 - index,
      authorId: 1,
      circleId: null,
      text: `Post ${index + 1}`,
      mediaType: null,
      createdAt,
      updatedAt: createdAt,
      createdAtExact: `${createdAt.toISOString().slice(0, 19)}.${String(
        POST_MICROS[index % 3]
      ).padStart(6, "0")}Z`,
      reactionCount: 0,
      commentCount: 0,
    };
  });

  /** Microsecond-precise instant of a canonical UTC text, in microseconds. */
  function microsOf(value: unknown): number {
    const text = String(value);
    const fractional = /\.(\d{3})(\d{3})?Z$/.exec(text);
    const seconds = Date.parse(`${text.slice(0, 19)}Z`);
    const fraction = fractional
      ? Number(fractional[1]) * 1_000 + Number(fractional[2] ?? "0")
      : 0;
    return seconds * 1_000 + fraction;
  }

  function likeNeedle(pattern: unknown): string {
    return String(pattern).slice(1, -1).replace(/\\(.)/g, "$1").toLowerCase();
  }

  function usersResponder(dataset: typeof users) {
    return sourceThen((sql, values) => {
      if (sql.includes("FROM circles_admin.sessions s")) return [readerRow()];
      if (sql.includes("SELECT u.id")) {
        const [q, pattern, ...rest] = values ?? [];
        const needle = likeNeedle(pattern);
        const filtered = dataset.filter(
          row => q === "" || row.name.toLowerCase().includes(needle)
        );
        if (sql.includes("u.id > $3::int")) {
          const [anchorId, limit] = rest as [number, number];
          return filtered
            .filter(row => row.id > anchorId)
            .slice(0, limit)
            .map(row => ({ ...row }));
        }
        if (!sql.includes("OFFSET")) {
          const [limit] = rest as [number];
          return filtered.slice(0, limit).map(row => ({ ...row }));
        }
        const [limit, offset] = rest as [number, number];
        return filtered.slice(offset, offset + limit).map(row => ({ ...row }));
      }
      if (sql.includes("SELECT count(*)::int AS total")) {
        return [{ total: dataset.length }];
      }
      return [];
    });
  }

  function postsResponder(dataset: typeof posts) {
    return sourceThen((sql, values) => {
      if (sql.includes("FROM circles_admin.sessions s")) return [readerRow()];
      if (sql.includes('SELECT p.id, p."authorId"')) {
        const [q, pattern] = (values ?? []).slice(2, 4) as [string, string];
        const needle = likeNeedle(pattern);
        const filtered = dataset.filter(
          row => q === "" || row.text.toLowerCase().includes(needle)
        );
        if (sql.includes('p."createdAt", p.id) <')) {
          const [anchorCreatedAt, anchorId, limit] = (values ?? []).slice(
            4,
            7
          ) as [string, number, number];
          // Compare at the precision the column actually stores.
          const anchor = microsOf(anchorCreatedAt);
          return filtered
            .filter(row => {
              const time = microsOf(row.createdAtExact);
              return time < anchor || (time === anchor && row.id < anchorId);
            })
            .slice(0, limit)
            .map(row => ({ ...row }));
        }
        if (!sql.includes("OFFSET")) {
          const [limit] = (values ?? []).slice(4, 5) as [number];
          return filtered.slice(0, limit).map(row => ({ ...row }));
        }
        const [limit, offset] = (values ?? []).slice(4, 6) as [number, number];
        return filtered.slice(offset, offset + limit).map(row => ({ ...row }));
      }
      if (
        sql.includes("SELECT count(*)::int AS total FROM circles_app.posts")
      ) {
        return [{ total: dataset.length }];
      }
      return [];
    });
  }

  async function walk(
    responder: (sql: string, values?: readonly unknown[]) => Row[],
    table: "users" | "posts",
    limit: number
  ): Promise<number[]> {
    const seen: number[] = [];
    let cursor: string | undefined;
    let pages = 0;
    for (;;) {
      const { pool } = poolFor(responder);
      const page = await loadDataPage(
        pool,
        actor,
        cursor === undefined
          ? { table, limit, cursor: "" }
          : { table, limit, cursor }
      );
      expect(page.rows.length).toBeLessThanOrEqual(limit);
      for (const row of page.rows) {
        expect(seen).not.toContain(row.id);
        seen.push(row.id as number);
      }
      pages += 1;
      if (pages > 10) throw new Error("cursor pagination did not terminate");
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
    }
    return seen;
  }

  it("walks users pages through a signed keyset cursor with no overlap or gap", async () => {
    const seen = await walk(usersResponder(users), "users", 10);
    expect(seen).toEqual(users.map(row => row.id));
  });

  it("walks posts pages through a signed createdAt/id keyset cursor with no overlap or gap", async () => {
    const seen = await walk(postsResponder(posts), "posts", 4);
    expect(seen).toEqual(posts.map(row => row.id));
  });

  it("issues a continuation cursor only when a following page exists", async () => {
    const { pool } = poolFor(usersResponder(users));
    const page = await loadDataPage(pool, actor, {
      table: "users",
      limit: 25,
      offset: 0,
    });
    // The legacy offset page never gains cursor fields.
    expect(page).not.toHaveProperty("nextCursor");

    const { pool: cursorPool, client: cursorClient } = poolFor(
      usersResponder(users)
    );
    // An empty cursor starts keyset paging at the first row and returns the
    // full filtered set for the requested limit.
    const bounded = await loadDataPage(cursorPool, actor, {
      table: "users",
      limit: 25,
      cursor: "",
    });
    expect(bounded.rows).toHaveLength(25);
    expect(bounded.nextCursor).toBeNull();
    const rowsQuery = cursorClient.calls.find(call =>
      call.sql.includes("SELECT u.id")
    );
    expect(rowsQuery?.sql).not.toContain("u.id > $3::int");
    expect(rowsQuery?.sql).toContain("ORDER BY u.id ASC LIMIT $3");
    expect(rowsQuery?.values?.at(-1)).toBe(26);

    const exact = await loadDataPage(
      poolFor(usersResponder(users)).pool,
      actor,
      { table: "users", limit: 20, cursor: "" }
    );
    expect(exact.rows).toHaveLength(20);
    expect(exact.nextCursor).toEqual(expect.any(String));
  });

  it("caps the cursor page limit at 100 and keeps the offset limit at 50", async () => {
    const { pool, client } = poolFor(usersResponder(users));
    await expect(
      loadDataPage(pool, actor, { table: "users", limit: 101, cursor: "" })
    ).rejects.toMatchObject({ status: 400 });
    expect(client.calls).toHaveLength(0);
    await expect(
      loadDataPage(pool, actor, { table: "users", limit: 51 })
    ).rejects.toMatchObject({ status: 400 });
    expect(client.calls).toHaveLength(0);

    const { pool: cappedPool, client: cappedClient } = poolFor(
      usersResponder(users)
    );
    const capped = await loadDataPage(cappedPool, actor, {
      table: "users",
      limit: 100,
      cursor: "",
    });
    expect(capped.rows).toHaveLength(25);
    const rowsQuery = cappedClient.calls.find(call =>
      call.sql.includes("SELECT u.id")
    );
    expect(rowsQuery?.sql).toContain("ORDER BY u.id ASC LIMIT $3");
    expect(rowsQuery?.values?.at(-1)).toBe(101);
  });

  it("rejects invalid, tampered, and cross-request cursors before querying", async () => {
    const { pool: goodPool } = poolFor(usersResponder(users));
    const first = await loadDataPage(goodPool, actor, {
      table: "users",
      limit: 10,
      cursor: "",
    });
    expect(first.nextCursor).toEqual(expect.any(String));
    const valid = first.nextCursor!;

    const rejects = async (
      query: Record<string, unknown>,
      responder = usersResponder(users)
    ) => {
      const { pool, client } = poolFor(responder);
      await expect(loadDataPage(pool, actor, query)).rejects.toMatchObject({
        status: 400,
      });
      expect(client.calls).toHaveLength(0);
    };

    await rejects({ table: "users", limit: 10, cursor: "garbage" });
    await rejects({ table: "users", limit: 10, cursor: 42 });
    await rejects({ table: "posts", limit: 10, cursor: valid });
    await rejects({ table: "comments", scope: 5, limit: 10, cursor: "" });
    await rejects({ table: "users", limit: 10, cursor: valid, q: "drift" });
    await rejects({ table: "users", limit: 11, cursor: valid });
    await rejects({ table: "users", limit: 10, cursor: valid, scope: 7 });
    await rejects({
      table: "users",
      limit: 10,
      cursor: valid,
      offset: 5,
    });
  });

  it("keeps the default offset page untouched when no cursor is requested", async () => {
    const { pool, client } = poolFor(usersResponder(users));
    const page = await loadDataPage(pool, actor, {
      table: "users",
      q: "User 1",
      offset: "5",
      limit: "10",
    });
    expect(page.rows).toHaveLength(5);
    expect(page.offset).toBe(5);
    expect(page.limit).toBe(10);
    expect(page.total).toBe(USER_COUNT);
    expect(page).not.toHaveProperty("nextCursor");
    const rowsQuery = client.calls.find(call =>
      call.sql.includes("SELECT u.id")
    );
    expect(rowsQuery?.sql).toContain("LIMIT $3 OFFSET $4");
    expect(rowsQuery?.sql).not.toContain("u.id > $3::int");
  });
});

describe("coordinated exact native safety integration", () => {
  const request = "dc9736c0-cf04-4bb5-8e80-e7d614e2e7e2";
  const note = "Reviewed safety request";
  it.each([
    ["user.suspend", "native_user_suspend", "userId"],
    ["user.unsuspend", "native_user_unsuspend", "userId"],
    ["post.takedown", "native_post_takedown", "id"],
  ] as const)(
    "dispatches %s with the seven bound context fields and target only after the exact gate",
    async (type, routine, field) => {
      capabilityMocks.nativeActionCapabilityIssues.mockResolvedValue([]);
      const { pool, client } = poolFor(
        sourceThen(sql => {
          if (sql.startsWith("SELECT o.id::text"))
            return [{ id: actor.operatorId, role: actor.role }];
          if (sql.includes(`circles_admin.${routine}(`)) return [{}];
          return [];
        })
      );
      await expect(
        executeNativeAction(pool, actor, { type, [field]: "42", note }, request)
      ).resolves.toMatchObject({ sourceApplied: true, idempotent: false });
      const call = client.calls.find(call =>
        call.sql.includes(`circles_admin.${routine}(`)
      )!;
      expect(call.values).toEqual([
        actor.operatorId,
        actor.openId,
        actor.sessionFingerprint,
        "current-admin-app",
        request,
        expect.stringMatching(/^[a-f0-9]{64}$/),
        note,
        42,
      ]);
      expect(capabilityMocks.nativeActionCapabilityIssues).toHaveBeenCalledWith(
        client,
        type
      );
      expect(client.calls.at(-1)?.sql).toBe("COMMIT");
      expect(client.released).toBe(true);
    }
  );
  const action = { type: "post.takedown", id: "42", note };
  const digest = createHash("sha256")
    .update(JSON.stringify({ id: "42", note, type: "post.takedown" }))
    .digest("hex");
  const receipt = {
    actor_operator_id: actor.operatorId,
    request_id: request,
    action: "post.takedown",
    target_kind: "post",
    target_id: "42",
    request_digest: digest,
    note,
  };
  it.each([
    ["actor_operator_id", "d306a634-16d4-4628-aefd-670526c0ddcd"],
    ["request_id", "04ddf52f-bf1d-4d63-8a47-6ddfa3016962"],
    ["action", "post.restore"],
    ["target_kind", "user"],
    ["target_id", "43"],
    ["request_digest", "b".repeat(64)],
    ["note", "Different normalized note"],
  ])(
    "rejects an otherwise matching receipt with differing %s before replay acknowledgement",
    async (field, value) => {
      capabilityMocks.nativeActionCapabilityIssues.mockResolvedValue([]);
      const { pool, client } = poolFor(
        sourceThen(sql => {
          if (sql.startsWith("SELECT o.id::text"))
            return [{ id: actor.operatorId, role: actor.role }];
          if (sql.includes("FROM circles_admin.audit"))
            return [{ ...receipt, [field!]: value }];
          return [];
        })
      );
      await expect(
        executeNativeAction(pool, actor, action, request)
      ).rejects.toMatchObject({ status: 409 });
      expect(
        client.calls.some(call => call.sql.includes("native_assert_replay("))
      ).toBe(false);
      expect(
        client.calls.some(call => call.sql.includes("native_post_takedown("))
      ).toBe(false);
      expect(client.calls.at(-1)?.sql).toBe("ROLLBACK");
    }
  );
  it("acknowledges the complete original receipt without reapplying later state", async () => {
    capabilityMocks.nativeActionCapabilityIssues.mockResolvedValue([]);
    const { pool, client } = poolFor(
      sourceThen(sql => {
        if (sql.startsWith("SELECT o.id::text"))
          return [{ id: actor.operatorId, role: actor.role }];
        if (sql.includes("FROM circles_admin.audit")) return [{ ...receipt }];
        return [];
      })
    );
    await expect(
      executeNativeAction(pool, actor, action, request)
    ).resolves.toMatchObject({ idempotent: true, targetId: "42" });
    expect(
      client.calls.some(call => call.sql.includes("native_assert_replay("))
    ).toBe(true);
    expect(
      client.calls.some(call => call.sql.includes("native_post_takedown("))
    ).toBe(false);
    expect(client.calls.at(-1)?.sql).toBe("COMMIT");
  });
});
