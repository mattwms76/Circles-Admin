// Author: Grok
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  new URL(
    "../../integration/prepared-approved-products-20261205/009_native_circle_pause.sql",
    import.meta.url
  ),
  "utf8"
);
const body = source.split(
  "CREATE FUNCTION circles_admin.native_circle_set_paused("
)[1];

describe("G14 prepared installer static contract (actual SQL is separately rehearsed)", () => {
  it("uses seven authenticated contexts plus desired int/boolean state and a sealed void function", () => {
    expect(body).toContain(
      "p_request_id uuid,p_request_digest text,p_note text,p_circle_id integer,p_value boolean"
    );
    expect(body).toContain("RETURNS void LANGUAGE plpgsql SECURITY DEFINER");
    expect(body).toContain(
      "SET search_path=pg_catalog,circles_admin,circles_app"
    );
    expect(source).toContain("TO circles_admin_runtime;");
    expect(source).not.toContain(
      "GRANT UPDATE (paused) ON circles_app.circles TO circles_app_runtime"
    );
    expect(source).not.toContain(
      "GRANT UPDATE (paused) ON circles_app.circles TO circles_admin_runtime"
    );
  });
  it("locks compatible fresh source authority then circle/leases/streams in lifecycle order", () => {
    expect(body).toContain("FOR UPDATE OF o,s FOR NO KEY UPDATE OF u");
    expect(body).toContain(
      "actor.operator_role NOT IN ('owner','admin') OR actor.source_role<>'admin'"
    );
    const parent = body.indexOf("PERFORM 1 FROM circles_app.circles");
    const leases = body.indexOf('INSERT INTO circles_app."activeHostLeases"');
    const streams = body.indexOf(
      'ORDER BY "hostId", "createdAt" DESC,id DESC FOR UPDATE'
    );
    expect(parent).toBeGreaterThan(0);
    expect(leases).toBeGreaterThan(parent);
    expect(streams).toBeGreaterThan(leases);
  });
  it("acknowledges prior desired state receipts without redispatch and audits source termination atomically", () => {
    expect(body).toContain(
      "prior.request_metadata->'metadata'->'paused' IS DISTINCT FROM to_jsonb(p_value)"
    );
    expect(body.indexOf("RETURN;")).toBeLessThan(
      body.indexOf("IF p_value THEN")
    );
    expect(body).toContain("'externalTermination','post-commit-eventual'");
    expect(body).toContain("'endedStreamIds',to_jsonb(ended_ids)");
    expect(body).not.toContain("LiveKit");
    expect(body).not.toContain("UPDATE circles_app.posts");
  });
  it("admits only the actual pinned G08 helper and restores its exact prior inert edge", () => {
    expect(source).toContain(
      "31164dee5f40749bc9ddcd42834b8cfd8c1ddce0c78b1ae20b8f80227f2784b0"
    );
    expect(source).toContain("exact G08 predecessor helper drift");
    expect(source).toContain("WITH ADMIN FALSE, INHERIT FALSE, SET FALSE");
    expect(source).toContain("prior inert G08 self-edge was not restored");
  });
});
