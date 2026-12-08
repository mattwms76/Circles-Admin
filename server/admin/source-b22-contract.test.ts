// Author: Grok
import { describe, expect, it } from "vitest";
import { MOBILE_SCHEMA } from "../../shared/parity";
import {
  CURRENT_MOBILE_SCHEMA,
  SOURCE_B22_MOBILE_SCHEMA,
  schemaForSourceColumns,
} from "../../shared/mobile-schema-current";
import overlays from "../../shared/source-native-policy-overlays.json";
import { compareSourceContract } from "./parity-service";

type Rows = Parameters<typeof compareSourceContract>[0];
function currentRows(): Rows {
  const schema = SOURCE_B22_MOBILE_SCHEMA;
  return {
    tables: schema.tables.map(table => ({ ...table })),
    columns: schema.tables.flatMap(table =>
      table.columns.map(column => ({
        ...column,
        table_name: table.table_name,
        max_length: column.maxLength,
      }))
    ),
    constraints: schema.tables.flatMap(table =>
      table.constraints.map(item => ({ ...item }))
    ),
    indexes: schema.tables.flatMap(table =>
      table.indexes.map(item => ({ ...item, is_valid: true, is_ready: true }))
    ),
    policies: schema.tables.flatMap(table =>
      table.policies.map(item => ({ ...item }))
    ),
    enums: schema.enums.map(item => ({ ...item, values: [...item.values] })),
  };
}

describe("explicit SQL-derived local49 source cohort", () => {
  it("preserves both supported27 selectors and distinguishes overlapping historical markers", () => {
    expect(schemaForSourceColumns([])).toBe(MOBILE_SCHEMA);
    expect(
      schemaForSourceColumns([
        { table_name: "messages", name: "inboxCreatedXid" },
      ])
    ).toBe(CURRENT_MOBILE_SCHEMA);
    expect(
      schemaForSourceColumns([{ table_name: "circles", name: "space" }])
    ).toBe(MOBILE_SCHEMA);
    expect(
      schemaForSourceColumns([{ table_name: "posts", name: "space" }])
    ).toBe(SOURCE_B22_MOBILE_SCHEMA);
    expect(
      schemaForSourceColumns([
        { table_name: "accountSuspensions", name: "userId" },
      ])
    ).toBe(SOURCE_B22_MOBILE_SCHEMA);
    expect(
      schemaForSourceColumns(
        [],
        [
          {
            schema_name: "circles_app",
            type_name: "reaction_type",
            values: ["like", "love"],
          },
        ]
      )
    ).toBe(SOURCE_B22_MOBILE_SCHEMA);
  });
  it("accepts the complete exact49 metadata and preserves the historical capture", () => {
    const rows = currentRows();
    expect(rows.tables).toHaveLength(56);
    expect(rows.columns).toHaveLength(351);
    expect(compareSourceContract(rows)).toEqual([]);
    expect(MOBILE_SCHEMA.tables).toHaveLength(27);
    expect(SOURCE_B22_MOBILE_SCHEMA.capturedAt).toBe(
      "source-b22afaf8-actual-sql-local-cohort-v1"
    );
  });
  it("rejects a partial rollout even when only one unique current marker is present", () => {
    expect(
      compareSourceContract({
        tables: [],
        columns: [{ table_name: "posts", name: "space" }],
        constraints: [],
        policies: [],
        indexes: [],
        enums: [],
      })
    ).toContain("accountSuspensions: missing relation");
  });
  it.each([
    [
      "column type",
      (rows: Rows) => {
        rows.columns[0]!.type = "integer";
      },
    ],
    [
      "column default",
      (rows: Rows) => {
        rows.columns[0]!.default = "'unsafe'::text";
      },
    ],
    [
      "column identity",
      (rows: Rows) => {
        rows.columns[0]!.identity = "ALWAYS";
      },
    ],
    [
      "column nullability",
      (rows: Rows) => {
        rows.columns[0]!.nullable = "YES";
      },
    ],
    [
      "FORCE RLS",
      (rows: Rows) => {
        rows.tables[0]!.rls_forced = false;
      },
    ],
    [
      "constraint validation",
      (rows: Rows) => {
        rows.constraints[0]!.validated = false;
      },
    ],
    [
      "constraint definition",
      (rows: Rows) => {
        rows.constraints[0]!.definition = "CHECK (true)";
      },
    ],
    [
      "index definition",
      (rows: Rows) => {
        rows.indexes[0]!.definition = "CREATE INDEX wrong ON wrong(id)";
      },
    ],
    [
      "invalid index",
      (rows: Rows) => {
        rows.indexes[0]!.is_valid = false;
      },
    ],
    [
      "unready index",
      (rows: Rows) => {
        rows.indexes[0]!.is_ready = false;
      },
    ],
    [
      "policy role",
      (rows: Rows) => {
        rows.policies[0]!.roles = "{public}";
      },
    ],
    [
      "policy permissiveness",
      (rows: Rows) => {
        rows.policies[0]!.permissive = "PERMISSIVE";
      },
    ],
    [
      "enum labels",
      (rows: Rows) => {
        rows.enums[0]!.values = ["public"];
      },
    ],
  ] as const)("rejects %s drift", (_label, mutate) => {
    const rows = currentRows();
    mutate(rows);
    expect(compareSourceContract(rows).length).toBeGreaterThan(0);
  });
  it("accepts only the finite exact reviewed Admin policy overlays", () => {
    const rows = currentRows();
    rows.policies.push(...overlays.map(policy => ({ ...policy })));
    expect(compareSourceContract(rows)).toEqual([]);
    rows.policies.at(-1)!.roles = "{circles_app_runtime}";
    expect(compareSourceContract(rows)).toContain(
      "socialUploads.g08_retained_metrics_socialUploads_read: RLS policy command, role or permissiveness differs"
    );
  });
  it("rejects unknown policies even with a plausible Admin prefix", () => {
    const rows = currentRows();
    rows.policies.push({
      ...rows.policies[0],
      policyname: "circles_admin_unknown_allow",
      roles: "{circles_admin_runtime}",
      qual: "true",
    });
    expect(compareSourceContract(rows)).toContain(
      "_dataMigrations.circles_admin_unknown_allow: unexpected RLS policy"
    );
  });
  it("does not treat new catalog metadata as a generic data-read allowlist", () => {
    expect(
      MOBILE_SCHEMA.tables.some(
        table => String(table.table_name) === "userAgeRecords"
      )
    ).toBe(false);
    expect(
      SOURCE_B22_MOBILE_SCHEMA.tables.some(
        table => table.table_name === "userAgeRecords"
      )
    ).toBe(true);
  });
});
