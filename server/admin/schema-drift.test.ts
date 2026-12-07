// Author: Grok
import { describe, expect, it } from "vitest";
import { TABLE_POLICIES } from "../../shared/parity-policy";
import { MOBILE_SCHEMA, type SourceParityStatus } from "../../shared/parity";
import { compareSourceContract } from "./parity-service";
import { decorateSourceParity, diagnoseSourceParity } from "./schema-drift";

function capturedRows(): Parameters<typeof compareSourceContract>[0] {
  return {
    tables: MOBILE_SCHEMA.tables.map(table => ({
      table_name: table.table_name,
      rls_enabled: table.rls_enabled,
      rls_forced: table.rls_forced,
    })),
    columns: MOBILE_SCHEMA.tables.flatMap(table =>
      table.columns.map(column => ({
        ...column,
        table_name: table.table_name,
        max_length: column.maxLength,
      }))
    ),
    constraints: MOBILE_SCHEMA.tables.flatMap(table =>
      table.constraints.map(constraint => ({ ...constraint }))
    ),
    indexes: MOBILE_SCHEMA.tables.flatMap(table =>
      table.indexes.map(index => ({ ...index }))
    ),
    policies: MOBILE_SCHEMA.tables.flatMap(table =>
      table.policies.map(policy => ({ ...policy }))
    ),
    enums: MOBILE_SCHEMA.enums.map(item => ({ ...item })),
  };
}

function status(
  overrides: Partial<SourceParityStatus> = {}
): SourceParityStatus {
  return {
    schema: "circles_app",
    projectRef: "captured-project",
    checkedAt: "2026-10-26T12:00:00.000Z",
    capturedAt: "2026-10-24",
    source: "live",
    ready: false,
    sourceWritesReady: false,
    issues: [],
    policies: TABLE_POLICIES,
    tableCount: 27,
    ...overrides,
  };
}

describe("schema-drift diagnostics", () => {
  it("maps known generated table drift and native capability drift into safe groups and blockers", () => {
    const diagnostics = diagnoseSourceParity(
      status({
        issues: [
          "users: missing relation",
          "profiles.name: type differs",
          "native_profile_correct: named operation is not executable by the admin runtime",
          "Native executor must be NOLOGIN",
        ],
      })
    );

    expect(diagnostics.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "TABLE_MISSING",
          group: expect.objectContaining({ kind: "table", table: "users" }),
          blocks: "read",
          expected: "Captured relation present",
          observed: "Not found",
          remediationKey: "restore-schema-contract",
        }),
        expect.objectContaining({
          code: "COLUMN_TYPE_MISMATCH",
          group: expect.objectContaining({ kind: "table", table: "profiles" }),
          blocks: "read",
        }),
        expect.objectContaining({
          code: "NATIVE_OPERATION_UNAVAILABLE",
          group: expect.objectContaining({
            kind: "capability",
            capability: "native-actions",
          }),
          blocks: "write",
        }),
        expect.objectContaining({
          code: "CAPABILITY_EXECUTOR_HARDENING",
          group: expect.objectContaining({
            kind: "capability",
            capability: "native-executor",
          }),
          blocks: "write",
        }),
      ])
    );
    expect(
      diagnostics.guidance.map((item: { key: string }) => item.key)
    ).toEqual(
      expect.arrayContaining([
        "restore-schema-contract",
        "restore-native-capability",
      ])
    );
  });

  it("uses a captured catalog-row fixture that has no producer drift", () => {
    expect(compareSourceContract(capturedRows())).toEqual([]);
  });

  it.each(["hidden_provider_constraint", "name", "profiles_handle_ci_unique"])(
    "classifies the producer's additional constraint %s as a sanitized read blocker",
    constraintName => {
      const rows = capturedRows();
      const definition =
        "CHECK (private.provider_token() = 'synthetic-secret')";
      rows.constraints.push({
        table_name: "profiles",
        constraint_name: constraintName,
        constraint_type: "c",
        validated: true,
        definition,
      });
      const issues = compareSourceContract(rows);
      expect(issues).toEqual([
        `profiles.${constraintName}: unexpected constraint`,
      ]);

      const input = status({ issues });
      const diagnostics = diagnoseSourceParity(input);
      const decorated = decorateSourceParity(input);
      expect(diagnostics.issues).toEqual([
        {
          code: "CONSTRAINT_METADATA_MISMATCH",
          group: { kind: "table", table: "profiles", label: "Table: profiles" },
          blocks: "read",
          summary:
            "The live constraint inventory differs from captured metadata.",
          remediationKey: "restore-schema-contract",
        },
      ]);
      expect(decorated).toMatchObject({
        source: "live",
        ready: false,
        sourceWritesReady: false,
        checkedAt: input.checkedAt,
        diagnostics,
      });
      expect(decorated).not.toHaveProperty("issues");
      const serialized = JSON.stringify({ diagnostics, decorated });
      // A collision such as "name" already exists in the approved policies;
      // only the diagnostic must omit the member, not that static contract.
      expect(JSON.stringify(diagnostics)).not.toContain(constraintName);
      expect(serialized).not.toContain(issues[0]);
      expect(serialized).not.toContain(definition);
      expect(serialized).not.toContain("synthetic-secret");
    }
  );

  it.each([
    "hidden_provider_index",
    "name",
    "profiles_userId_fkey",
    "runtime_profiles_policy",
  ])(
    "classifies the producer's additional index %s as a sanitized read blocker",
    indexName => {
      const rows = capturedRows();
      const definition =
        "CREATE INDEX synthetic_private_index ON profiles ((private.provider_token('synthetic-secret')))";
      rows.indexes.push({
        table_name: "profiles",
        index_name: indexName,
        is_unique: false,
        constraint_backed: false,
        definition,
      });
      const issues = compareSourceContract(rows);
      expect(issues).toEqual([`profiles.${indexName}: unexpected index`]);

      const input = status({ issues });
      const diagnostics = diagnoseSourceParity(input);
      const decorated = decorateSourceParity(input);
      expect(diagnostics.issues).toEqual([
        {
          code: "INDEX_METADATA_MISMATCH",
          group: { kind: "table", table: "profiles", label: "Table: profiles" },
          blocks: "read",
          summary: "The live index inventory differs from captured metadata.",
          remediationKey: "restore-schema-contract",
        },
      ]);
      expect(decorated).toMatchObject({
        source: "live",
        ready: false,
        sourceWritesReady: false,
        checkedAt: input.checkedAt,
        diagnostics,
      });
      expect(decorated).not.toHaveProperty("issues");
      const serialized = JSON.stringify({ diagnostics, decorated });
      // Approved policy DTOs can contain a colliding name; diagnostics cannot.
      expect(JSON.stringify(diagnostics)).not.toContain(indexName);
      expect(serialized).not.toContain(issues[0]);
      expect(serialized).not.toContain(definition);
      expect(serialized).not.toContain("synthetic-secret");
    }
  );

  it.each([
    { detail: "missing index", code: "INDEX_MISSING" },
    { detail: "index uniqueness differs", code: "INDEX_METADATA_MISMATCH" },
    {
      detail: "index constraint backing differs",
      code: "INDEX_METADATA_MISMATCH",
    },
    { detail: "index definition differs", code: "INDEX_METADATA_MISMATCH" },
  ])(
    "preserves the producer's ordinary $detail classification",
    ({ detail, code }) => {
      const rows = capturedRows();
      const indexName = "profiles_handle_ci_unique";
      const index = rows.indexes.find(row => row.index_name === indexName)!;
      if (detail === "missing index") {
        rows.indexes = rows.indexes.filter(row => row !== index);
      } else if (detail === "index uniqueness differs") {
        index.is_unique = false;
      } else if (detail === "index constraint backing differs") {
        index.constraint_backed = true;
      } else {
        index.definition =
          "CREATE INDEX synthetic_private_index ON profiles ((private.provider_token('synthetic-secret')))";
      }

      const issues = compareSourceContract(rows);
      expect(issues).toEqual([`profiles.${indexName}: ${detail}`]);
      const diagnostics = diagnoseSourceParity(status({ issues }));
      expect(diagnostics.issues).toHaveLength(1);
      expect(diagnostics.issues[0]).toMatchObject({
        code,
        group: { kind: "table", table: "profiles", label: "Table: profiles" },
        blocks: "read",
        remediationKey: "restore-schema-contract",
      });
      if (detail === "missing index") {
        expect(diagnostics.issues[0]).toMatchObject({
          expected: "Captured index present",
          observed: "Not found",
        });
      } else {
        expect(diagnostics.issues[0]).not.toHaveProperty("expected");
        expect(diagnostics.issues[0]).not.toHaveProperty("observed");
      }
      const serialized = JSON.stringify(diagnostics);
      expect(serialized).not.toContain(indexName);
      expect(serialized).not.toContain("private.provider_token");
      expect(serialized).not.toContain("synthetic-secret");
    }
  );

  it("keeps the producer's additional column warning classified as column metadata", () => {
    const rows = capturedRows();
    const column = rows.columns.find(row => row.table_name === "profiles")!;
    rows.columns.push({ ...column, name: "hidden_provider_column" });
    const issues = compareSourceContract(rows);
    expect(issues).toEqual([
      "profiles.hidden_provider_column: unexpected column",
    ]);
    const diagnostics = diagnoseSourceParity(status({ issues }));
    expect(diagnostics.issues).toEqual([
      expect.objectContaining({
        code: "COLUMN_METADATA_MISMATCH",
        group: { kind: "table", table: "profiles", label: "Table: profiles" },
        blocks: "read",
        remediationKey: "restore-schema-contract",
      }),
    ]);
    expect(JSON.stringify(diagnostics)).not.toContain("hidden_provider_column");
  });

  it("preserves recognized constraint, index and column producer classifications", () => {
    const rows = capturedRows();
    rows.constraints.find(
      row => row.constraint_name === "profiles_pkey"
    )!.definition = "PRIMARY KEY (handle)";
    rows.indexes.find(
      row => row.index_name === "profiles_handle_ci_unique"
    )!.definition = "CREATE INDEX synthetic_changed_index ON profiles (name)";
    rows.columns.find(
      row => row.table_name === "profiles" && row.name === "name"
    )!.type = "text";

    const issues = compareSourceContract(rows);
    expect(issues).toEqual([
      "profiles.name: type differs",
      "profiles.profiles_pkey: constraint definition differs",
      "profiles.profiles_handle_ci_unique: index definition differs",
    ]);
    expect(
      diagnoseSourceParity(status({ issues })).issues.map(
        ({ code, blocks, group }) => ({ code, blocks, group })
      )
    ).toEqual(
      [
        "COLUMN_TYPE_MISMATCH",
        "CONSTRAINT_METADATA_MISMATCH",
        "INDEX_METADATA_MISMATCH",
      ].map(code => ({
        code,
        blocks: "read",
        group: { kind: "table", table: "profiles", label: "Table: profiles" },
      }))
    );
  });

  it("classifies an unexpected enum as a read blocker without echoing its name", () => {
    const enumName = "circles_app.hidden_provider_enum";
    const diagnostics = diagnoseSourceParity(
      status({
        issues: [`${enumName}: unexpected enum`],
      })
    );
    expect(diagnostics.issues[0]).toMatchObject({
      code: "ENUM_METADATA_MISMATCH",
      blocks: "read",
      remediationKey: "restore-schema-contract",
    });
    expect(JSON.stringify(diagnostics)).not.toContain("hidden_provider_enum");
  });

  it("does not leak raw bearer, SQL, or function strings through diagnostics or decorated status", () => {
    const bearer = "Bearer eyJhbGciOiJIUzI1NiJ9.secret.signature";
    const sql = "SELECT private.rotate_provider_token('secret')";
    const rawFunction = "native_profile_correct";
    const input = status({
      issues: [
        `${bearer}; ${sql}`,
        `${rawFunction}: required signature is missing or overloaded`,
      ],
    });

    const diagnostics = diagnoseSourceParity(input);
    const decorated = decorateSourceParity(input);
    const serialized = JSON.stringify({ diagnostics, decorated });

    expect(serialized).not.toContain(bearer);
    expect(serialized).not.toContain(sql);
    expect(serialized).not.toContain(rawFunction);
    expect(diagnostics.issues[0]).toMatchObject({
      code: "UNRECOGNIZED_SOURCE_PARITY_ISSUE",
      blocks: "none",
    });
    expect(diagnostics.issues[1]).toMatchObject({
      code: "CAPABILITY_FUNCTION_CONTRACT",
      blocks: "write",
    });
    expect(decorated).not.toHaveProperty("issues");
  });

  it("caps raw findings at 100 and indicates truncation without copying unknown text", () => {
    const secretIssue =
      "Bearer very-secret SELECT pg_catalog.hidden_function()";
    const diagnostics = diagnoseSourceParity(
      status({
        issues: Array.from({ length: 101 }, () => secretIssue),
      })
    );

    expect(diagnostics.issues).toHaveLength(100);
    expect(diagnostics.truncated).toBe(true);
    expect(JSON.stringify(diagnostics)).not.toContain(secretIssue);
  });

  it("retains source/read/write flags and never infers false readiness as ready when the source has no issue text", () => {
    const input = status({
      source: "live",
      checkedAt: null,
      ready: false,
      sourceWritesReady: false,
      issues: [],
    });
    const decorated = decorateSourceParity(input);

    expect(decorated).toMatchObject({
      source: "live",
      checkedAt: null,
      ready: false,
      sourceWritesReady: false,
    });
    expect(decorated.diagnostics.issues).toContainEqual(
      expect.objectContaining({
        code: "SOURCE_READINESS_UNVERIFIED",
        blocks: "read",
      })
    );
  });

  it("marks captured metadata as non-live even if the caller supplies no producer issue", () => {
    const diagnostics = diagnoseSourceParity(
      status({
        source: "captured",
        checkedAt: null,
        ready: false,
        sourceWritesReady: false,
        issues: [],
      })
    );

    expect(diagnostics.issues).toContainEqual(
      expect.objectContaining({
        code: "CAPTURED_METADATA_ONLY",
        blocks: "read",
      })
    );
  });
});

describe("current-source private metadata diagnostics", () => {
  it("classifies new private models as read blockers without adding a browsable table group", () => {
    const diagnostics = diagnoseSourceParity(
      status({
        tableCount: 49,
        issues: [
          "userAgeRecords.dateOfBirth: type differs",
          "accountSuspensions: missing relation",
        ],
      })
    );
    expect(diagnostics.issues).toHaveLength(2);
    for (const item of diagnostics.issues)
      expect(item).toMatchObject({
        code: "SCHEMA_INVENTORY_MISMATCH",
        blocks: "read",
        group: { kind: "capability", capability: "schema-metadata" },
      });
    expect(JSON.stringify(diagnostics)).not.toMatch(
      /dateOfBirth|userAgeRecords|accountSuspensions/
    );
  });
  it("keeps protected read-boundary and catalog-overflow failures classified as read blockers", () => {
    const diagnostics = diagnoseSourceParity(
      status({
        issues: [
          "Private read boundary: circles_app.userAgeRecords has a runtime table SELECT grant",
          "Source metadata limit reached",
        ],
      })
    );
    expect(diagnostics.issues.map(item => [item.code, item.blocks])).toEqual([
      ["CAPABILITY_ACCESS_CONTRACT", "read"],
      ["LIVE_METADATA_UNAVAILABLE", "read"],
    ]);
  });
});

describe("selected-cohort shared-table RLS expectations", () => {
  it("preserves historical users FORCE=false diagnostics", () => {
    const result = diagnoseSourceParity(
      status({ issues: ["users: RLS force setting differs from contract"] })
    );
    expect(result.issues[0]).toMatchObject({
      code: "TABLE_RLS_MISMATCH",
      expected: "Not forced",
      blocks: "read",
    });
  });
  it("reports actual49 users FORCE=true without admitting new data tables", async () => {
    const { SOURCE_B22_MOBILE_SCHEMA } =
      await import("../../shared/mobile-schema-current");
    const result = diagnoseSourceParity(
      status({
        capturedAt: SOURCE_B22_MOBILE_SCHEMA.capturedAt,
        tableCount: 49,
        issues: [
          "users: RLS force setting differs from contract",
          "users: RLS enabled differs from contract",
        ],
      })
    );
    expect(result.issues.map(item => item.expected)).toEqual([
      "Forced",
      "Enabled",
    ]);
    expect(result.issues.every(item => item.blocks === "read")).toBe(true);
  });
});
