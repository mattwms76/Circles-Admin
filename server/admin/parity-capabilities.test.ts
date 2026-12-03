import { describe, expect, it } from "vitest";
import { MOBILE_SCHEMA } from "../../shared/parity";
import { nativeCapabilityIssues } from "./parity-capabilities";
import type { AdminQueryClient, QueryResult } from "./types";

type Row = Record<string, unknown>;

type Metadata = {
  functions: Row[];
  executorOwnedFunctions: Row[];
  role: Row;
  roleEdges: Row[];
  relations: Row[];
  policies: Row[];
  runtimeRole: Row[];
  runtimeEdges: Row[];
  initialOwner: Row[];
};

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

class MockCatalogClient implements AdminQueryClient {
  readonly calls: Array<{
    sql: string;
    values: readonly unknown[] | undefined;
  }> = [];

  constructor(private readonly metadata: Metadata) {}

  async query<R extends Record<string, unknown> = Row>(
    sql: string,
    values?: readonly unknown[]
  ): Promise<QueryResult<R>> {
    this.calls.push({ sql, values });
    if (sql.includes("runtime.rolcanlogin AS runtime_can_login")) {
      return { rows: this.metadata.runtimeRole as R[] };
    }
    if (sql.includes("JOIN pg_catalog.pg_roles AS runtime ON runtime.oid")) {
      return { rows: this.metadata.runtimeEdges as R[] };
    }
    if (sql.includes("p.proname = $1")) {
      return { rows: this.metadata.initialOwner as R[] };
    }
    if (sql.includes("owner.rolname = $1")) {
      return { rows: this.metadata.executorOwnedFunctions as R[] };
    }
    if (sql.includes("oidvectortypes(p.proargtypes)")) {
      return { rows: this.metadata.functions as R[] };
    }
    if (sql.includes("executor.rolcanlogin")) {
      return { rows: [this.metadata.role] as R[] };
    }
    if (sql.includes("WITH RECURSIVE incoming")) {
      return { rows: this.metadata.roleEdges as R[] };
    }
    if (sql.includes("a.attname AS column_name")) {
      return { rows: this.metadata.relations as R[] };
    }
    if (sql.includes("FROM pg_catalog.pg_policy")) {
      return { rows: this.metadata.policies as R[] };
    }
    throw new Error("unexpected catalog inspection");
  }
}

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

function acceptedMetadata(): Metadata {
  return {
    functions: functionContracts.map(([proname, argtypes], index) => ({
      proname,
      argtypes,
      prokind: "f",
      prosecdef: true,
      owner_name: "circles_admin_native_executor",
      function_config: ["search_path=pg_catalog, circles_admin, circles_app"],
      runtime_execute: index >= 2,
      public_execute: false,
      named_execute_grantees: index >= 2 ? ["circles_admin_runtime"] : [],
    })),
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

const REMOVAL_HOLD_CONTRACTS = [
  ["native_post_restore", "uuid, text, text, text, uuid, text, text, integer"],
  ["native_post_removal_hold", "integer"],
] as const;

function holdRelationRow(
  table_name: string,
  column_name: string,
  grants: { select?: boolean; insert?: boolean; delete?: boolean }
): Row {
  return {
    schema_name: "circles_app",
    table_name,
    column_name,
    rls_enabled: true,
    rls_forced: true,
    runtime_table_select: false,
    runtime_table_insert: false,
    runtime_table_update: false,
    runtime_table_delete: false,
    runtime_table_truncate: false,
    runtime_column_select: false,
    runtime_column_insert: false,
    runtime_column_update: false,
    executor_table_select: grants.select === true,
    executor_table_insert: grants.insert === true,
    executor_table_update: false,
    executor_table_delete: grants.delete === true,
    executor_table_truncate: false,
    executor_column_select: grants.select === true,
    executor_column_insert: grants.insert === true,
    executor_column_update: false,
  };
}

function withRemovalHold(
  metadata: Metadata,
  options: { routines?: readonly string[]; grants?: boolean } = {}
): Metadata {
  const routines = options.routines ?? REMOVAL_HOLD_CONTRACTS.map(([n]) => n);
  for (const [proname, argtypes] of REMOVAL_HOLD_CONTRACTS) {
    if (!routines.includes(proname)) continue;
    metadata.functions.push({
      proname,
      argtypes,
      prokind: "f",
      prosecdef: true,
      owner_name: "circles_admin_native_executor",
      function_config: ["search_path=pg_catalog, circles_admin, circles_app"],
      runtime_execute: true,
      public_execute: false,
      named_execute_grantees: ["circles_admin_runtime"],
    });
    metadata.executorOwnedFunctions.push({
      schema_name: "circles_admin",
      proname,
      argtypes,
    });
  }
  const grants = options.grants ?? true;
  for (const column of ["id", "targetType", "targetId", "source", "purgedAt"]) {
    metadata.relations.push(
      holdRelationRow("contentTakedowns", column, {
        select: grants,
        insert: grants,
        delete: grants,
      })
    );
  }
  for (const column of ["id", "caseId", "status"]) {
    metadata.relations.push(
      holdRelationRow("moderationAppeals", column, { select: grants })
    );
  }
  return metadata;
}

describe("native capability catalogue readiness", () => {
  it("accepts the complete sealed-role, function, privilege, and lock policy metadata", async () => {
    const client = new MockCatalogClient(acceptedMetadata());

    await expect(nativeCapabilityIssues(client)).resolves.toEqual([]);
    expect(client.calls).toHaveLength(9);
    for (const call of client.calls) {
      expect(call.sql).toContain("pg_catalog");
      expect(call.sql).toMatch(/LIMIT\s+\d+/);
      expect(call.sql).not.toMatch(
        /^\s*(?:INSERT|UPDATE|DELETE|TRUNCATE|CREATE|ALTER)\b/i
      );
      expect(call.sql).not.toMatch(
        /\b(?:FROM|JOIN)\s+circles_(?:app|admin)\./i
      );
    }
  });

  it("rejects runtime private-read drift while retaining only reviewed aggregate inputs", async () => {
    const tableSelectRelations = [
      "circles_app.conversations",
      "circles_app.conversationParticipants",
      "circles_app.activityPreferences",
      "circles_app.activityCirclePreferences",
      "circles_app.activityItems",
      "circles_app.socialUploads",
    ];
    for (const relation of tableSelectRelations) {
      const metadata = acceptedMetadata();
      for (const row of metadata.relations) {
        if (`${row.schema_name}.${row.table_name}` === relation) {
          row.runtime_table_select = true;
        }
      }
      await expect(
        nativeCapabilityIssues(new MockCatalogClient(metadata))
      ).resolves.toContain(
        `Private read boundary: ${relation} has a runtime table SELECT grant`
      );
    }

    const rawColumns = [
      ["circles_app.activityItems", "id"],
      ["circles_app.activityItems", "recipientId"],
      ["circles_app.activityItems", "actorId"],
      ["circles_app.activityItems", "sourceId"],
      ["circles_app.activityItems", "circleId"],
      ["circles_app.activityItems", "postId"],
      ["circles_app.activityItems", "createdAt"],
      ["circles_app.socialUploads", "id"],
      ["circles_app.socialUploads", "userId"],
      ["circles_app.socialUploads", "storageKey"],
      ["circles_app.socialUploads", "url"],
      ["circles_app.socialUploads", "createdAt"],
    ] as const;
    for (const [relation, column] of rawColumns) {
      const metadata = acceptedMetadata();
      const row = metadata.relations.find(
        item =>
          `${item.schema_name}.${item.table_name}` === relation &&
          item.column_name === column
      );
      expect(row).toBeDefined();
      row!.runtime_column_select = true;
      await expect(
        nativeCapabilityIssues(new MockCatalogClient(metadata))
      ).resolves.toContain(
        `Private read boundary: ${relation}.${column} has an unapproved runtime SELECT grant`
      );
    }

    const allowed = acceptedMetadata();
    for (const [relation, column] of [
      ["circles_app.activityItems", "kind"],
      ["circles_app.activityItems", "readAt"],
      ["circles_app.socialUploads", "mimeType"],
      ["circles_app.socialUploads", "bytes"],
      ["circles_app.socialUploads", "claimedAt"],
    ]) {
      const row = allowed.relations.find(
        item =>
          `${item.schema_name}.${item.table_name}` === relation &&
          item.column_name === column
      );
      expect(row).toBeDefined();
      row!.runtime_column_select = true;
    }
    await expect(
      nativeCapabilityIssues(new MockCatalogClient(allowed))
    ).resolves.toEqual([]);
  });

  it("allows only the force-end lease create-or-lock executor grants", async () => {
    const missingInsert = acceptedMetadata();
    const hostIdInsert = missingInsert.relations.find(
      row =>
        row.schema_name === "circles_app" &&
        row.table_name === "activeHostLeases" &&
        row.column_name === "hostId"
    );
    expect(hostIdInsert).toBeDefined();
    hostIdInsert!.executor_column_insert = false;
    await expect(
      nativeCapabilityIssues(new MockCatalogClient(missingInsert))
    ).resolves.toContain(
      "circles_app.activeHostLeases.hostId: executor lacks required INSERT privilege"
    );

    const missingHostUpdate = acceptedMetadata();
    const hostIdUpdate = missingHostUpdate.relations.find(
      row =>
        row.schema_name === "circles_app" &&
        row.table_name === "activeHostLeases" &&
        row.column_name === "hostId"
    );
    expect(hostIdUpdate).toBeDefined();
    hostIdUpdate!.executor_column_update = false;
    await expect(
      nativeCapabilityIssues(new MockCatalogClient(missingHostUpdate))
    ).resolves.toContain(
      "circles_app.activeHostLeases.hostId: executor lacks required UPDATE privilege"
    );

    const broadTableInsert = acceptedMetadata();
    for (const row of broadTableInsert.relations) {
      if (
        row.schema_name === "circles_app" &&
        row.table_name === "activeHostLeases"
      ) {
        row.executor_table_insert = true;
      }
    }
    await expect(
      nativeCapabilityIssues(new MockCatalogClient(broadTableInsert))
    ).resolves.toContain(
      "circles_app.activeHostLeases.hostId: executor has an unapproved INSERT privilege"
    );

    const unapprovedColumnInsert = acceptedMetadata();
    const streamIdInsert = unapprovedColumnInsert.relations.find(
      row =>
        row.schema_name === "circles_app" &&
        row.table_name === "activeHostLeases" &&
        row.column_name === "streamId"
    );
    expect(streamIdInsert).toBeDefined();
    streamIdInsert!.executor_column_insert = true;
    await expect(
      nativeCapabilityIssues(new MockCatalogClient(unapprovedColumnInsert))
    ).resolves.toContain(
      "circles_app.activeHostLeases.streamId: executor has an unapproved INSERT privilege"
    );
  });

  it("rejects a same-name native operation without the exact oidvectortypes signature", async () => {
    const metadata = acceptedMetadata();
    metadata.functions[2] = {
      ...metadata.functions[2],
      argtypes: "uuid, text, text, integer",
    };

    await expect(
      nativeCapabilityIssues(new MockCatalogClient(metadata))
    ).resolves.toContain(
      "native_profile_correct: required signature is missing or overloaded"
    );
  });

  it("rejects an executor role with unsafe attributes", async () => {
    const metadata = acceptedMetadata();
    metadata.role.executor_can_login = true;
    metadata.role.executor_can_create_role = true;
    metadata.role.executor_bypasses_rls = true;

    await expect(
      nativeCapabilityIssues(new MockCatalogClient(metadata))
    ).resolves.toEqual(
      expect.arrayContaining([
        "Native executor must be NOLOGIN",
        "Native executor must be NOCREATEROLE",
        "Native executor must be NOBYPASSRLS",
      ])
    );
  });

  it("surfaces runtime boundary drift through authenticated native capability readiness", async () => {
    const metadata = acceptedMetadata();
    metadata.runtimeRole[0]!.runtime_can_create_database = true;

    await expect(
      nativeCapabilityIssues(new MockCatalogClient(metadata))
    ).resolves.toContain("Admin runtime must be NOCREATEDB");
  });

  it("rejects a runtime identity that can SET or join the executor role", async () => {
    const metadata = acceptedMetadata();
    metadata.role.runtime_can_set_executor = true;
    metadata.role.runtime_is_executor_member = true;

    await expect(
      nativeCapabilityIssues(new MockCatalogClient(metadata))
    ).resolves.toEqual(
      expect.arrayContaining([
        "Admin runtime may not SET the native executor role",
        "Admin runtime may not be a native executor member",
      ])
    );
  });

  it("rejects a creator edge that retains SET or INHERIT capability", async () => {
    const metadata = acceptedMetadata();
    metadata.roleEdges[0] = {
      ...metadata.roleEdges[0],
      set_option: true,
    };

    await expect(
      nativeCapabilityIssues(new MockCatalogClient(metadata))
    ).resolves.toContain(
      "Native executor has an unapproved incoming membership edge"
    );
  });

  it("rejects unexpected named EXECUTE grantees and executor-owned helpers", async () => {
    const metadata = acceptedMetadata();
    metadata.functions[2] = {
      ...metadata.functions[2],
      named_execute_grantees: ["circles_admin_runtime", "stale_sql_role"],
    };
    metadata.executorOwnedFunctions.push({
      proname: "native_stale_public_helper",
      argtypes: "",
    });

    await expect(
      nativeCapabilityIssues(new MockCatalogClient(metadata))
    ).resolves.toEqual(
      expect.arrayContaining([
        "native_profile_correct: named EXECUTE grantees differ from the reviewed contract",
        "Native executor owns an unexpected callable helper",
      ])
    );
  });

  it("rejects a same-name executor-owned helper in a foreign schema", async () => {
    const metadata = acceptedMetadata();
    metadata.executorOwnedFunctions.push({
      schema_name: "public",
      proname: "native_circle_home",
      argtypes:
        "uuid, text, text, text, uuid, text, text, integer, text, jsonb",
    });
    await expect(
      nativeCapabilityIssues(new MockCatalogClient(metadata))
    ).resolves.toContain("Native executor owns an unexpected callable helper");
  });

  it("treats the removal-hold routines as optional until they are installed", async () => {
    await expect(
      nativeCapabilityIssues(
        new MockCatalogClient(
          withRemovalHold(acceptedMetadata(), {
            routines: [],
            grants: false,
          })
        )
      )
    ).resolves.toEqual([]);
  });

  it("accepts the complete removal hold with its executor table access", async () => {
    await expect(
      nativeCapabilityIssues(
        new MockCatalogClient(withRemovalHold(acceptedMetadata()))
      )
    ).resolves.toEqual([]);
  });

  it("rejects a partly installed removal hold", async () => {
    await expect(
      nativeCapabilityIssues(
        new MockCatalogClient(
          withRemovalHold(acceptedMetadata(), {
            routines: ["native_post_restore"],
          })
        )
      )
    ).resolves.toContain("Removal hold routines are only partly installed");
  });

  it("rejects removal-hold executor grants left behind without the routines", async () => {
    const issues = await nativeCapabilityIssues(
      new MockCatalogClient(
        withRemovalHold(acceptedMetadata(), { routines: [] })
      )
    );
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.join("\n")).toContain("contentTakedowns");
  });

  it("rejects a removal-hold routine not owned by the native executor", async () => {
    const metadata = withRemovalHold(acceptedMetadata());
    const restore = metadata.functions.find(
      row => row.proname === "native_post_restore"
    )!;
    restore.owner_name = "postgres";
    await expect(
      nativeCapabilityIssues(new MockCatalogClient(metadata))
    ).resolves.toContain(
      "native_post_restore: owner is not the native executor"
    );
  });

  it("redacts database failures behind a fixed safe issue", async () => {
    const client: AdminQueryClient = {
      async query() {
        throw new Error("password=do-not-leak host=private.example.test");
      },
    };

    await expect(nativeCapabilityIssues(client)).resolves.toEqual([
      "Native capability metadata inspection is unavailable",
    ]);
  });
});
