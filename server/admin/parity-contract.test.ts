// Author: Grok
import { describe, expect, it } from "vitest";
import { MOBILE_SCHEMA } from "../../shared/parity";

describe("actual mobile schema metadata contract", () => {
  it("covers exactly the 27 selected mobile tables and eight actual enums", () => {
    expect(MOBILE_SCHEMA.schema).toBe("circles_app");
    expect(MOBILE_SCHEMA.projectRef).toBe("vvclcsqletcxzoaayqzq");
    expect(MOBILE_SCHEMA.tables).toHaveLength(27);
    expect(MOBILE_SCHEMA.enums).toHaveLength(8);
    expect(new Set(MOBILE_SCHEMA.tables.map(t => t.table_name)).size).toBe(27);
    expect(
      MOBILE_SCHEMA.tables.every(t => t.table_schema === "circles_app")
    ).toBe(true);
  });
  it("does not invent native account status, circle pause or post visibility fields", () => {
    const columns = (name: string) =>
      MOBILE_SCHEMA.tables
        .find(t => t.table_name === name)!
        .columns.map(c => c.name as string);
    expect(columns("users")).not.toContain("status");
    expect(columns("users")).not.toContain("verified");
    expect(columns("circles")).not.toContain("status");
    expect(columns("posts")).not.toContain("status");
    expect(columns("posts")).not.toContain("visibility");
    expect(columns("profiles")).toContain("onboardingCompletedAt");
    expect(columns("circles")).toContain("pinnedPostId");
  });
  it("preserves native home/onboarding constraints and conditional handle uniqueness", () => {
    const circle = MOBILE_SCHEMA.tables.find(t => t.table_name === "circles")!;
    expect(
      circle.constraints.find(
        c => c.constraint_name === "circles_home_rules_check"
      )?.validated
    ).toBe(false);
    expect(
      circle.constraints.find(
        c => c.constraint_name === "circles_home_pinned_post_id_fkey"
      )?.definition
    ).toContain("ON DELETE SET NULL");
    const profile = MOBILE_SCHEMA.tables.find(
      t => t.table_name === "profiles"
    )!;
    expect(
      profile.indexes.find(i => i.index_name === "profiles_handle_ci_unique")
        ?.is_unique
    ).toBe(true);
    expect(profile.columns.find(c => c.name === "handle")?.maxLength).toBe(48);
  });
  it("records private and runtime-maintained schemas without any real row payloads", () => {
    expect(MOBILE_SCHEMA.metadataOnly).toBe(true);
    for (const t of MOBILE_SCHEMA.tables) {
      expect(t).not.toHaveProperty("rows");
      expect(t.columns.length).toBeGreaterThan(0);
      expect(t.rls_enabled).toBe(true);
    }
    expect(
      MOBILE_SCHEMA.tables
        .find(t => t.table_name === "applicationSessions")!
        .columns.map(c => c.name)
    ).toContain("sessionFingerprint");
    expect(
      MOBILE_SCHEMA.tables.find(t => t.table_name === "moderationActions")!
        .rls_forced
    ).toBe(true);
  });
});
