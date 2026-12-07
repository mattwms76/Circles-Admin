// Author: Grok
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { MOBILE_SCHEMA } from "../../shared/parity";
import { nativeCapabilityIssues } from "./parity-capabilities";
import { NATIVE_COHORT_CONTRACTS, variant } from "./parity-capability-cohorts";
import { executeNativeAction, sourceParityStatus } from "./parity-service";
import type {
  AdminIdentity,
  AdminQueryClient,
  AdminTransactionClient,
  AdminTransactionalPool,
  QueryResult,
} from "./types";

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
    if (sql.includes("AS sequence_name")) {
      return {
        rows: ["activityItems_id_seq", "moderationActions_id_seq"].map(
          sequence_name => ({
            schema_name: "circles_app",
            sequence_name,
            executor_usage: true,
          })
        ) as unknown as R[],
      };
    }
    if (sql.includes("AS dependency_catalog"))
      throw new Error("Unexpected current cohort catalog in old27 test");
    if (sql.includes("AS trigger_name")) return { rows: [] };
    if (
      sql.includes(
        "'supabase_session_allowed','reject_native_control_lock_mutation'"
      )
    ) {
      return {
        rows: Object.entries(NATIVE_COHORT_CONTRACTS.dependencies).map(
          ([proname, expected]) => ({
            proname,
            definition_sha256: expected.definitionSha256,
            owner_name: expected.owner,
            prosecdef: expected.securityDefiner,
            function_config: expected.config,
            acl: expected.acl,
            executor_execute: true,
          })
        ) as unknown as R[],
      };
    }
    if (sql.includes("AS body_sha256") && !sql.includes("oidvectortypes")) {
      if (sql.includes("AS current_hold"))
        return {
          rows: [
            {
              current_hold: this.metadata.relations.some(
                row => row.table_name === "userAgeRecords"
              ),
            },
          ] as unknown as R[],
        };
      return { rows: this.metadata.functions as unknown as R[] };
    }
    if (sql.includes("AS current_hold"))
      return {
        rows: [
          {
            current_hold: this.metadata.relations.some(
              row => row.table_name === "userAgeRecords"
            ),
          },
        ] as unknown as R[],
      };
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
      ...exactBodyMetadata(proname, "app-binding004"),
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

function exactBodyMetadata(name: string, cohort: string): Row {
  const expected = variant(name, cohort)!;
  return {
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
    proretset: name === "native_require_actor",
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
      ...exactBodyMetadata(proname, "historical-hold001"),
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
  if (routines.length) {
    const moderation = metadata.functions.find(
      row => row.proname === "native_moderation_resolve"
    )!;
    Object.assign(
      moderation,
      exactBodyMetadata("native_moderation_resolve", "historical-hold001")
    );
    for (const policy of NATIVE_COHORT_CONTRACTS.policies.hold)
      metadata.policies.push({
        schema_name: policy.schemaname,
        table_name: policy.tablename,
        policy_name: policy.policyname,
        polpermissive: true,
        polcmd: policy.cmd === "ALL" ? "*" : "r",
        qual: policy.qual,
        with_check: policy.with_check,
        policy_roles: ["circles_admin_native_executor"],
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
    expect(client.calls).toHaveLength(12);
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

const executionActor: AdminIdentity = {
  id: "17",
  operatorId: "52c7c3e4-1b50-4b15-9cc7-9d55b1db4b7b",
  name: "Readiness operator",
  email: "readiness@example.invalid",
  role: "admin",
  openId: "readiness-open-id",
  isPlatformAdmin: true,
  sessionFingerprint: "a".repeat(64),
  expiresAt: new Date("2030-01-01T00:00:00.000Z"),
};
const executionRequestId = "7f5c944b-4681-4ec5-b6d2-2b30f5c7c260";
const executionActions = [
  {
    type: "profile.correct",
    id: "42",
    value: { name: "Name", handle: "name", bio: "Corrected bio" },
    note: "Correct public profile",
    routine: "native_profile_correct",
  },
  {
    type: "circle.home",
    circleId: "7",
    value: { welcomeMessage: "Welcome", rules: ["Be kind"] },
    note: "Update circle home",
    routine: "native_circle_home",
  },
  {
    type: "circle.pin",
    circleId: "7",
    value: null,
    note: "Clear circle pinned post",
    routine: "native_circle_pin",
  },
  {
    type: "membership.approve",
    circleId: "7",
    userId: "42",
    note: "Approve pending member",
    routine: "native_membership_approve",
  },
  {
    type: "membership.role",
    circleId: "7",
    userId: "42",
    value: "member",
    note: "Update membership role",
    routine: "native_membership_role",
  },
  {
    type: "membership.remove",
    circleId: "7",
    userId: "42",
    note: "Remove circle member",
    routine: "native_membership_remove",
  },
  {
    type: "moderation.resolve",
    circleId: "7",
    id: "9",
    value: "keep",
    note: "Keep reported post",
    routine: "native_moderation_resolve",
  },
  {
    type: "stream.forceEnd",
    id: "11",
    note: "End policy violating stream",
    routine: "native_stream_force_end",
  },
] as const;
const restoreAction = {
  type: "post.restore",
  id: "42",
  note: "Restore approved preserved post",
  routine: "native_post_restore",
} as const;

type ExecutionAction = (typeof executionActions)[number] | typeof restoreAction;

function executionBody(action: ExecutionAction): Row {
  const { routine: _routine, ...body } = action;
  return body;
}

function canonicalTestJson(value: unknown): string {
  if (Array.isArray(value))
    return `[${value.map(canonicalTestJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const record = value as Row;
    return `{${Object.keys(record)
      .sort()
      .map(key => `${JSON.stringify(key)}:${canonicalTestJson(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function recordedExecution(action: ExecutionAction): Row {
  const body = executionBody(action);
  return {
    actor_operator_id: executionActor.operatorId,
    request_id: executionRequestId,
    target_kind:
      body.type === "profile.correct"
        ? "user"
        : body.type === "stream.forceEnd"
          ? "stream"
          : body.type === "moderation.resolve"
            ? "moderationCase"
            : String(body.type).startsWith("membership.")
              ? "membership"
              : String(body.type).startsWith("circle.")
                ? "circle"
                : "post",
    note: body.note,
    action: body.type,
    target_id: body.userId ?? body.id ?? body.circleId,
    request_digest: createHash("sha256")
      .update(canonicalTestJson(body), "utf8")
      .digest("hex"),
  };
}

/** Models only service dispatch/audit results, not real PostgreSQL mutations. */
class ReadinessExecutionClient implements AdminTransactionClient {
  readonly calls: Array<{ sql: string; values?: readonly unknown[] }> = [];
  readonly catalog: MockCatalogClient;
  readonly source = {
    tables: MOBILE_SCHEMA.tables.map(table => ({
      table_name: table.table_name,
      rls_enabled: table.rls_enabled,
      rls_forced: table.rls_forced,
    })),
    columns: MOBILE_SCHEMA.tables.flatMap(table =>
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
    ),
    constraints: MOBILE_SCHEMA.tables.flatMap(table =>
      table.constraints.map(constraint => ({ ...constraint }))
    ),
    policies: MOBILE_SCHEMA.tables.flatMap(table =>
      table.policies.map(policy => ({ ...policy }))
    ),
    enums: MOBILE_SCHEMA.enums.map(item => ({ ...item })),
    indexes: MOBILE_SCHEMA.tables.flatMap(table =>
      table.indexes.map(index => ({ ...index }))
    ),
  };
  prior: Row[] = [];
  active: Row[] = [{ id: executionActor.operatorId, role: "admin" }];
  failCatalog = false;
  failSource = false;
  denyResource = false;
  mutations = 0;
  released = false;

  constructor(readonly metadata: Metadata) {
    this.catalog = new MockCatalogClient(metadata);
  }

  async query<R extends Row = Row>(
    sql: string,
    values?: readonly unknown[]
  ): Promise<QueryResult<R>> {
    this.calls.push({ sql, values });
    let rows: Row[];
    if (
      sql.startsWith("BEGIN") ||
      sql.startsWith("SET LOCAL") ||
      sql === "COMMIT" ||
      sql === "ROLLBACK"
    ) {
      rows = [];
    } else if (sql.startsWith("SELECT o.id::text")) {
      rows = this.active;
    } else if (sql.includes("FROM circles_admin.audit")) {
      rows = this.prior;
    } else if (/^SELECT circles_admin\.native_/.test(sql)) {
      if (this.denyResource) {
        throw Object.assign(
          new Error("NATIVE_FORBIDDEN private resource detail"),
          { code: "P0001" }
        );
      }
      if (!sql.includes("native_assert_replay")) {
        this.mutations += 1;
        const routine = /circles_admin\.(native_\w+)\(/.exec(sql)![1];
        const action = [...executionActions, restoreAction].find(
          item => item.routine === routine
        )!;
        this.prior = [recordedExecution(action)];
      }
      rows = [{}];
    } else if (sql.includes("SELECT now() AS checked_at")) {
      rows = [{ checked_at: new Date("2026-12-05T11:00:00.000Z") }];
    } else if (
      sql.includes("c.relrowsecurity AS rls_enabled") &&
      !sql.includes("a.attname AS column_name")
    ) {
      if (this.failSource) throw new Error("private source connection detail");
      rows = this.source.tables;
    } else if (sql.includes("a.attname AS name")) {
      rows = this.source.columns;
    } else if (sql.includes("con.conname AS constraint_name")) {
      rows = this.source.constraints;
    } else if (sql.includes("FROM pg_catalog.pg_policies")) {
      rows = this.source.policies;
    } else if (sql.includes("JOIN pg_catalog.pg_enum")) {
      rows = this.source.enums;
    } else if (sql.includes("pg_get_indexdef")) {
      rows = this.source.indexes;
    } else if (sql.includes("has_function_privilege(current_user")) {
      rows = this.metadata.functions.map(row => ({
        proname: row.proname,
        executable: row.runtime_execute,
      }));
    } else if (sql.includes("p.provolatile") && !sql.includes("body_sha256")) {
      rows = [
        {
          proname: "scoped_read_allowed",
          argtypes: "uuid, text, text, text, text, integer, text",
          prosecdef: true,
          provolatile: "v",
          function_owner: "postgres",
          schema_owner: "postgres",
          function_config: [
            "search_path=pg_catalog, circles_admin, circles_app",
          ],
          runtime_execute: true,
          public_execute: false,
          named_execute_grantees: ["circles_admin_runtime"],
        },
      ];
    } else if (sql.includes("to_regprocedure")) {
      const resolved = (values ?? []).map(identity =>
        this.metadata.functions.some(
          row => identity === `circles_admin.${row.proname}(${row.argtypes})`
        )
          ? identity
          : null
      );
      rows = [
        sql.includes("AS restore")
          ? { restore: resolved[0], removal_hold: resolved[1] }
          : Object.fromEntries(
              resolved.map((identity, index) => [`f${index}`, identity])
            ),
      ];
    } else if (sql.includes("pg_catalog")) {
      if (this.failCatalog) throw new Error("password=private catalog detail");
      return this.catalog.query<R>(sql, values);
    } else {
      throw new Error(`Unexpected execution test query: ${sql}`);
    }
    return { rows: rows as R[] };
  }

  release() {
    this.released = true;
  }
}

function readinessExecutionPool(
  client: ReadinessExecutionClient
): AdminTransactionalPool {
  return {
    query: client.query.bind(client),
    connect: async () => client,
  };
}

function assertNoNativeDispatch(client: ReadinessExecutionClient) {
  expect(
    client.calls.filter(call => /^SELECT circles_admin\.native_/.test(call.sql))
  ).toEqual([]);
  expect(client.mutations).toBe(0);
  expect(client.calls.some(call => call.sql === "COMMIT")).toBe(false);
  expect(client.calls.at(-1)?.sql).toBe("ROLLBACK");
  expect(client.released).toBe(true);
}

describe("authoritative native write readiness at direct service execution", () => {
  beforeEach(() => {
    vi.stubEnv("CIRCLES_ADMIN_APP_ID", "readiness-approved-app");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const driftCases: Array<{
    name: string;
    change: (client: ReadinessExecutionClient) => void;
  }> = [
    {
      name: "wrong owner",
      change: client => {
        client.metadata.functions[2]!.owner_name = "postgres";
      },
    },
    {
      name: "unsafe search path",
      change: client => {
        client.metadata.functions[2]!.function_config = [
          "search_path=public, circles_admin",
        ];
      },
    },
    {
      name: "unexpected named ACL",
      change: client => {
        client.metadata.functions[2]!.named_execute_grantees = [
          "circles_admin_runtime",
          "stale_role",
        ];
      },
    },
    {
      name: "PUBLIC ACL",
      change: client => {
        client.metadata.functions[2]!.public_execute = true;
      },
    },
    {
      name: "missing exact signature",
      change: client => {
        client.metadata.functions[2]!.argtypes = "uuid, text, integer";
      },
    },
    {
      name: "overloaded routine",
      change: client => {
        client.metadata.functions.push({
          ...client.metadata.functions[2],
          argtypes: "integer",
        });
      },
    },
    {
      name: "missing replay helper",
      change: client => {
        client.metadata.functions = client.metadata.functions.filter(
          row => row.proname !== "native_assert_replay"
        );
      },
    },
    {
      name: "missing SECURITY DEFINER",
      change: client => {
        client.metadata.functions[2]!.prosecdef = false;
      },
    },
    {
      name: "missing runtime EXECUTE",
      change: client => {
        client.metadata.functions[2]!.runtime_execute = false;
      },
    },
    {
      name: "unsafe executor posture",
      change: client => {
        client.metadata.role.executor_bypasses_rls = true;
      },
    },
    {
      name: "catalog inspection failure",
      change: client => {
        client.failCatalog = true;
      },
    },
    {
      name: "source inspection failure",
      change: client => {
        client.failSource = true;
      },
    },
    {
      name: "incomplete source relation",
      change: client => {
        client.source.tables = client.source.tables.filter(
          row => row.table_name !== "users"
        );
      },
    },
    {
      name: "incomplete source column",
      change: client => {
        client.source.columns = client.source.columns.filter(
          row => !(row.table_name === "profiles" && row.name === "bio")
        );
      },
    },
    {
      name: "partly installed removal hold",
      change: client => {
        withRemovalHold(client.metadata, { routines: ["native_post_restore"] });
      },
    },
  ];

  for (const replay of [false, true]) {
    it.each(driftCases)(
      `refuses $name before native dispatch or commit (${replay ? "replay" : "new execution"})`,
      async ({ change }) => {
        const client = new ReadinessExecutionClient(acceptedMetadata());
        if (replay) client.prior = [recordedExecution(executionActions[0])];
        change(client);
        await expect(
          executeNativeAction(
            readinessExecutionPool(client),
            executionActor,
            executionBody(executionActions[0]),
            executionRequestId
          )
        ).rejects.toMatchObject({
          status: 503,
          message:
            "Native operation is unavailable under the approved capability contract",
        });
        assertNoNativeDispatch(client);
      }
    );
  }

  it.each(executionActions)(
    "dispatches an approved $type once and preserves authorized idempotent replay",
    async action => {
      const client = new ReadinessExecutionClient(acceptedMetadata());
      const pool = readinessExecutionPool(client);
      await expect(
        executeNativeAction(
          pool,
          executionActor,
          executionBody(action),
          executionRequestId
        )
      ).resolves.toMatchObject({
        action: action.type,
        idempotent: false,
        sourceApplied: true,
      });
      await expect(
        executeNativeAction(
          pool,
          executionActor,
          executionBody(action),
          executionRequestId
        )
      ).resolves.toMatchObject({
        action: action.type,
        idempotent: true,
        sourceApplied: true,
      });
      expect(client.mutations).toBe(1);
      expect(
        client.calls.filter(call =>
          call.sql.includes(`SELECT circles_admin.${action.routine}(`)
        )
      ).toHaveLength(1);
      expect(
        client.calls.filter(call =>
          call.sql.includes("SELECT circles_admin.native_assert_replay(")
        )
      ).toHaveLength(1);
      expect(client.calls.filter(call => call.sql === "COMMIT")).toHaveLength(
        2
      );
      expect(
        client.catalog.calls.filter(call =>
          call.sql.includes("p.proname = ANY($2::text[])")
        )
      ).toHaveLength(4);
      const firstCatalog = client.calls.findIndex(call =>
        call.sql.includes("owner.rolname AS owner_name")
      );
      const firstMutation = client.calls.findIndex(call =>
        call.sql.includes(`SELECT circles_admin.${action.routine}(`)
      );
      expect(firstCatalog).toBeGreaterThan(
        client.calls.findIndex(call => call.sql.startsWith("SELECT o.id::text"))
      );
      expect(firstCatalog).toBeLessThan(firstMutation);
      expect(client.calls[0]?.sql).toBe("BEGIN ISOLATION LEVEL SERIALIZABLE");
      expect(client.calls.slice(1, 3).map(call => call.sql)).toEqual([
        "SET LOCAL statement_timeout = '8s'",
        "SET LOCAL lock_timeout = '8s'",
      ]);
    }
  );

  it("does not trust a cached ready browser status after catalog drift", async () => {
    const client = new ReadinessExecutionClient(acceptedMetadata());
    const pool = readinessExecutionPool(client);
    await expect(
      sourceParityStatus(pool, executionActor)
    ).resolves.toMatchObject({ sourceWritesReady: true });
    client.metadata.functions[2]!.owner_name = "postgres";
    await expect(
      sourceParityStatus(pool, executionActor)
    ).resolves.toMatchObject({ sourceWritesReady: true });
    await expect(
      executeNativeAction(
        pool,
        executionActor,
        executionBody(executionActions[0]),
        executionRequestId
      )
    ).rejects.toMatchObject({ status: 503 });
    assertNoNativeDispatch(client);
  });

  it.each([false, true])(
    "refuses a requested absent restore even when base writes are ready (replay=%s)",
    async replay => {
      const client = new ReadinessExecutionClient(acceptedMetadata());
      if (replay) client.prior = [recordedExecution(restoreAction)];
      const pool = readinessExecutionPool(client);
      await expect(
        sourceParityStatus(pool, executionActor)
      ).resolves.toMatchObject({ sourceWritesReady: true });
      await expect(
        executeNativeAction(
          pool,
          executionActor,
          executionBody(restoreAction),
          executionRequestId
        )
      ).rejects.toMatchObject({ status: 503 });
      assertNoNativeDispatch(client);
    }
  );

  it("allows approved complete sealed removal-hold restoration and its replay", async () => {
    const client = new ReadinessExecutionClient(
      withRemovalHold(acceptedMetadata())
    );
    const pool = readinessExecutionPool(client);
    await expect(
      executeNativeAction(
        pool,
        executionActor,
        executionBody(restoreAction),
        executionRequestId
      )
    ).resolves.toMatchObject({ idempotent: false });
    await expect(
      executeNativeAction(
        pool,
        executionActor,
        executionBody(restoreAction),
        executionRequestId
      )
    ).resolves.toMatchObject({ idempotent: true });
    expect(client.mutations).toBe(1);
    expect(client.calls.filter(call => call.sql === "COMMIT")).toHaveLength(2);
  });

  it("refuses the draft installer-owned restore instead of falling back to it", async () => {
    const metadata = withRemovalHold(acceptedMetadata());
    metadata.functions.find(
      row => row.proname === "native_post_restore"
    )!.owner_name = "postgres";
    const client = new ReadinessExecutionClient(metadata);
    await expect(
      executeNativeAction(
        readinessExecutionPool(client),
        executionActor,
        executionBody(restoreAction),
        executionRequestId
      )
    ).rejects.toMatchObject({ status: 503 });
    assertNoNativeDispatch(client);
  });

  it.each(["user.suspend", "user.unsuspend", "post.takedown"])(
    "does not activate callable but unapproved draft action %s",
    async type => {
      for (const replay of [false, true]) {
        const metadata = acceptedMetadata();
        metadata.functions.push({
          proname: `native_${type.replace(".", "_")}`,
          argtypes: "uuid, text, text, text, uuid, text, text, integer",
          owner_name: "postgres",
          runtime_execute: true,
        });
        const client = new ReadinessExecutionClient(metadata);
        const body = {
          type,
          ...(type.startsWith("user.") ? { userId: "42" } : { id: "42" }),
          note: "Reviewed draft request",
        };
        if (replay)
          client.prior = [
            {
              action: type,
              target_id: "42",
              request_digest: createHash("sha256")
                .update(canonicalTestJson(body))
                .digest("hex"),
            },
          ];
        await expect(
          executeNativeAction(
            readinessExecutionPool(client),
            executionActor,
            body,
            executionRequestId
          )
        ).rejects.toMatchObject({ status: 503 });
        assertNoNativeDispatch(client);
      }
    }
  );

  it.each(["revoked actor", "demoted role", "foreign source circle"])(
    "preserves independent fresh authorization for %s",
    async refusal => {
      for (const replay of [false, true]) {
        const client = new ReadinessExecutionClient(acceptedMetadata());
        if (refusal === "revoked actor") client.active = [];
        if (refusal === "demoted role") client.active[0]!.role = "analyst";
        if (refusal === "foreign source circle") client.denyResource = true;
        const action = executionActions[6];
        if (replay) client.prior = [recordedExecution(action)];
        await expect(
          executeNativeAction(
            readinessExecutionPool(client),
            executionActor,
            executionBody(action),
            executionRequestId
          )
        ).rejects.toMatchObject({ status: 403 });
        expect(client.mutations).toBe(0);
        expect(client.calls.some(call => call.sql === "COMMIT")).toBe(false);
        expect(client.calls.at(-1)?.sql).toBe("ROLLBACK");
        if (refusal !== "foreign source circle") assertNoNativeDispatch(client);
      }
    }
  );

  it("retains exact replay payload binding after fresh readiness", async () => {
    const client = new ReadinessExecutionClient(acceptedMetadata());
    client.prior = [
      {
        ...recordedExecution(executionActions[0]),
        request_digest: "different-digest",
      },
    ];
    await expect(
      executeNativeAction(
        readinessExecutionPool(client),
        executionActor,
        executionBody(executionActions[0]),
        executionRequestId
      )
    ).rejects.toMatchObject({ status: 409 });
    assertNoNativeDispatch(client);
  });

  it("never uses pool queries after the transaction client is acquired", async () => {
    const client = new ReadinessExecutionClient(acceptedMetadata());
    const pool: AdminTransactionalPool = {
      query: async () => {
        throw new Error("Readiness must use the locked transaction client");
      },
      connect: async () => client,
    };
    await expect(
      executeNativeAction(
        pool,
        executionActor,
        executionBody(executionActions[0]),
        executionRequestId
      )
    ).resolves.toMatchObject({ sourceApplied: true });
    expect(client.mutations).toBe(1);
  });
});
