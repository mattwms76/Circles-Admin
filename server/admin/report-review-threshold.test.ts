// Author: Grok
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { AdminQueryClient } from "./types";
import {
  REPORT_REVIEW_THRESHOLD_BODY_SHA256,
  REPORT_REVIEW_THRESHOLD_DEFINITION_SHA256,
  deriveAdminReportReviewFlag,
  readReportReviewThresholdReadiness,
  validReportReviewThreshold,
} from "./report-review-threshold";
const sql = readFileSync(
  new URL(
    "../../integration/prepared-approved-products-20261205/007_report_review_threshold.sql",
    import.meta.url
  ),
  "utf8"
);
const prosrc = sql.split("AS $reader$")[1].split("$reader$;")[0];
// pg_get_functiondef output format observed in actual PG17 rehearsal, independently body-pinned.
const definition =
  "CREATE OR REPLACE FUNCTION circles_admin.read_mobile_report_review_threshold_v1()\n RETURNS integer\n LANGUAGE plpgsql\n SECURITY DEFINER\n SET search_path TO 'pg_catalog', 'circles_admin'\nAS $function$" +
  prosrc +
  "$function$\n";
const roleName = "circles_admin_report_threshold_reader";
type Metadata = { rows: Record<string, unknown>[] };
function fixture(): Metadata[] {
  return [
    {
      rows: [
        Object.fromEntries([
          ...[
            "rolcanlogin",
            "rolsuper",
            "rolcreatedb",
            "rolcreaterole",
            "rolinherit",
            "rolreplication",
            "rolbypassrls",
            "schema_create",
            "table_select",
            "table_write",
            "app_columns",
            "app_table",
          ].map(k => [k, false]),
          ...[
            "schema_usage",
            "singleton_select",
            "value_select",
            "relrowsecurity",
            "relforcerowsecurity",
          ].map(k => [k, true]),
        ]),
      ],
    },
    {
      rows: [
        {
          args: "",
          result: "integer",
          prosecdef: true,
          provolatile: "v",
          prokind: "f",
          proconfig: ["search_path=pg_catalog, circles_admin"],
          prosrc,
          definition,
          proisstrict: false,
          proleakproof: false,
          proparallel: "u",
          proretset: false,
          pronargdefaults: 0,
          lanname: "plpgsql",
          owner: roleName,
          app_execute: true,
          acl_exact: true,
        },
      ],
    },
    {
      rows: [
        {
          role_name: roleName,
          member_name: "postgres",
          admin_option: true,
          inherit_option: false,
          set_option: false,
        },
      ],
    },
    {
      rows: [
        {
          nspname: "circles_admin",
          proname: "read_mobile_report_review_threshold_v1",
        },
      ],
    },
    {
      rows: ["singleton", "value"].map(column_name => ({
        nspname: "circles_admin",
        relname: "settings",
        column_name,
        privilege_type: "SELECT",
        is_grantable: false,
      })),
    },
    {
      rows: [
        {
          nspname: "circles_admin",
          privilege_type: "USAGE",
          is_grantable: false,
          owner: "postgres",
        },
      ],
    },
    {
      rows: [
        {
          nspname: "circles_admin",
          relname: "settings",
          polname: "circles_admin_report_threshold_reader_select",
          polcmd: "r",
          polpermissive: true,
          expression: "(singleton = true)",
          no_check: true,
          role_exact: true,
        },
      ],
    },
    { rows: [{ threshold: 3, threshold_text: "3" }] },
  ];
}
function client(results: Metadata[]): AdminQueryClient {
  const query = vi.fn();
  for (const result of results) query.mockResolvedValueOnce(result);
  return { query };
}
describe("G07 fresh independent exact threshold enablement", () => {
  it("derives current source flags without zero/default fallback or reopening final work", () => {
    expect(deriveAdminReportReviewFlag("open", 3, 3).reviewRequired).toBe(true);
    expect(deriveAdminReportReviewFlag("open", 2, 3).reviewRequired).toBe(
      false
    );
    expect(
      deriveAdminReportReviewFlag("open", 3, null).reviewRequired
    ).toBeNull();
    expect(
      deriveAdminReportReviewFlag("open", "3", 3).reviewRequired
    ).toBeNull();
    expect(
      deriveAdminReportReviewFlag("open", null, 3).currentOpenReportCount
    ).toBeNull();
    for (const status of ["kept", "removed", "actioned", "dismissed"]) {
      expect(deriveAdminReportReviewFlag(status, 100, 1)).toEqual({
        reviewRequired: false,
        reviewThreshold: 1,
        currentOpenReportCount: null,
      });
    }
  });
  it("pins actual rehearsed body and complete function definition", () => {
    expect(createHash("sha256").update(prosrc).digest("hex")).toBe(
      REPORT_REVIEW_THRESHOLD_BODY_SHA256
    );
    expect(createHash("sha256").update(definition).digest("hex")).toBe(
      REPORT_REVIEW_THRESHOLD_DEFINITION_SHA256
    );
  });
  it("accepts exact bounded metadata without any G06 receipt or opt-in", async () => {
    const c = client(fixture());
    expect(await readReportReviewThresholdReadiness(c)).toEqual({
      ready: true,
      contract: "circles-report-review-threshold-v1",
      threshold: 3,
      issues: [],
    });
    for (const [text] of vi.mocked(c.query).mock.calls)
      expect(text).toMatch(/LIMIT\s+(?:2|64)/i);
    const functionQuery = vi.mocked(c.query).mock.calls[1][0];
    expect(functionQuery).toMatch(/count\(\*\)=2/);
    expect(functionQuery).toMatch(/a\.grantor<>p\.proowner/);
  });
  it("does not cache success or expose defaults on failure", async () => {
    const c = client(fixture());
    expect((await readReportReviewThresholdReadiness(c)).ready).toBe(true);
    vi.mocked(c.query).mockRejectedValue(new Error("unavailable"));
    expect(await readReportReviewThresholdReadiness(c)).toMatchObject({
      ready: false,
      threshold: null,
    });
  });
  it.each([0, 101, 1.2, "3", null])("rejects invalid integer %s", value =>
    expect(validReportReviewThreshold(value)).toBe(false)
  );
  it.each([0, 1, 3, 4, 5, 6, 7])(
    "rejects missing metadata result %s",
    async index => {
      const values = fixture();
      values[index] = { rows: [] };
      expect(
        (await readReportReviewThresholdReadiness(client(values))).ready
      ).toBe(false);
    }
  );
  it("accepts absence of inert creator ADMIN edge, never executable membership", async () => {
    const values = fixture();
    values[2] = { rows: [] };
    expect(
      (await readReportReviewThresholdReadiness(client(values))).ready
    ).toBe(true);
  });
  it.each([
    ["proisstrict", true],
    ["proleakproof", true],
    ["proparallel", "s"],
    ["proretset", true],
    ["pronargdefaults", 1],
    ["acl_exact", false],
    ["definition", definition + "-- drift"],
    ["prosrc", prosrc + "-- drift"],
    ["app_execute", false],
    ["proconfig", ["search_path=public"]],
  ])("rejects exact function or ACL drift %s", async (key, value) => {
    const values = fixture();
    values[1].rows[0][String(key)] = value;
    expect(
      await readReportReviewThresholdReadiness(client(values))
    ).toMatchObject({ ready: false, threshold: null });
  });
  it("rejects executable membership, extra grants, policy drift and noncanonical threshold", async () => {
    for (const change of [
      (v: Metadata[]) => {
        v[2].rows[0].set_option = true;
      },
      (v: Metadata[]) => {
        v[4].rows.push(...v[4].rows);
      },
      (v: Metadata[]) => {
        v[6].rows[0].role_exact = false;
      },
      (v: Metadata[]) => {
        v[7].rows[0].threshold_text = "3.0";
      },
    ]) {
      const values = fixture();
      change(values);
      expect(
        await readReportReviewThresholdReadiness(client(values))
      ).toMatchObject({ ready: false, threshold: null });
    }
  });
});
