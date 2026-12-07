// Author: Grok
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { MOBILE_SCHEMA } from "../../shared/parity";
import { executeNativeAction } from "./parity-service";
import { NATIVE_COHORT_CONTRACTS, variant } from "./parity-capability-cohorts";
import { nativeCapabilityIssues } from "./parity-capabilities";
import { AdminServiceError } from "./service";
import type {
  AdminIdentity,
  AdminTransactionalPool,
  AdminTransactionClient,
  QueryResult,
} from "./types";

type Row = Record<string, unknown>;

const OWN_APP_ID = "native-app-binding-unit";
const actor: AdminIdentity = {
  id: "17",
  operatorId: "52c7c3e4-1b50-4b15-9cc7-9d55b1db4b7b",
  name: "Native Binding Operator",
  email: "native-binding@example.invalid",
  role: "admin",
  openId: "native-app-binding-operator",
  isPlatformAdmin: true,
  sessionFingerprint: "a".repeat(64),
  expiresAt: new Date("2030-01-01T00:00:00.000Z"),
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
    pool: {
      query: async () => {
        throw new Error("Native readiness must use the transaction client");
      },
      connect: async () => client,
    },
    client,
  };
}

// Reuse the complete accepted catalog contract from parity-capabilities.test.ts,
// rather than mocking the production readiness guard or native-capability check.
const functionContracts = [
  ["native_require_actor", "uuid, text, text, text"],
  [
    "native_append_audit",
    "uuid, text, text, integer, uuid, text, text, text, text, text, jsonb",
  ],
  [
    "native_profile_correct",
    "uuid, text, text, text, uuid, text, text, integer, text, text, text",
  ],
  [
    "native_circle_home",
    "uuid, text, text, text, uuid, text, text, integer, text, jsonb",
  ],
  [
    "native_circle_pin",
    "uuid, text, text, text, uuid, text, text, integer, integer",
  ],
  [
    "native_membership_approve",
    "uuid, text, text, text, uuid, text, text, integer, integer",
  ],
  [
    "native_membership_role",
    "uuid, text, text, text, uuid, text, text, integer, integer, text",
  ],
  [
    "native_membership_remove",
    "uuid, text, text, text, uuid, text, text, integer, integer",
  ],
  [
    "native_moderation_resolve",
    "uuid, text, text, text, uuid, text, text, integer, integer, text",
  ],
  [
    "native_stream_force_end",
    "uuid, text, text, text, uuid, text, text, integer",
  ],
  ["native_circle_home_read", "uuid, text, text, text, integer"],
  ["native_assert_replay", "uuid, text, text, text, text, integer, integer"],
] as const;

const tableSelect = new Set([
  "circles_admin.operators",
  "circles_admin.sessions",
  "circles_app.users",
  "circles_app.profiles",
  "circles_app.circles",
  "circles_app.memberships",
  "circles_app.posts",
  "circles_app.activityPreferences",
  "circles_app.activityCirclePreferences",
  "circles_app.moderationCases",
  "circles_app.moderationActions",
  "circles_app.streams",
  "circles_app.activeHostLeases",
]);
const tableInsert = new Set([
  "circles_admin.audit",
  "circles_app.activityItems",
  "circles_app.moderationActions",
]);
const columnInsert = new Map<string, Set<string>>([
  ["circles_app.activeHostLeases", new Set(["hostId"])],
]);
const tableDelete = new Set([
  "circles_app.memberships",
  "circles_app.posts",
  "circles_app.liveSignals",
]);
const columnSelect = new Map<string, Set<string>>([
  ["circles_admin.audit", new Set(["actor_operator_id", "request_id"])],
  ["circles_app.activityItems", new Set(["recipientId", "kind", "sourceId"])],
  ["circles_app.liveSignals", new Set(["streamId"])],
  ["circles_app.reports", new Set<string>()],
]);
const columnUpdate = new Map<string, Set<string>>([
  ["circles_admin.operators", new Set(["last_active_at"])],
  ["circles_admin.sessions", new Set(["created_at"])],
  ["circles_app.users", new Set(["updatedAt"])],
  ["circles_app.profiles", new Set(["name", "handle", "bio", "updatedAt"])],
  [
    "circles_app.circles",
    new Set(["welcomeMessage", "rules", "pinnedPostId", "updatedAt"]),
  ],
  ["circles_app.memberships", new Set(["role", "updatedAt"])],
  ["circles_app.moderationCases", new Set(["status", "resolvedAt"])],
  ["circles_app.streams", new Set(["status", "endedAt"])],
  [
    "circles_app.activeHostLeases",
    new Set(["hostId", "streamId", "lastHeartbeatAt"]),
  ],
]);

function relationRows(): Row[] {
  const columns: Record<string, string[]> = {
    ...Object.fromEntries(
      MOBILE_SCHEMA.tables.map(table => [
        `circles_app.${table.table_name}`,
        table.columns.map(column => String(column.name)),
      ])
    ),
    "circles_admin.audit": ["actor_operator_id", "request_id", "note"],
    "circles_admin.operators": ["id", "last_active_at"],
    "circles_admin.sessions": [
      "id",
      "operator_id",
      "fingerprint",
      "expires_at",
      "created_at",
    ],
  };
  return Object.entries(columns).flatMap(([relation, names]) => {
    const [schema_name, table_name] = relation.split(".");
    return names.map(column_name => ({
      schema_name,
      table_name,
      column_name,
      rls_enabled:
        relation === "circles_app.users" ||
        relation === "circles_admin.operators" ||
        relation === "circles_admin.sessions",
      rls_forced:
        (relation === "circles_app.users" &&
          MOBILE_SCHEMA.tables.find(table => table.table_name === "users")!
            .rls_forced) ||
        relation === "circles_admin.operators" ||
        relation === "circles_admin.sessions",
      runtime_table_select: false,
      runtime_table_insert: false,
      runtime_table_update: false,
      runtime_table_delete: false,
      runtime_table_truncate: false,
      runtime_column_select: false,
      runtime_column_insert: false,
      runtime_column_update: false,
      executor_table_select: tableSelect.has(relation),
      executor_table_insert: tableInsert.has(relation),
      executor_table_update: false,
      executor_table_delete: tableDelete.has(relation),
      executor_table_truncate: false,
      executor_column_select:
        tableSelect.has(relation) ||
        columnSelect.get(relation)?.has(column_name),
      executor_column_insert:
        tableInsert.has(relation) ||
        columnInsert.get(relation)?.has(column_name),
      executor_column_update: columnUpdate.get(relation)?.has(column_name),
    }));
  });
}

function acceptedMetadata() {
  return {
    functions: functionContracts.map(([proname, argtypes], index) => {
      const expected = variant(proname, "app-binding004")!;
      return {
        proname,
        argtypes,
        prokind: "f",
        prosecdef: true,
        owner_name: "circles_admin_native_executor",
        function_config: ["search_path=pg_catalog, circles_admin, circles_app"],
        runtime_execute: index >= 2,
        public_execute: false,
        named_execute_grantees: index >= 2 ? ["circles_admin_runtime"] : [],
        argument_names: expected.argumentNames,
        owner_execute: true,
        execute_grantor_drift: false,
        body_sha256: expected.bodySha256,
        definition_sha256: expected.definitionSha256,
        return_type: expected.returnType,
        language_name: expected.language,
        provolatile: expected.volatility,
        pronargdefaults: 0,
        proisstrict: false,
        proleakproof: false,
        proparallel: "u",
        proretset: proname === "native_require_actor",
      };
    }),
    executorOwnedFunctions: functionContracts.map(([proname, argtypes]) => ({
      schema_name: "circles_admin",
      proname,
      argtypes,
    })),
    role: {
      executor_can_login: false,
      executor_is_superuser: false,
      executor_can_create_role: false,
      executor_bypasses_rls: false,
      executor_inherits: false,
      runtime_exists: true,
      runtime_can_set_executor: false,
      runtime_is_executor_member: false,
      admin_schema_owner: "postgres",
    },
    roleEdges: [
      {
        direction: "incoming",
        depth: 1,
        member_name: "postgres",
        role_name: "circles_admin_native_executor",
        admin_option: true,
        inherit_option: false,
        set_option: false,
      },
    ],
    relations: relationRows(),
    policies: [
      {
        schema_name: "circles_admin",
        table_name: "sessions",
        policy_name: "circles_admin_sessions_provider_allowed",
        polpermissive: false,
        polcmd: "r",
        qual: "circles_admin.supabase_session_allowed((fingerprint)::text)",
        with_check: null,
        policy_roles: [
          "circles_admin_native_executor",
          "circles_admin_runtime",
        ],
      },
      {
        schema_name: "circles_app",
        table_name: "users",
        policy_name: "circles_admin_native_users_lock_only",
        polpermissive: false,
        polcmd: "w",
        qual: "true",
        with_check: "false",
        policy_roles: ["circles_admin_native_executor"],
      },
      {
        schema_name: "circles_admin",
        table_name: "operators",
        policy_name: "circles_admin_native_operators_lock",
        polpermissive: false,
        polcmd: "w",
        qual: "(true)",
        with_check: "(false)",
        policy_roles: ["circles_admin_native_executor"],
      },
      {
        schema_name: "circles_admin",
        table_name: "sessions",
        policy_name: "circles_admin_native_sessions_lock",
        polpermissive: false,
        polcmd: "w",
        qual: "true",
        with_check: "false",
        policy_roles: ["circles_admin_native_executor"],
      },
    ],
    runtimeRole: [
      {
        runtime_can_login: true,
        runtime_inherits: false,
        runtime_is_superuser: false,
        runtime_can_create_database: false,
        runtime_can_create_role: false,
        runtime_replication: false,
        runtime_bypasses_rls: false,
        admin_schema_owner: "postgres",
      },
    ],
    runtimeEdges: [
      {
        direction: "incoming",
        depth: 1,
        member_name: "postgres",
        role_name: "circles_admin_runtime",
        admin_option: true,
        inherit_option: false,
        set_option: false,
      },
    ],
    initialOwner: [
      {
        proname: "provision_initial_owner",
        argtypes: "uuid, text, text, text",
        prosecdef: true,
        owner_name: "postgres",
        schema_owner_name: "postgres",
        function_config: ["search_path=pg_catalog, circles_admin, circles_app"],
        public_execute: false,
        anon_execute: false,
        authenticated_execute: false,
        service_role_execute: false,
        runtime_execute: false,
        executor_execute: false,
      },
    ],
  };
}

function readyThen(
  responder: (sql: string, values?: readonly unknown[]) => Row[]
): (sql: string, values?: readonly unknown[]) => Row[] {
  const metadata = acceptedMetadata();
  return (sql, values) => {
    // Match the old27 accepted fixture's sealed sequences/dependencies. Keep
    // these selectors ahead of generic pg_proc and operation responders.
    if (sql.includes("AS sequence_name")) {
      return ["activityItems_id_seq", "moderationActions_id_seq"].map(
        sequence_name => ({
          schema_name: "circles_app",
          sequence_name,
          executor_usage: true,
        })
      );
    }
    if (sql.includes("AS dependency_catalog"))
      throw new Error(
        "Unexpected current cohort catalog in old27 binding test"
      );
    if (sql.includes("AS trigger_name")) return [];
    if (
      sql.includes(
        "'supabase_session_allowed','reject_native_control_lock_mutation'"
      )
    ) {
      return Object.entries(NATIVE_COHORT_CONTRACTS.dependencies).map(
        ([proname, expected]) => ({
          proname,
          definition_sha256: expected.definitionSha256,
          owner_name: expected.owner,
          prosecdef: expected.securityDefiner,
          function_config: expected.config,
          acl: expected.acl,
          executor_execute: true,
        })
      );
    }
    if (sql.includes("AS current_hold")) return [{ current_hold: false }];
    if (sql.includes("AS body_sha256") && !sql.includes("oidvectortypes"))
      return metadata.functions;
    // Complete MOBILE_SCHEMA source rows and the scoped helper mirror
    // sourceContractResponder/scopedHelperRow in parity-service.test.ts.
    if (sql.includes("SELECT now() AS checked_at"))
      return [{ checked_at: new Date("2026-12-05T11:00:00.000Z") }];
    if (
      sql.includes("c.relrowsecurity AS rls_enabled") &&
      !sql.includes("a.attname AS column_name")
    ) {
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
        table.constraints.map(constraint => ({ ...constraint }))
      );
    }
    if (sql.includes("FROM pg_catalog.pg_policies")) {
      return MOBILE_SCHEMA.tables.flatMap(table =>
        table.policies.map(policy => ({ ...policy }))
      );
    }
    if (sql.includes("JOIN pg_catalog.pg_enum"))
      return MOBILE_SCHEMA.enums.map(item => ({ ...item }));
    if (sql.includes("pg_get_indexdef")) {
      return MOBILE_SCHEMA.tables.flatMap(table =>
        table.indexes.map(index => ({ ...index }))
      );
    }
    if (sql.includes("has_function_privilege(current_user")) {
      return metadata.functions.map(row => ({
        proname: row.proname,
        executable: row.runtime_execute,
      }));
    }
    if (sql.includes("p.provolatile") && !sql.includes("body_sha256")) {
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
    }
    if (sql.includes("to_regprocedure")) {
      return [
        Object.fromEntries(
          (values ?? []).map((identity, index) => [
            `f${index}`,
            metadata.functions.some(
              row =>
                identity === `circles_admin.${row.proname}(${row.argtypes})`
            )
              ? identity
              : null,
          ])
        ),
      ];
    }
    // Specific catalog selectors precede the operation responder: catalog
    // queries must never be satisfied by its generic native-operation rows.
    if (sql.includes("runtime.rolcanlogin AS runtime_can_login"))
      return metadata.runtimeRole;
    if (sql.includes("JOIN pg_catalog.pg_roles AS runtime ON runtime.oid"))
      return metadata.runtimeEdges;
    if (sql.includes("p.proname = $1")) return metadata.initialOwner;
    if (sql.includes("owner.rolname = $1"))
      return metadata.executorOwnedFunctions;
    if (sql.includes("oidvectortypes(p.proargtypes)"))
      return metadata.functions;
    if (sql.includes("executor.rolcanlogin")) return [metadata.role];
    if (sql.includes("WITH RECURSIVE incoming")) return metadata.roleEdges;
    if (sql.includes("a.attname AS column_name")) return metadata.relations;
    if (sql.includes("FROM pg_catalog.pg_policy")) return metadata.policies;
    if (sql.includes("pg_catalog"))
      throw new Error("Unexpected native-binding catalog inspection");
    return responder(sql, values);
  };
}

const actions = [
  {
    type: "profile.correct",
    id: "42",
    value: {
      name: "Bound Profile",
      handle: "@bound-profile",
      bio: "Bound profile correction",
    },
    note: "Bound profile correction",
    sqlName: "native_profile_correct",
  },
  {
    type: "circle.home",
    circleId: "7",
    value: { welcomeMessage: "Bound circle home", rules: ["Bound rule"] },
    note: "Bound circle home operation",
    sqlName: "native_circle_home",
  },
  {
    type: "circle.pin",
    circleId: "7",
    value: null,
    note: "Bound circle pin operation",
    sqlName: "native_circle_pin",
  },
  {
    type: "membership.approve",
    circleId: "7",
    userId: "42",
    note: "Bound membership approval",
    sqlName: "native_membership_approve",
  },
  {
    type: "membership.role",
    circleId: "7",
    userId: "42",
    value: "member",
    note: "Bound membership role update",
    sqlName: "native_membership_role",
  },
  {
    type: "membership.remove",
    circleId: "7",
    userId: "42",
    note: "Bound membership removal",
    sqlName: "native_membership_remove",
  },
  {
    type: "moderation.resolve",
    circleId: "7",
    id: "9",
    value: "keep",
    note: "Bound moderation resolution",
    sqlName: "native_moderation_resolve",
  },
  {
    type: "stream.forceEnd",
    id: "11",
    note: "Bound stream force end",
    sqlName: "native_stream_force_end",
  },
] as const;

function requestBody(action: (typeof actions)[number]) {
  const { sqlName: _sqlName, ...body } = action;
  return body;
}

function successfulNativeResponder(sql: string): Row[] {
  if (sql.includes("FROM circles_admin.operators o")) {
    return [{ id: actor.operatorId, role: actor.role }];
  }
  if (sql.includes("FROM circles_admin.audit")) return [];
  if (sql.includes("circles_admin.native_")) return [{}];
  return [];
}

beforeEach(() => {
  vi.stubEnv("CIRCLES_ADMIN_APP_ID", OWN_APP_ID);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("native application binding", () => {
  it("accepts the complete historical app-bound fixture through the exact verifier", async () => {
    const { client } = poolFor(readyThen(successfulNativeResponder));
    await expect(nativeCapabilityIssues(client)).resolves.toEqual([]);
  });

  it.each(actions)(
    "passes the server ENV app ID to $sqlName and never directly writes source rows",
    async action => {
      const { pool, client } = poolFor(readyThen(successfulNativeResponder));
      const requestId = "7f5c944b-4681-4ec5-b6d2-2b30f5c7c261";

      await expect(
        executeNativeAction(pool, actor, requestBody(action), requestId)
      ).resolves.toMatchObject({
        action: action.type,
        sourceApplied: true,
      });

      const precheck = client.calls.find(call =>
        call.sql.includes("FROM circles_admin.operators o")
      );
      expect(precheck?.sql).toContain("s.app_id = $4::text");
      expect(precheck?.values).toEqual([
        actor.operatorId,
        actor.openId,
        actor.sessionFingerprint,
        OWN_APP_ID,
      ]);
      const nativeCall = client.calls.find(call =>
        call.sql.includes(`circles_admin.${action.sqlName}(`)
      );
      expect(nativeCall?.values?.[3]).toBe(OWN_APP_ID);
      expect(nativeCall?.sql).toContain("$4::text");
      expect(
        client.calls.some(call =>
          /(?:INSERT|UPDATE|DELETE)\s+circles_app\./i.test(call.sql)
        )
      ).toBe(false);
      expect(client.released).toBe(true);
    }
  );

  it("rejects a foreign-app session before audit or any native routine call", async () => {
    const { pool, client } = poolFor(sql =>
      sql.includes("FROM circles_admin.operators o") ? [] : []
    );

    await expect(
      executeNativeAction(
        pool,
        actor,
        requestBody(actions[0]),
        "7f5c944b-4681-4ec5-b6d2-2b30f5c7c262"
      )
    ).rejects.toMatchObject({ status: 403 });

    const precheck = client.calls.find(call =>
      call.sql.includes("FROM circles_admin.operators o")
    );
    expect(precheck?.values?.[3]).toBe(OWN_APP_ID);
    expect(
      client.calls.some(call => call.sql.includes("FROM circles_admin.audit"))
    ).toBe(false);
    expect(
      client.calls.some(call => call.sql.includes("circles_admin.native_"))
    ).toBe(false);
    expect(client.calls).toContainEqual({ sql: "ROLLBACK", values: undefined });
  });

  it("passes the server ENV app ID to the sealed replay helper", async () => {
    const requestId = "7f5c944b-4681-4ec5-b6d2-2b30f5c7c263";
    const digest = createHash("sha256")
      .update(
        '{"id":"42","note":"Bound profile correction","type":"profile.correct","value":{"bio":"Bound profile correction","handle":"bound-profile","name":"Bound Profile"}}',
        "utf8"
      )
      .digest("hex");
    const { pool, client } = poolFor(
      readyThen(sql => {
        if (sql.includes("FROM circles_admin.operators o")) {
          return [{ id: actor.operatorId, role: actor.role }];
        }
        if (sql.includes("FROM circles_admin.audit")) {
          return [
            {
              actor_operator_id: actor.operatorId,
              request_id: requestId,
              action: "profile.correct",
              target_kind: "user",
              target_id: "42",
              request_digest: digest,
              note: actions[0].note,
            },
          ];
        }
        if (sql.includes("native_assert_replay")) return [{}];
        return [];
      })
    );

    await expect(
      executeNativeAction(pool, actor, requestBody(actions[0]), requestId)
    ).resolves.toMatchObject({ idempotent: true, sourceApplied: true });

    const replay = client.calls.find(call =>
      call.sql.includes("native_assert_replay")
    );
    expect(replay?.values).toEqual([
      actor.operatorId,
      actor.openId,
      actor.sessionFingerprint,
      OWN_APP_ID,
      "profile.correct",
      42,
      null,
    ]);
  });

  it("fails closed before connecting when the server has no application ID", async () => {
    vi.stubEnv("CIRCLES_ADMIN_APP_ID", "");
    const { pool, client } = poolFor(() => []);

    await expect(
      executeNativeAction(
        pool,
        actor,
        requestBody(actions[0]),
        "7f5c944b-4681-4ec5-b6d2-2b30f5c7c264"
      )
    ).rejects.toEqual(
      expect.objectContaining({
        status: 503,
        message: "Live source data is unavailable",
      })
    );
    expect(client.calls).toHaveLength(0);
  });

  it("maps a native forbidden response without exposing database error text", async () => {
    const { pool, client } = poolFor(
      readyThen(sql => {
        if (sql.includes("FROM circles_admin.operators o")) {
          return [{ id: actor.operatorId, role: actor.role }];
        }
        if (sql.includes("FROM circles_admin.audit")) return [];
        if (sql.includes("native_profile_correct")) {
          throw Object.assign(
            new Error(
              "NATIVE_FORBIDDEN app binding details must remain private"
            ),
            { code: "P0001" }
          );
        }
        return [];
      })
    );

    await expect(
      executeNativeAction(
        pool,
        actor,
        requestBody(actions[0]),
        "7f5c944b-4681-4ec5-b6d2-2b30f5c7c265"
      )
    ).rejects.toEqual(
      expect.objectContaining({
        status: 403,
        message: "Native operation is not authorized",
      } as Partial<AdminServiceError>)
    );
    expect(
      client.calls.some(call =>
        call.sql.startsWith("SELECT circles_admin.native_profile_correct(")
      )
    ).toBe(true);
    expect(client.calls.at(-1)?.sql).toBe("ROLLBACK");
    expect(client.released).toBe(true);
  });
});
