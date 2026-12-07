// Author: Grok
import { describe, expect, it } from "vitest";
import { MOBILE_SCHEMA } from "../../shared/mobile-schema.generated";
import {
  CURRENT_MOBILE_SCHEMA,
  schemaForSourceColumns,
  VALIDATED_SOURCE_CONSTRAINTS,
} from "../../shared/mobile-schema-current";
import { TABLE_POLICIES } from "../../shared/parity-policy";
import { compareSourceContract } from "./parity-service";

type Row = Record<string, unknown>;
function catalog(current = true) {
  const schema = current ? CURRENT_MOBILE_SCHEMA : MOBILE_SCHEMA;
  return {
    tables: schema.tables.map(table => ({
      table_name: table.table_name,
      rls_enabled: table.rls_enabled,
      rls_forced: table.rls_forced,
    })),
    columns: schema.tables.flatMap(table =>
      table.columns.map(column => ({
        ...column,
        table_name: table.table_name,
        max_length: column.maxLength,
      }))
    ) as Row[],
    constraints: schema.tables.flatMap(table =>
      table.constraints.map(constraint => ({ ...constraint }))
    ) as Row[],
    indexes: schema.tables.flatMap(table =>
      table.indexes.map(index => ({ ...index }))
    ) as Row[],
    policies: schema.tables.flatMap(table =>
      table.policies.map(policy => ({ ...policy }))
    ) as Row[],
    enums: schema.enums.map(item => ({ ...item })) as Row[],
  };
}

describe("source-derived 390ac0f migration successor", () => {
  it("preserves exact October compatibility without rewriting historical metadata", () => {
    expect(compareSourceContract(catalog(false))).toEqual([]);
    expect(MOBILE_SCHEMA.capturedAt).toBe("2026-10-24");
    expect(schemaForSourceColumns(catalog(false).columns)).toBe(MOBILE_SCHEMA);
    expect(
      MOBILE_SCHEMA.tables.reduce(
        (total, table) =>
          total + table.constraints.filter(c => !c.validated).length,
        0
      )
    ).toBe(11);
  });

  it("accepts the complete exact 0016/0024/0026 successor", () => {
    const actual = catalog();
    expect(compareSourceContract(actual)).toEqual([]);
    expect(schemaForSourceColumns(actual.columns)).toBe(CURRENT_MOBILE_SCHEMA);
    expect(VALIDATED_SOURCE_CONSTRAINTS.size).toBe(11);
    // Totals include the 0037 age-space addition to circles (column, check and
    // index), each derived from a real PostgreSQL catalog rather than guessed.
    expect(actual.columns).toHaveLength(186);
    expect(actual.indexes).toHaveLength(77);
    expect(actual.constraints).toHaveLength(96);
  });

  it("rejects a rollout that predates the 0037 age-space column", () => {
    const actual = catalog();
    actual.columns = actual.columns.filter(
      c => !(c.table_name === "circles" && c.name === "space")
    );
    // Older deployments legitimately lack it; a contract claiming the successor
    // must fail rather than silently treat the circle band as absent.
    expect(compareSourceContract(actual)).toContain(
      "circles.space: missing column"
    );
  });

  it("rejects a partial inbox-column installation", () => {
    const actual = catalog();
    actual.columns = actual.columns.filter(
      c => !(c.table_name === "messages" && c.name === "inboxCreatedXid")
    );
    expect(compareSourceContract(actual)).toContain(
      "messages.inboxCreatedXid: missing column"
    );
  });

  it("rejects unvalidated historical constraints inside the current successor", () => {
    const actual = catalog();
    const constraint = actual.constraints.find(
      c => c.constraint_name === "circles_home_rules_check"
    )!;
    constraint.validated = false;
    expect(compareSourceContract(actual)).toContain(
      "circles.circles_home_rules_check: constraint validation differs"
    );
  });

  it("rejects a missing current live-chat index", () => {
    const actual = catalog();
    actual.indexes = actual.indexes.filter(
      i => i.index_name !== "live_chat_stream_created_id_idx"
    );
    expect(compareSourceContract(actual)).toContain(
      "liveChat.live_chat_stream_created_id_idx: missing index"
    );
  });

  it("rejects a changed inbox default and arbitrary extra columns", () => {
    const actual = catalog();
    actual.columns.find(
      c => c.table_name === "messages" && c.name === "inboxCreatedXid"
    )!.default = "0";
    actual.columns.push({ table_name: "messages", name: "privatePayload" });
    expect(compareSourceContract(actual)).toContain(
      "messages.inboxCreatedXid: default differs"
    );
    expect(compareSourceContract(actual)).toContain(
      "messages.privatePayload: unexpected column"
    );
  });

  it("continues enforcing RLS and mobile-policy definitions", () => {
    const actual = catalog();
    const messages = actual.tables.find(t => t.table_name === "messages")!;
    messages.rls_forced = !messages.rls_forced;
    const policy = actual.policies.find(p => p.tablename === "messages")!;
    policy.qual = "false";
    expect(compareSourceContract(actual)).toContain(
      "messages: RLS force setting differs from contract"
    );
    expect(
      compareSourceContract(actual).some(issue =>
        issue.includes("RLS policy predicate differs")
      )
    ).toBe(true);
  });

  it("does not expose inbox transaction metadata or change consumer privacy policy", () => {
    expect(TABLE_POLICIES.messages).toMatchObject({
      classification: "protected",
      fields: [],
    });
    expect(TABLE_POLICIES.conversations).toMatchObject({
      classification: "protected",
      fields: [],
    });
    for (const table of CURRENT_MOBILE_SCHEMA.tables) {
      expect(table.policies).toEqual(
        MOBILE_SCHEMA.tables.find(t => t.table_name === table.table_name)!
          .policies
      );
    }
  });
});
