import { describe, expect, it } from "vitest";
import {
  APP_CATALOG_CAPTURED_AT,
  APP_CATALOG_MOBILE_SCHEMA,
  APPROVED_PRODUCTS_MOBILE_SCHEMA,
  SOURCE_B22_MOBILE_SCHEMA,
  schemaForSourceColumns,
} from "../../shared/mobile-schema-current";
import { CATALOG_TABLE_POLICIES } from "../../shared/catalog-table-policies";
import { compareSourceContract } from "./parity-service";

type Rows = Parameters<typeof compareSourceContract>[0];

function catalogRows(): Rows {
  const schema = APP_CATALOG_MOBILE_SCHEMA;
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

describe("live app catalog cohort", () => {
  it("selects the whole live catalog when any later app table is present", () => {
    expect(
      schemaForSourceColumns([
        { table_name: "circleEvents", name: "id" },
        { table_name: "users", name: "operatorVerified" },
      ])
    ).toBe(APP_CATALOG_MOBILE_SCHEMA);
    expect(
      schemaForSourceColumns([
        { table_name: "users", name: "operatorVerified" },
      ])
    ).toBe(APPROVED_PRODUCTS_MOBILE_SCHEMA);
    expect(
      schemaForSourceColumns([{ table_name: "posts", name: "space" }])
    ).toBe(SOURCE_B22_MOBILE_SCHEMA);
  });

  it("matches the captured circles_app catalog exactly", () => {
    const rows = catalogRows();
    expect(rows.tables).toHaveLength(56);
    expect(rows.columns).toHaveLength(353);
    expect(APP_CATALOG_MOBILE_SCHEMA.capturedAt).toBe(APP_CATALOG_CAPTURED_AT);
    expect(compareSourceContract(rows)).toEqual([]);
    expect(
      rows.columns.some(
        column =>
          column.table_name === "users" && column.name === "operatorVerified"
      )
    ).toBe(true);
    expect(
      rows.columns.some(
        column => column.table_name === "circles" && column.name === "paused"
      )
    ).toBe(true);
  });

  it("rejects a later table that arrives without the rest of the catalog", () => {
    expect(
      compareSourceContract({
        tables: [],
        columns: [{ table_name: "postMediaAlts", name: "postId" }],
        constraints: [],
        policies: [],
        indexes: [],
        enums: [],
      })
    ).toContain("circleEvents: missing relation");
  });

  it("reads circle events and media descriptions inside a scope and keeps message metadata closed", () => {
    expect(CATALOG_TABLE_POLICIES.circleEvents).toMatchObject({
      classification: "scoped",
      scope: "circleId",
    });
    expect(CATALOG_TABLE_POLICIES.circleEvents.fields).not.toContain(
      "creatorId"
    );
    expect(CATALOG_TABLE_POLICIES.circleEventRsvps).toMatchObject({
      classification: "aggregate",
      scope: "circleId",
      fields: ["eventId", "status", "total"],
    });
    expect(CATALOG_TABLE_POLICIES.postMediaAlts).toMatchObject({
      classification: "scoped",
      scope: "postId",
    });
    for (const table of [
      "messageReactions",
      "messageReplies",
      "conversationMutes",
      "commentClientIds",
    ] as const) {
      expect(CATALOG_TABLE_POLICIES[table]).toMatchObject({
        classification: "protected",
        fields: [],
        readRoles: [],
      });
    }
  });
});
