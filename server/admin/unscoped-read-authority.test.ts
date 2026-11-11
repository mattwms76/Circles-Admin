import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { unscopedReadAuthorityAvailable } from "./unscoped-read-authority";
import type { AdminQueryClient } from "./types";

const approved = {
  argtypes: "uuid, text, text, text, boolean",
  prosecdef: true,
  provolatile: "v",
  returns_boolean: true,
  body_md5: "baa7805e677fe084b97a70ce1ef0a61f",
  schema_owned: true,
  runtime_execute: true,
  unsafe_execute: false,
  function_config: ["search_path=pg_catalog, circles_admin, circles_app"],
};
function query(rows: Record<string, unknown>[]): AdminQueryClient {
  return { query: async () => ({ rows }) as never };
}

describe("unscoped read authority capability", () => {
  it("accepts only the prepared boolean shared-lock helper contract", async () => {
    expect(await unscopedReadAuthorityAvailable(query([approved]))).toBe(true);
  });
  it.each(
    [
      [],
      [approved, approved],
      [{ ...approved, argtypes: "uuid, text, text" }],
      [{ ...approved, prosecdef: false }],
      [{ ...approved, provolatile: "s" }],
      [{ ...approved, returns_boolean: false }],
      [{ ...approved, body_md5: "arbitrary-unlocked-body" }],
      [{ ...approved, schema_owned: false }],
      [{ ...approved, runtime_execute: false }],
      [{ ...approved, unsafe_execute: true }],
      [{ ...approved, unsafe_execute: null }],
      [{ ...approved, function_config: ["search_path=public"] }],
    ].map(rows => ({ rows }))
  )(
    "fails missing, overloaded or unsafe capability closed (%#)",
    async ({ rows }) => {
      expect(await unscopedReadAuthorityAvailable(query(rows))).toBe(false);
    }
  );
  it("does not disclose metadata driver errors", async () => {
    const client: AdminQueryClient = {
      query: async () => {
        throw new Error("private-detail");
      },
    };
    expect(await unscopedReadAuthorityAvailable(client)).toBe(false);
  });
  it("pins exact prepared SQL body, SHARE authority order and no source/raw expansion", () => {
    const sql = readFileSync(
      new URL(
        "../../integration/prepared-security-20261111/authority-unscoped-read.sql",
        import.meta.url
      ),
      "utf8"
    );
    const body = sql
      .split("AS $unscoped_read_allowed$")[1]!
      .split("$unscoped_read_allowed$;")[0]!;
    expect(createHash("md5").update(body).digest("hex")).toBe(
      approved.body_md5
    );
    expect(body.indexOf("FOR SHARE OF o, s")).toBeLessThan(
      body.indexOf("FOR SHARE OF u")
    );
    expect(body).not.toMatch(/FOR UPDATE|SELECT \*/);
    expect(sql).not.toMatch(
      /CREATE OR REPLACE|GRANT (?:SELECT|UPDATE|INSERT|DELETE)|ALTER POLICY|CREATE POLICY/i
    );
    expect(sql).toContain("already exists; refusing replacement");
    expect(sql).toContain("PostgreSQL 17");
  });
});
