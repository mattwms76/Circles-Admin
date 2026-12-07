// Author: Grok
// Drift guard, not the proof. The behaviour of this migration is executed by
// scripts/rehearse-admin-audit.ts (run by `pnpm check:db`). This file stays only so that main's
// unit gate notices if the SQL text changes before the database gate runs in CI. Delete it once
// that gate is required on main.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * The session table has no runtime DELETE grant by design, so retention has to
 * be an owner-run purge. These assert the shipped migration keeps that property
 * and cannot be turned into a runtime deletion path.
 */
const sql = readFileSync(
  new URL(
    "../../drizzle/migrations/0007_admin_session_retention.sql",
    import.meta.url
  ),
  "utf8"
);

describe("admin session retention migration", () => {
  it("runs the purge as a schema-owner SECURITY DEFINER function", () => {
    expect(sql).toContain(
      "CREATE OR REPLACE FUNCTION circles_admin.prune_admin_sessions("
    );
    expect(sql).toContain("SECURITY DEFINER");
    expect(sql).toContain("requires the circles_admin schema owner");
  });

  it("never grants the runtime or public roles EXECUTE", () => {
    expect(sql).toContain(
      "REVOKE ALL ON FUNCTION circles_admin.prune_admin_sessions(integer) FROM PUBLIC, anon, authenticated"
    );
    expect(sql).toContain(
      "REVOKE ALL ON FUNCTION circles_admin.prune_admin_sessions(integer) FROM circles_admin_runtime"
    );
    expect(sql).not.toMatch(/GRANT\s+EXECUTE[^;]*prune_admin_sessions/i);
    expect(sql).not.toMatch(/GRANT\s+DELETE/i);
  });

  it("bounds the retention window and only removes finished sessions", () => {
    expect(sql).toContain("p_retain_days < 1 OR p_retain_days > 3650");
    // Expired or revoked beyond retention: never a live session.
    expect(sql).toContain("session.expires_at < v_cutoff");
    expect(sql).toContain("session.revoked_at < v_cutoff");
  });

  it("clears the provider binding before the session it references", () => {
    const bindingDelete = sql.indexOf(
      "DELETE FROM circles_admin.supabase_sessions"
    );
    const sessionDelete = sql.indexOf(
      "DELETE FROM circles_admin.sessions session"
    );
    expect(bindingDelete).toBeGreaterThan(-1);
    expect(sessionDelete).toBeGreaterThan(bindingDelete);
  });

  it("does not fail the migration when no scheduler is installed", () => {
    expect(sql).toContain("pg_extension WHERE extname = 'pg_cron'");
    expect(sql).toContain("RAISE WARNING");
  });
});
