// Author: Grok
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

const root = new URL("../../", import.meta.url);
const text = (path: string) => readFileSync(new URL(path, root), "utf8");
const migration = text(
  "drizzle/migrations/0013_admin_review_assignment_origin.sql"
);
const runtime = text("server/admin/review-handoffs.ts");

// Source/unit assertions only. Actual SQL acceptance is the standalone owned
// PG17 rehearsal; no mocked ready=true row is claimed as SQL evidence here.
describe("approved G12 origin contract", () => {
  it("adds a validated conservative legacy origin without rewriting historical rows", () => {
    expect(migration).toContain(
      "ADD COLUMN claim_origin text NOT NULL DEFAULT 'legacy'"
    );
    expect(migration).toContain(
      "CHECK (claim_origin IN ('legacy', 'self', 'assigned'))"
    );
    expect(migration).not.toMatch(
      /\b(?:UPDATE|DELETE|INSERT)\s+(?:INTO\s+)?circles_admin\./i
    );
    expect(migration).not.toContain("NOT VALID");
  });
  it("does not extend table grants or provide origin UPDATE authority", () => {
    expect(migration).not.toMatch(
      /GRANT\s+.*\bON\s+(?:TABLE\s+)?circles_admin\.review_handoffs/i
    );
    expect(migration).toContain(
      "FROM PUBLIC, anon, authenticated, service_role, circles_admin_native_executor"
    );
    expect(migration).toContain("TO circles_admin_runtime");
  });
  it("keeps retention separate from request authentication and raw provider bindings private", () => {
    expect(migration).toContain("s.auth_provider = 'supabase'");
    expect(migration).toContain(
      "circles_admin.supabase_session_allowed(s.fingerprint::text)"
    );
    expect(migration).toContain(
      "RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER"
    );
    expect(migration).toContain("SET search_path = pg_catalog");
    expect(runtime).toContain("await requireReviewActor(");
    expect(runtime).toContain(
      "circles_admin.review_case_allowed($3::uuid, $4::text, $5::text"
    );
  });
  it("restricts session cleanup to explicit new self work while retaining candidate/source checks", () => {
    expect(runtime).toContain("handoff.claim_origin = 'self'");
    expect(runtime).toContain(
      "NOT circles_admin.review_handoff_has_valid_provider_session(handoff.assignee_operator_id)"
    );
    expect(runtime).toContain(
      "circles_admin.review_assignee_name(handoff.assignee_operator_id, handoff.circle_id, handoff.case_id) IS NULL"
    );
    expect(runtime).toContain("source_case.status = 'open'");
  });
  it("writes self/assigned explicitly and never converts an existing desired claim", () => {
    expect(runtime).toContain("VALUES ($1::int, $2::int, $3::uuid, 'self')");
    expect(runtime).toContain(
      "VALUES ($1::int, $2::int, $3::uuid, 'assigned')"
    );
    expect(runtime).toContain(
      "claimOrigin: claimOrigin(existingRow.claim_origin)"
    );
    expect(runtime).not.toMatch(/UPDATE\s+circles_admin\.review_handoffs/i);
  });
  it("requires five exact columns, a legacy default, validated exact constraint and pinned routines", () => {
    expect(runtime).toContain("NOT attribute.attisdropped) = 5");
    expect(runtime).toContain(
      "pg_get_expr(defaults.adbin,defaults.adrelid) = '''legacy''::text'"
    );
    expect(runtime).toContain("origin_check.convalidated");
    expect(runtime).toContain(
      "md5(predicate.prosrc) <> expected.source_digest"
    );
    expect(runtime).toContain(
      "predicate.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog']::text[]"
    );
  });
  it("does not clean mutable worksets on old or mismatched replay", () => {
    expect(
      runtime.indexOf("const replay = recordedHandoffOutcome")
    ).toBeLessThan(runtime.indexOf("await cleanupClosedHandoffs(client"));
    expect(runtime).toContain(
      "Never reconstruct a historical result from the mutable current workset"
    );
    expect(runtime).toContain('Object.hasOwn(item, "claimOrigin")');
  });
  it("keeps immutable 0004/0009 byte hashes unchanged", () => {
    const digest = (path: string) =>
      createHash("sha256").update(text(path)).digest("hex");
    // Pins are the pre-G12 current authorized source bytes, not a new history.
    expect(digest("drizzle/migrations/0004_admin_review_handoffs.sql")).toBe(
      "a18bda34abcd0b03f98ab3ddd35c420134c62701039232c30f8f12a87121cb43"
    );
    expect(digest("drizzle/migrations/0009_admin_review_assignment.sql")).toBe(
      "6b151f1fad26e3cf2426de17fdcc7c2a278627c70f2dae35fa5aa369d3d3c9e5"
    );
  });
});
