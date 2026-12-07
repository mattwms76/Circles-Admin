// Author: Grok
import { describe, expect, it } from "vitest";
import { runtimeBoundaryIssues } from "./runtime-boundary";
import type { AdminQueryClient, QueryResult } from "./types";

type Row = Record<string, unknown>;

type Metadata = {
  role: Row[];
  edges: Row[];
  initialOwner: Row[];
};

class MockRuntimeCatalog implements AdminQueryClient {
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
      return { rows: this.metadata.role as R[] };
    }
    if (sql.includes("JOIN pg_catalog.pg_roles AS runtime ON runtime.oid")) {
      return { rows: this.metadata.edges as R[] };
    }
    if (sql.includes("p.proname = $1")) {
      return { rows: this.metadata.initialOwner as R[] };
    }
    throw new Error("unexpected catalog inspection");
  }
}

function acceptedMetadata(): Metadata {
  return {
    role: [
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
    edges: [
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

describe("admin runtime boundary readiness", () => {
  it("accepts exact runtime attributes, a sealed schema-owner creator edge, and a private initial-owner routine", async () => {
    const client = new MockRuntimeCatalog(acceptedMetadata());

    await expect(runtimeBoundaryIssues(client)).resolves.toEqual([]);
    expect(client.calls).toHaveLength(3);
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

  it.each([
    ["runtime_can_login", false, "Admin runtime must be LOGIN"],
    ["runtime_inherits", true, "Admin runtime must be NOINHERIT"],
    ["runtime_is_superuser", true, "Admin runtime must be NOSUPERUSER"],
    ["runtime_can_create_database", true, "Admin runtime must be NOCREATEDB"],
    ["runtime_can_create_role", true, "Admin runtime must be NOCREATEROLE"],
    ["runtime_replication", true, "Admin runtime must be NOREPLICATION"],
    ["runtime_bypasses_rls", true, "Admin runtime must be NOBYPASSRLS"],
  ])(
    "rejects unsafe runtime role attribute %s",
    async (field, value, issue) => {
      const metadata = acceptedMetadata();
      metadata.role[0]![field] = value;

      await expect(
        runtimeBoundaryIssues(new MockRuntimeCatalog(metadata))
      ).resolves.toContain(issue);
    }
  );

  it("rejects an unapproved direct incoming member", async () => {
    const metadata = acceptedMetadata();
    metadata.edges[0] = {
      ...metadata.edges[0],
      member_name: "runtime_direct_probe",
    };

    await expect(
      runtimeBoundaryIssues(new MockRuntimeCatalog(metadata))
    ).resolves.toContain(
      "Admin runtime has an unapproved direct membership edge"
    );
  });

  it("rejects any outgoing runtime membership", async () => {
    const metadata = acceptedMetadata();
    metadata.edges = [
      ...metadata.edges,
      {
        direction: "outgoing",
        depth: 1,
        member_name: "circles_admin_runtime",
        role_name: "runtime_parent_probe",
        admin_option: false,
        inherit_option: false,
        set_option: false,
      },
    ];

    await expect(
      runtimeBoundaryIssues(new MockRuntimeCatalog(metadata))
    ).resolves.toContain("Admin runtime has an unapproved outgoing membership");
  });

  it("rejects a transitive incoming membership even behind a sealed creator edge", async () => {
    const metadata = acceptedMetadata();
    metadata.edges = [
      ...metadata.edges,
      {
        direction: "incoming",
        depth: 2,
        member_name: "runtime_transitive_probe",
        role_name: "postgres",
        admin_option: false,
        inherit_option: false,
        set_option: false,
      },
    ];

    await expect(
      runtimeBoundaryIssues(new MockRuntimeCatalog(metadata))
    ).resolves.toContain(
      "Admin runtime has an unapproved transitive incoming membership"
    );
  });

  it.each(["inherit_option", "set_option"])(
    "rejects a creator edge with %s enabled",
    async field => {
      const metadata = acceptedMetadata();
      metadata.edges[0] = { ...metadata.edges[0], [field]: true };

      await expect(
        runtimeBoundaryIssues(new MockRuntimeCatalog(metadata))
      ).resolves.toContain(
        "Admin runtime has an unapproved direct membership edge"
      );
    }
  );

  it("rejects a routine that is executable by a runtime or API principal", async () => {
    const metadata = acceptedMetadata();
    metadata.initialOwner[0] = {
      ...metadata.initialOwner[0],
      runtime_execute: true,
      authenticated_execute: true,
    };

    await expect(
      runtimeBoundaryIssues(new MockRuntimeCatalog(metadata))
    ).resolves.toEqual(
      expect.arrayContaining([
        "Initial owner routine must not grant EXECUTE to authenticated",
        "Initial owner routine must not grant EXECUTE to runtime",
      ])
    );
  });

  it("redacts catalog failures behind a fixed readiness issue", async () => {
    const client: AdminQueryClient = {
      async query() {
        throw new Error("password=do-not-leak host=private.example.test");
      },
    };

    await expect(runtimeBoundaryIssues(client)).resolves.toEqual([
      "Admin runtime boundary metadata inspection is unavailable",
    ]);
  });
});
