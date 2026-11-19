import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MOBILE_SCHEMA } from "../../shared/parity";
import {
  ageSpaceContractIssues,
  assertNativeActionAgeSpace,
  assertReadScopeAgeSpace,
  isAgeSpaceConstraint,
} from "./age-space";
import { knownSpaceSql, postSpaceSql, sameSpaceSql } from "./age-space-sql";
import { executeNativeAction, loadDataPage } from "./parity-service";
import type {
  AdminIdentity,
  AdminTransactionalPool,
  AdminTransactionClient,
  QueryResult,
} from "./types";

const capabilityMocks = vi.hoisted(() => ({
  nativeCapabilityIssues: vi.fn(),
}));
vi.mock("./parity-capabilities", () => ({
  nativeCapabilityIssues: capabilityMocks.nativeCapabilityIssues,
  isReadBoundaryCapabilityIssue: (issue: string) =>
    issue.startsWith("Private read boundary:"),
}));

type Row = Record<string, unknown>;
type Responder = (sql: string, values?: readonly unknown[]) => Row[];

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
  readonly calls: Array<{ sql: string; values?: readonly unknown[] }> = [];
  constructor(private readonly responder: Responder) {}
  async query<R extends Record<string, unknown> = Row>(
    sql: string,
    values?: readonly unknown[]
  ): Promise<QueryResult<R>> {
    this.calls.push({ sql, values });
    return { rows: this.responder(sql, values) as R[] };
  }
  release() {}
}

function poolFor(responder: Responder) {
  const client = new MockClient(responder);
  const pool: AdminTransactionalPool = {
    query: client.query.bind(client),
    connect: async () => client,
  };
  return { pool, client };
}

const ageSpaceColumn = (table_name: string, overrides: Row = {}): Row => ({
  table_name,
  name: "ageSpace",
  type: "character varying",
  udt_name: "varchar",
  max_length: 8,
  ...overrides,
});

describe("age-space contract readiness", () => {
  it("passes when both assumed columns exist with the expected type", () => {
    expect(
      ageSpaceContractIssues([
        ageSpaceColumn("profiles"),
        ageSpaceColumn("circles"),
      ])
    ).toEqual([]);
  });

  it("fails closed when a column is missing or has the wrong shape", () => {
    expect(ageSpaceContractIssues([ageSpaceColumn("profiles")])).toEqual([
      expect.stringContaining("circles.ageSpace: missing column"),
    ]);
    expect(
      ageSpaceContractIssues([
        ageSpaceColumn("profiles", { type: "integer", udt_name: "int4" }),
        ageSpaceColumn("circles", { max_length: 64 }),
      ])
    ).toHaveLength(2);
  });

  it("recognises only the documented optional CHECK constraint names", () => {
    expect(isAgeSpaceConstraint("profiles", "profiles_age_space_check")).toBe(
      true
    );
    expect(isAgeSpaceConstraint("circles", "circles_age_space_check")).toBe(
      true
    );
    expect(isAgeSpaceConstraint("circles", "profiles_age_space_check")).toBe(
      false
    );
    expect(isAgeSpaceConstraint("posts", "anything")).toBe(false);
  });
});

describe("read-scope guard", () => {
  const run = (rows: Row[]) => async () => rows;

  it.each(["circle", "post", "stream", "case"] as const)(
    "allows an established %s space",
    async resource => {
      await expect(
        assertReadScopeAgeSpace(
          { resource, resourceId: 1 },
          run([{ allowed: true }])
        )
      ).resolves.toBeUndefined();
    }
  );

  it.each([false, null, undefined, "true", 1])(
    "denies a target the database does not clearly allow (%j)",
    async allowed => {
      for (const resource of ["circle", "post", "stream", "case"] as const) {
        await expect(
          assertReadScopeAgeSpace(
            { resource, resourceId: 1 },
            run([{ allowed }])
          )
        ).rejects.toMatchObject({ status: 403 });
      }
    }
  );

  it("leaves a missing target to the existing authority checks", async () => {
    await expect(
      assertReadScopeAgeSpace({ resource: "post", resourceId: 9 }, run([]))
    ).resolves.toBeUndefined();
  });

  it("builds every guard from the shared space pieces", async () => {
    const seen: string[] = [];
    for (const resource of ["circle", "post", "stream", "case"] as const)
      await assertReadScopeAgeSpace({ resource, resourceId: 1 }, async sql => {
        seen.push(sql);
        return [{ allowed: true }];
      });
    for (const sql of seen) expect(sql).toContain("IN ('teen','adult')");
  });
});

describe("native-action guard", () => {
  const rows = (value: Row[]) => async () => value;
  const allow = rows([{ allowed: true }]);
  const deny = rows([{ allowed: false }]);

  it.each([
    [{ type: "profile.correct", userId: 1 }],
    [{ type: "circle", circleId: 1 }],
    [{ type: "membership", circleId: 1, userId: 2 }],
    [{ type: "moderation", circleId: 1, caseId: 3 }],
    [{ type: "stream", streamId: 1 }],
  ] as const)("allows or denies %j by the database verdict", async input => {
    await expect(
      assertNativeActionAgeSpace(input, allow)
    ).resolves.toBeUndefined();
    await expect(assertNativeActionAgeSpace(input, deny)).rejects.toMatchObject(
      { status: 403 }
    );
    await expect(
      assertNativeActionAgeSpace(input, rows([{ allowed: null }]))
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      assertNativeActionAgeSpace(input, rows([]))
    ).resolves.toBeUndefined();
  });

  it("checks a pinned post's author against the circle only after the circle is allowed", async () => {
    const calls: string[] = [];
    const responses: Row[][] = [[{ allowed: true }], [{ allowed: false }]];
    await expect(
      assertNativeActionAgeSpace(
        { type: "circle", circleId: 1, pinnedPostId: 5 },
        async sql => {
          calls.push(sql);
          return responses.shift() ?? [];
        }
      )
    ).rejects.toMatchObject({ status: 403 });
    expect(calls).toHaveLength(2);
    expect(calls[1]).toContain("age-space-guard:pin");

    const denied: string[] = [];
    await expect(
      assertNativeActionAgeSpace(
        { type: "circle", circleId: 1, pinnedPostId: 5 },
        async sql => {
          denied.push(sql);
          return [{ allowed: false }];
        }
      )
    ).rejects.toMatchObject({ status: 403 });
    expect(denied).toHaveLength(1);
  });
});

describe("executeNativeAction age-space enforcement", () => {
  const requestId = "7f5c944b-4681-4ec5-b6d2-2b30f5c7c260";
  const approve = {
    type: "membership.approve",
    circleId: "7",
    userId: "42",
    note: "Approve the pending member",
  };

  function nativePool(guardRow: Row[]) {
    return poolFor(sql => {
      if (sql.startsWith("SELECT o.id::text"))
        return [{ id: actor.operatorId }];
      if (sql.includes("FROM circles_admin.audit")) return [];
      if (sql.includes("age-space-guard:membership")) return guardRow;
      if (sql.includes("native_membership_approve")) return [{}];
      return [];
    });
  }

  beforeEach(() => vi.stubEnv("MANUS_PROJECT_ID", "current-admin-app"));
  afterEach(() => vi.unstubAllEnvs());

  it("never calls the native operation for a cross-space or unknown-space member", async () => {
    for (const row of [{ allowed: false }, { allowed: null }]) {
      const { pool, client } = nativePool([row]);
      await expect(
        executeNativeAction(pool, actor, approve, requestId)
      ).rejects.toMatchObject({ status: 403 });
      expect(
        client.calls.some(call =>
          call.sql.includes("native_membership_approve")
        )
      ).toBe(false);
      expect(client.calls.some(call => call.sql === "COMMIT")).toBe(false);
      expect(client.calls.some(call => call.sql === "ROLLBACK")).toBe(true);
    }
  });

  it("calls the native operation when member and circle share a known space", async () => {
    const { pool, client } = nativePool([{ allowed: true }]);
    await expect(
      executeNativeAction(pool, actor, approve, requestId)
    ).resolves.toMatchObject({ sourceApplied: true });
    expect(
      client.calls.some(call => call.sql.includes("native_membership_approve"))
    ).toBe(true);
  });

  it.each([
    [
      "profile.correct",
      {
        type: "profile.correct",
        id: "42",
        value: { name: "N", handle: "@nn", bio: "b" },
        note: "Correct a typo",
      },
      "native_profile_correct",
      "age-space-guard:profile",
    ],
    [
      "membership.role",
      {
        type: "membership.role",
        circleId: "7",
        userId: "42",
        value: "moderator",
        note: "Promote member",
      },
      "native_membership_role",
      "age-space-guard:membership",
    ],
    [
      "membership.remove",
      {
        type: "membership.remove",
        circleId: "7",
        userId: "42",
        note: "Remove member",
      },
      "native_membership_remove",
      "age-space-guard:membership",
    ],
    [
      "moderation.resolve",
      {
        type: "moderation.resolve",
        circleId: "7",
        id: "3",
        value: "remove",
        note: "Removing violating post",
      },
      "native_moderation_resolve",
      "age-space-guard:moderation",
    ],
    [
      "stream.forceEnd",
      { type: "stream.forceEnd", id: "5", note: "Force end stream" },
      "native_stream_force_end",
      "age-space-guard:stream",
    ],
    [
      "circle.home",
      {
        type: "circle.home",
        circleId: "7",
        value: { welcomeMessage: "Hi", rules: [] },
        note: "Update welcome",
      },
      "native_circle_home",
      "age-space-guard:circle-action",
    ],
  ])(
    "blocks %s before any source effect when the space is unknown",
    async (_name, body, nativeName, marker) => {
      const { pool, client } = poolFor(sql => {
        if (sql.startsWith("SELECT o.id::text"))
          return [{ id: actor.operatorId }];
        if (sql.includes("FROM circles_admin.audit")) return [];
        if (sql.includes(marker)) return [{ allowed: false }];
        return [{}];
      });
      await expect(
        executeNativeAction(pool, actor, body, requestId)
      ).rejects.toMatchObject({ status: 403 });
      expect(client.calls.some(call => call.sql.includes(nativeName))).toBe(
        false
      );
    }
  );
});

describe("directory reads filter unknown, under-16 and mismatched subjects", () => {
  beforeEach(() => {
    vi.stubEnv("MANUS_PROJECT_ID", "current-admin-app");
    capabilityMocks.nativeCapabilityIssues.mockResolvedValue([]);
  });
  afterEach(() => vi.unstubAllEnvs());

  function sourceReady(sql: string, values?: readonly unknown[]): Row[] | null {
    if (sql.includes("p.provolatile"))
      return [
        {
          proname: "scoped_read_allowed",
          argtypes: "uuid, text, text, text, text, integer, text",
          prokind: "f",
          prosecdef: true,
          provolatile: "v",
          function_owner: "postgres",
          schema_owner: "postgres",
          function_config: [
            "search_path=pg_catalog, circles_admin, circles_app",
          ],
          runtime_execute: true,
          public_execute: false,
          anon_execute: false,
          authenticated_execute: false,
          service_role_execute: false,
          named_execute_grantees: ["circles_admin_runtime"],
        },
      ];
    if (sql.includes("SELECT now() AS checked_at"))
      return [{ checked_at: new Date("2026-11-19T10:00:00.000Z") }];
    if (sql.includes("c.relrowsecurity AS rls_enabled"))
      return MOBILE_SCHEMA.tables.map(t => ({
        table_name: t.table_name,
        rls_enabled: t.rls_enabled,
        rls_forced: t.rls_forced,
      }));
    if (sql.includes("a.attname AS name"))
      return [
        ...MOBILE_SCHEMA.tables.flatMap(t =>
          t.columns.map(c => ({
            table_name: t.table_name,
            name: c.name,
            type: c.type,
            default: c.default,
            identity: c.identity,
            nullable: c.nullable,
            udt_name: c.udt_name,
            udt_schema: c.udt_schema,
            max_length: c.maxLength,
          }))
        ),
        ageSpaceColumn("profiles"),
        ageSpaceColumn("circles"),
      ];
    if (sql.includes("con.conname AS constraint_name"))
      return MOBILE_SCHEMA.tables.flatMap(t =>
        t.constraints.map(c => ({
          table_name: t.table_name,
          constraint_name: c.constraint_name,
          constraint_type: c.constraint_type,
          validated: c.validated,
          definition: c.definition,
        }))
      );
    if (sql.includes("FROM pg_catalog.pg_policies"))
      return MOBILE_SCHEMA.tables.flatMap(t => t.policies.map(p => ({ ...p })));
    if (sql.includes("JOIN pg_catalog.pg_enum"))
      return MOBILE_SCHEMA.enums.map(e => ({ ...e }));
    if (sql.includes("pg_get_indexdef"))
      return MOBILE_SCHEMA.tables.flatMap(t =>
        ((t as typeof t & { indexes?: readonly Row[] }).indexes ?? []).map(
          i => ({ ...i })
        )
      );
    if (sql.includes("has_function_privilege"))
      return (values?.[0] as string[]).map(proname => ({
        proname,
        executable: true,
      }));
    return null;
  }

  function livePool(extra?: Responder) {
    return poolFor((sql, values) => {
      const source = sourceReady(sql, values);
      if (source) return source;
      if (sql.includes("FROM circles_admin.sessions s"))
        return [
          {
            operator_role: "owner",
            source_user_id: 1,
            source_user_role: "admin",
          },
        ];
      if (sql.includes("scoped_read_allowed")) return [{ allowed: true }];
      if (sql.includes("age-space-guard")) return [{ allowed: true }];
      return extra?.(sql, values) ?? [];
    });
  }

  const knownFilter = /"ageSpace" IN \('teen','adult'\)|"ageSpace" = /;

  it.each(["users", "profiles", "circles", "posts", "streams"])(
    "%s directory query and count require a known age space",
    async table => {
      const { pool, client } = livePool();
      await loadDataPage(pool, actor, { table, limit: "5" });
      const queries = client.calls
        .map(call => call.sql)
        .filter(
          sql =>
            /FROM circles_app\.(users|profiles|circles|posts|streams)\b/.test(
              sql
            ) && /LIMIT|count\(\*\)::int AS total/.test(sql)
        );
      const projections = queries.filter(
        sql => !sql.includes("pg_catalog") && !sql.includes("age-space-guard")
      );
      expect(projections.length).toBeGreaterThanOrEqual(2);
      for (const sql of projections) expect(sql).toMatch(knownFilter);
    }
  );

  it("public posts with no circle are only listed when the author space is known", async () => {
    const { pool, client } = livePool();
    await loadDataPage(pool, actor, { table: "posts", limit: "5" });
    const postQuery = client.calls.find(call =>
      call.sql.includes("FROM circles_app.posts p")
    );
    // The query embeds the shared post-space rule verbatim; the rule's
    // behaviour is proven against a real database in tests/integration.
    expect(postQuery?.sql).toContain(
      knownSpaceSql(postSpaceSql("p", "c", "ap"))
    );
  });

  it.each([
    ["memberships", { table: "memberships", scope: "7" }, "circle"],
    ["comments", { table: "comments", scope: "7" }, "post"],
    ["reports", { table: "reports", scope: "7" }, "post"],
    ["moderationCases", { table: "moderationCases", scope: "7" }, "circle"],
    ["moderationActions", { table: "moderationActions", scope: "7" }, "case"],
    ["liveChat", { table: "liveChat", scope: "7" }, "stream"],
    ["liveViewers", { table: "liveViewers", scope: "7" }, "stream"],
    ["reactions", { table: "reactions", scope: "7" }, "post"],
    ["bookmarks", { table: "bookmarks", scope: "7" }, "post"],
    ["posts", { table: "posts", scope: "7" }, "circle"],
    ["circles", { table: "circles", scope: "7" }, "circle"],
  ])(
    "%s: a scoped read is refused for an unknown-space parent",
    async (_name, query, kind) => {
      const { pool, client } = poolFor((sql, values) => {
        const source = sourceReady(sql, values);
        if (source) return source;
        if (sql.includes("FROM circles_admin.sessions s"))
          return [
            {
              operator_role: "owner",
              source_user_id: 1,
              source_user_role: "admin",
            },
          ];
        if (sql.includes("scoped_read_allowed")) return [{ allowed: true }];
        if (sql.includes(`age-space-guard:${kind}`))
          return [{ allowed: false }];
        return [];
      });
      await expect(loadDataPage(pool, actor, query)).rejects.toMatchObject({
        status: 403,
      });
      expect(
        client.calls.some(
          call =>
            !call.sql.includes("age-space-guard") &&
            /LIMIT \$|count\(\*\)::int AS total FROM circles_app/.test(
              call.sql
            ) &&
            !call.sql.includes("pg_catalog")
        )
      ).toBe(false);
    }
  );

  it("membership rows must share the circle's established space", async () => {
    const { pool, client } = livePool();
    await loadDataPage(pool, actor, {
      table: "memberships",
      scope: "7",
      limit: "5",
    });
    const sql = client.calls
      .map(call => call.sql)
      .find(
        text =>
          text.includes("circles_app.memberships m") && text.includes("LIMIT $")
      );
    expect(sql).toContain(sameSpaceSql('p."ageSpace"', 'mc."ageSpace"'));
  });

  it.each([
    ["comments", "FROM circles_app.comments c"],
    ["reports", "FROM circles_app.reports r"],
    ["liveChat", 'FROM circles_app."liveChat" lc'],
    ["reactions", "FROM circles_app.reactions r"],
    ["bookmarks", "FROM circles_app.bookmarks b"],
    ["liveViewers", 'FROM circles_app."liveViewers" lv'],
  ])(
    "%s: queries are bound to a parent post or stream with a known space",
    async (table, from) => {
      const { pool, client } = livePool();
      await loadDataPage(pool, actor, { table, scope: "7", limit: "5" });
      const sql = client.calls
        .map(call => call.sql)
        .find(text => text.includes(from));
      expect(sql).toMatch(/END IN \('teen','adult'\)/);
    }
  );

  it("never selects protected identity columns to implement the filters", async () => {
    // The runtime role has no SELECT on these columns (see parity-capabilities).
    const protectedColumns = [
      '"reporterId"',
      '"followerId"',
      '"followingId"',
      '"subjectUserId"',
      'cm."authorId"',
      'c."authorId"',
      'r."userId"',
      'b."userId"',
      'lv."userId"',
      'lc."userId"',
    ];
    for (const query of [
      { table: "posts" },
      { table: "circles" },
      { table: "streams" },
      { table: "comments", scope: "7" },
      { table: "reports", scope: "7" },
      { table: "moderationCases", scope: "7" },
      { table: "liveChat", scope: "7" },
      { table: "reactions", scope: "7" },
      { table: "bookmarks", scope: "7" },
      { table: "liveViewers", scope: "7" },
      { table: "follows" },
    ]) {
      const { pool, client } = livePool();
      await loadDataPage(pool, actor, query);
      for (const call of client.calls) {
        if (call.sql.includes("pg_catalog")) continue;
        for (const column of protectedColumns) {
          // follows/reactions legitimately name some columns only in aggregates
          if (query.table === "follows" && column.includes("follow")) continue;
          expect(call.sql, `${query.table} uses ${column}`).not.toContain(
            column
          );
        }
      }
    }
  });

  it("makes live reads unavailable until the assumed columns exist in the source", async () => {
    const { pool } = poolFor((sql, values) => {
      const source = sourceReady(sql, values);
      if (source && sql.includes("a.attname AS name"))
        return source.filter(row => row.name !== "ageSpace");
      if (source) return source;
      return [];
    });
    await expect(
      loadDataPage(pool, actor, { table: "users", limit: "5" })
    ).rejects.toMatchObject({ status: 503 });
  });
});
