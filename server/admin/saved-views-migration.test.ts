// Author: Grok
// Drift guard, not the proof. The behaviour of this migration is executed by
// scripts/rehearse-admin-audit.ts (run by `pnpm check:db`). This file stays only so that main's
// unit gate notices if the SQL text changes before the database gate runs in CI. Delete it once
// that gate is required on main.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const sql = readFileSync(
  new URL(
    "../../drizzle/migrations/0008_admin_shared_saved_views.sql",
    import.meta.url
  ),
  "utf8"
);

describe("shared saved views migration", () => {
  it("scopes reads to shared-or-owned, resolved from the session GUC", () => {
    expect(sql).toContain(
      "CREATE POLICY circles_admin_saved_views_runtime_read"
    );
    expect(sql).toContain("shared = true");
    expect(sql).toContain("circles_admin.operator_id");
  });

  it("only lets an operator write their own rows", () => {
    // There is no INSERT policy that permits a foreign owner_operator_id, and
    // UPDATE/DELETE both carry the ownership predicate.
    const insertPolicy = sql.slice(
      sql.indexOf("FOR INSERT TO circles_admin_runtime"),
      sql.indexOf("CREATE POLICY circles_admin_saved_views_runtime_update")
    );
    expect(insertPolicy).toContain("owner_operator_id = NULLIF");
    const deletePolicy = sql.slice(
      sql.indexOf("CREATE POLICY circles_admin_saved_views_runtime_delete")
    );
    expect(deletePolicy).toContain("owner_operator_id = NULLIF");
  });

  it("keeps RLS forced and the table out of reach of API roles", () => {
    expect(sql).toContain("ENABLE ROW LEVEL SECURITY");
    expect(sql).toContain("FORCE ROW LEVEL SECURITY");
    expect(sql).toContain("FROM PUBLIC, anon, authenticated, service_role");
  });

  it("bounds the page size at the same limit the local contract uses", () => {
    expect(sql).toContain("CHECK (page_limit BETWEEN 1 AND 50)");
  });
});
