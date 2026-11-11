import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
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

const capabilityMocks = vi.hoisted(() => ({
  nativeCapabilityIssues: vi.fn(),
  nativeHomeReadAvailable: vi.fn(),
}));

vi.mock("./native-home-read-guard", () => ({
  nativeHomeReadAvailable: capabilityMocks.nativeHomeReadAvailable,
}));

vi.mock("./parity-capabilities", () => ({
  nativeCapabilityIssues: capabilityMocks.nativeCapabilityIssues,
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
  if (sql.includes("p.proname = 'unscoped_read_allowed'"))
    return [
      {
        argtypes: "uuid, text, text, text, boolean",
        prosecdef: true,
        provolatile: "v",
        returns_boolean: true,
        body_md5: "baa7805e677fe084b97a70ce1ef0a61f",
        schema_owned: true,
        runtime_execute: true,
        unsafe_execute: false,
        function_config: ["search_path=pg_catalog, circles_admin, circles_app"],
      },
    ];
  if (sql.includes("SELECT circles_admin.unscoped_read_allowed("))
    return [{ allowed: true }];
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

beforeEach(() => {
  vi.stubEnv("MANUS_PROJECT_ID", "current-admin-app");
  capabilityMocks.nativeCapabilityIssues.mockResolvedValue([]);
  capabilityMocks.nativeHomeReadAvailable.mockResolvedValue(false);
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

  it.each(["owner", "admin", "moderator", "analyst"] as const)(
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

  it("matches app trim and UTF-16 profile limits while retaining the public correction allowlist", async () => {
    const { pool, client } = poolFor(sql => {
      if (sql.startsWith("SELECT o.id::text"))
        return [{ id: actor.operatorId }];
      if (sql.includes("FROM circles_admin.audit")) return [];
      if (sql.includes("native_profile_correct")) return [{}];
      return [];
    });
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
    const { pool, client } = poolFor(sql => {
      if (sql.startsWith("SELECT o.id::text"))
        return [{ id: actor.operatorId }];
      if (sql.includes("FROM circles_admin.audit")) {
        return [
          {
            action: "moderation.resolve",
            target_id: "9",
            request_digest: blankDigest,
          },
        ];
      }
      return [];
    });
    await expect(
      executeNativeAction(pool, actor, moderationAction, requestId)
    ).resolves.toMatchObject({ idempotent: true, sourceApplied: true });
    expect(
      client.calls.some(call => call.sql.includes("native_moderation_resolve"))
    ).toBe(false);
    expect(
      client.calls.some(call => call.sql.includes("native_assert_replay"))
    ).toBe(true);

    const direct = poolFor(sql => {
      if (sql.startsWith("SELECT o.id::text"))
        return [{ id: actor.operatorId }];
      if (sql.includes("FROM circles_admin.audit")) return [];
      if (sql.includes("native_moderation_resolve")) return [{}];
      return [];
    });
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

describe("source parity status", () => {
  it("compares all captured source contract categories, named operations, and scoped-read helper", async () => {
    const { pool, client } = poolFor(sourceContractResponder);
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
    const indexProbe = client.calls.find(call =>
      call.sql.includes("pg_get_indexdef")
    );
    expect(indexProbe?.sql).toContain("ind.indisvalid AS is_valid");
    expect(indexProbe?.sql).toContain("ind.indisready AS is_ready");
  });

  it.each(["is_valid", "is_ready"] as const)(
    "requires strict true %s on constraint-backed and standalone indexes",
    async field => {
      for (const indexName of ["posts_pkey", "posts_created_at_idx"]) {
        for (const value of [false, undefined, null, "true", 1]) {
          const { pool } = poolFor((sql, values) => {
            const rows = sourceContractResponder(sql, values);
            if (sql.includes("pg_get_indexdef")) {
              const index = rows.find(row => row.index_name === indexName)!;
              if (value === undefined) delete index[field];
              else index[field] = value;
            }
            return rows;
          });
          const status = await sourceParityStatus(pool, actor);
          expect(status.ready).toBe(false);
          expect(status.sourceWritesReady).toBe(false);
          expect(status.issues).toContain(
            `posts.${indexName}: index ${field === "is_valid" ? "validity" : "readiness"} differs`
          );
        }
      }
    }
  );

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

describe("authority-bound unscoped projections", () => {
  it.each([
    "users",
    "profiles",
    "posts",
    "streams",
    "circles",
    "follows",
    "activityItems",
    "socialUploads",
    "activeHostLeases",
  ])(
    "keeps %s authority and all final queries on the same bounded client",
    async table => {
      const client = new MockClient(
        sourceThen(sql => {
          if (sql.includes("FROM circles_admin.sessions s"))
            return [readerRow()];
          if (sql.includes("count(*)")) return [{ total: 1 }];
          return [];
        })
      );
      let connected = false;
      const pool: AdminTransactionalPool = {
        query: async (sql, values) => {
          if (connected)
            throw new Error("pool query after authority connection");
          return { rows: sourceContractResponder(sql, values) } as never;
        },
        connect: async () => {
          connected = true;
          return client;
        },
      };
      await loadDataPage(pool, actor, { table, limit: 7, offset: 2 });
      expect(client.calls[0]?.sql).toBe("BEGIN ISOLATION LEVEL READ COMMITTED");
      expect(client.calls.at(-1)?.sql).toBe("COMMIT");
      expect(client.calls.map(call => call.sql)).toContain(
        "SET LOCAL lock_timeout = '8s'"
      );
      const lock = client.calls.findIndex(call =>
        call.sql.includes("SELECT circles_admin.unscoped_read_allowed(")
      );
      const facts = client.calls.findIndex(call =>
        call.sql.includes("FROM circles_admin.sessions s")
      );
      expect(lock).toBeGreaterThan(0);
      expect(facts).toBeGreaterThan(lock);
      expect(client.calls[lock]?.values).toEqual([
        actor.operatorId,
        actor.openId,
        actor.sessionFingerprint,
        "current-admin-app",
      ]);
      expect(client.released).toBe(true);
    }
  );

  it("keeps native structural write readiness true while a missing new read helper fails only the unscoped page closed", async () => {
    const { pool, client } = poolFor((sql, values) => {
      if (sql.includes("p.proname = 'unscoped_read_allowed'")) return [];
      return sourceContractResponder(sql, values);
    });
    const status = await sourceParityStatus(pool, actor);
    expect(status).toMatchObject({ ready: true, sourceWritesReady: true });
    await expect(
      loadDataPage(pool, actor, { table: "posts" })
    ).rejects.toMatchObject({ status: 503 });
    expect(
      client.calls.some(call => call.sql.includes('SELECT p.id, p."authorId"'))
    ).toBe(false);
    expect(client.calls.at(-1)?.sql).toBe("ROLLBACK");
    expect(client.released).toBe(true);
  });

  it("rejects durable revocation before either the directory projection or count", async () => {
    const { pool, client } = poolFor((sql, values) => {
      if (sql.includes("SELECT circles_admin.unscoped_read_allowed("))
        return [{ allowed: false }];
      return sourceContractResponder(sql, values);
    });
    await expect(
      loadDataPage(pool, actor, { table: "users" })
    ).rejects.toMatchObject({ status: 403 });
    expect(
      client.calls.some(call => call.sql.includes("FROM circles_app.users u"))
    ).toBe(false);
    expect(client.calls.at(-1)?.sql).toBe("ROLLBACK");
  });

  it.each(["posts", "streams"])(
    "uses post-lock source demotion facts for the %s private flag and count",
    async table => {
      const { pool, client } = poolFor(
        sourceThen(sql => {
          if (sql.includes("FROM circles_admin.sessions s"))
            return [readerRow({ source_user_role: "user" })];
          if (sql.includes("count(*)")) return [{ total: 0 }];
          return [];
        })
      );
      await loadDataPage(pool, actor, { table });
      const pages = client.calls.filter(call =>
        call.sql.includes(`FROM circles_app.${table} `)
      );
      expect(pages).toHaveLength(2);
      for (const page of pages)
        expect(page.values?.slice(0, 2)).toEqual([null, false]);
    }
  );

  it("uses the current operator role rather than the caller's former directory authority", async () => {
    const { pool, client } = poolFor(
      sourceThen(sql => {
        if (sql.includes("FROM circles_admin.sessions s"))
          return [readerRow({ operator_role: "analyst" })];
        return [];
      })
    );
    await expect(
      loadDataPage(pool, actor, { table: "users" })
    ).rejects.toMatchObject({ status: 403 });
    expect(client.calls.some(call => call.sql.includes("SELECT u.id"))).toBe(
      false
    );
    expect(client.calls.at(-1)?.sql).toBe("ROLLBACK");
  });

  it("rolls back and releases rather than committing a failed final count", async () => {
    const { pool, client } = poolFor(
      sourceThen(sql => {
        if (sql.includes("FROM circles_admin.sessions s")) return [readerRow()];
        if (sql.includes("SELECT count(*)::int AS total"))
          throw new Error("private-driver-detail");
        return [];
      })
    );
    await expect(
      loadDataPage(pool, actor, { table: "users" })
    ).rejects.toMatchObject({
      status: 503,
      message: "Administrative service is temporarily unavailable",
    });
    expect(client.calls.at(-1)?.sql).toBe("ROLLBACK");
    expect(client.released).toBe(true);
  });
});

describe("optional native Home service wiring", () => {
  const circle = {
    id: 71,
    name: "Selected private circle",
    privacy: "private",
  };
  function homePool(failRead = false) {
    return poolFor(
      sourceThen(sql => {
        if (sql.includes("scoped_read_allowed")) return [{ allowed: true }];
        if (sql.includes("FROM circles_admin.sessions s")) return [readerRow()];
        if (sql.includes("SELECT c.id, c.name")) return [circle];
        if (sql.includes("SELECT count(*)::int AS total"))
          return [{ total: 1 }];
        if (sql.includes("SELECT role::text AS role"))
          return [{ role: "owner" }];
        if (sql.includes("SELECT circles_admin.native_circle_home_read(")) {
          if (failRead) throw new Error("private-home-failure");
          return [
            {
              home: {
                welcomeMessage: "Welcome",
                rules: ["Be kind"],
                pinnedPostId: null,
              },
            },
          ];
        }
        return [];
      })
    );
  }
  it("omits unavailable Home without calling an unsafe/absent helper", async () => {
    const { pool, client } = homePool();
    const result = await loadDataPage(pool, actor, {
      table: "circles",
      scope: 71,
    });
    expect(result.rows).toEqual([circle]);
    expect(result.total).toBe(1);
    expect(result.fields).not.toContain("rules");
    expect(result.notice).toContain("Home enrichment is unavailable");
    expect(
      client.calls.some(call =>
        call.sql.includes("SELECT circles_admin.native_circle_home_read(")
      )
    ).toBe(false);
    expect(client.calls.at(-1)?.sql).toBe("COMMIT");
  });
  it.each(["guard", "read"])(
    "recovers an optional Home %s error inside a savepoint and commits the base page",
    async failure => {
      if (failure === "guard")
        capabilityMocks.nativeHomeReadAvailable.mockRejectedValue(
          new Error("private-catalog-error")
        );
      else capabilityMocks.nativeHomeReadAvailable.mockResolvedValue(true);
      const { pool, client } = homePool(failure === "read");
      const result = await loadDataPage(pool, actor, {
        table: "circles",
        scope: 71,
      });
      expect(result.rows).toEqual([circle]);
      expect(result.fields).not.toContain("rules");
      expect(result.notice).not.toContain("private-");
      expect(client.calls.map(call => call.sql)).toContain(
        "ROLLBACK TO SAVEPOINT optional_circle_home"
      );
      expect(client.calls.at(-1)?.sql).toBe("COMMIT");
    }
  );
  it("enriches an exact owner circle only when the read-specific capability is available", async () => {
    capabilityMocks.nativeHomeReadAvailable.mockResolvedValue(true);
    const { pool, client } = homePool();
    const result = await loadDataPage(pool, actor, {
      table: "circles",
      scope: 71,
    });
    expect(result.rows[0]).toMatchObject({
      rules: ["Be kind"],
      welcomeMessage: "Welcome",
    });
    expect(result.fields).toContain("rules");
    const home = client.calls.find(call =>
      call.sql.includes("SELECT circles_admin.native_circle_home_read(")
    );
    expect(home?.values).toEqual([
      actor.operatorId,
      actor.openId,
      actor.sessionFingerprint,
      "current-admin-app",
      71,
    ]);
    expect(client.calls.at(-1)?.sql).toBe("COMMIT");
  });
  it("never probes or exposes Home to an analyst", async () => {
    const { pool, client } = poolFor(
      sourceThen(sql => {
        if (sql.includes("scoped_read_allowed")) return [{ allowed: true }];
        if (sql.includes("FROM circles_admin.sessions s"))
          return [readerRow({ operator_role: "analyst" })];
        if (sql.includes("SELECT c.id, c.name")) return [circle];
        if (sql.includes("SELECT count(*)::int AS total"))
          return [{ total: 1 }];
        return [];
      })
    );
    const result = await loadDataPage(
      pool,
      { ...actor, role: "analyst" },
      { table: "circles", scope: 71 }
    );
    expect(result.fields).not.toContain("rules");
    expect(
      client.calls.some(call =>
        call.sql.includes("SAVEPOINT optional_circle_home")
      )
    ).toBe(false);
  });
});

describe("late source-account private authority", () => {
  it.each(["posts", "streams"])(
    "keeps late unconfirmed %s source authority out of rows and counts",
    async table => {
      const { pool, client } = poolFor((sql, values) => {
        if (sql.includes("$4::text,true) AS allowed"))
          return [{ allowed: false }];
        return sourceThen(sql => {
          if (sql.includes("FROM circles_admin.sessions s"))
            return [readerRow()];
          if (sql.includes("count(*)")) return [{ total: 0 }];
          return [];
        })(sql, values);
      });
      const page = await loadDataPage(pool, actor, { table });
      expect(page.total).toBe(0);
      const projections = client.calls.filter(call =>
        call.sql.includes(`FROM circles_app.${table} `)
      );
      expect(projections).toHaveLength(2);
      for (const projection of projections)
        expect(projection.values?.[1]).toBe(false);
      expect(client.calls.at(-1)?.sql).toBe("COMMIT");
    }
  );
});
