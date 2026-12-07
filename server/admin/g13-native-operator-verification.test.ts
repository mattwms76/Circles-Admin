// Author: Grok
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const installer = readFileSync(
  new URL(
    "../../integration/prepared-approved-products-20261205/008_native_operator_verification.sql",
    import.meta.url
  ),
  "utf8"
);

describe("G13 prepared source contract (actual authority proof is the owned PG17 drill)", () => {
  it("uses the established seven arguments before target integer and desired boolean", () => {
    expect(installer).toContain(
      "p_operator_id uuid,p_open_id text,p_session_fingerprint text,p_app_id text,"
    );
    expect(installer).toContain(
      "p_request_id uuid,p_request_digest text,p_note text,p_user_id integer,p_value boolean"
    );
    expect(installer).toContain(
      "RETURNS void LANGUAGE plpgsql SECURITY DEFINER"
    );
    expect(installer).toContain(
      "SET search_path=pg_catalog,circles_admin,circles_app"
    );
  });
  it("requires fresh actor and provider authority before matching receipt lookup", () => {
    const body = installer.slice(
      installer.indexOf(
        "CREATE FUNCTION circles_admin.native_user_set_verification"
      )
    );
    expect(body.indexOf("native_require_actor(")).toBeLessThan(
      body.indexOf("FROM circles_admin.audit")
    );
    expect(body.indexOf("supabase_session_allowed(")).toBeLessThan(
      body.indexOf("FROM circles_admin.audit")
    );
    expect(body).toContain(
      "actor.operator_role NOT IN ('owner','admin') OR actor.source_role<>'admin'"
    );
    expect(body).toContain("p_user_id=actor.source_user_id");
    expect(body).toContain(
      "prior.request_metadata #> '{metadata,value}' IS DISTINCT FROM to_jsonb(p_value)"
    );
  });
  it("grants only badge DML and never changes authentication, source role or age", () => {
    expect(installer).toContain(
      'REVOKE UPDATE ("updatedAt") ON circles_app.users FROM circles_admin_native_executor'
    );
    expect(installer).toContain(
      'GRANT UPDATE ("operatorVerified") ON circles_app.users TO circles_admin_native_executor'
    );
    expect(installer).toContain(
      'UPDATE circles_app.users SET "operatorVerified"=p_value'
    );
    expect(installer).not.toMatch(
      /UPDATE\s+auth\.|UPDATE\s+circles_app\."userAgeRecords"|SET\s+role\s*=/i
    );
    expect(installer).toContain(
      "'meaning','operator-approved-not-identity-verification'"
    );
  });
});
