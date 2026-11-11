import { describe, expect, it } from "vitest";
import { NATIVE_HOME_READ_CONTRACTS } from "./native-home-read-contract";
import { nativeHomeReadAvailable } from "./native-home-read-guard";
import { nativeCapabilityIssues } from "./parity-capabilities";
import type { AdminQueryClient, QueryResult } from "./types";

type Row = Record<string, unknown>;
function rows(): Row[] {
  return NATIVE_HOME_READ_CONTRACTS.map(contract => ({
    ...contract,
    proconfig: [...contract.proconfig],
  }));
}
function queryFor(metadata: Row[]): AdminQueryClient {
  return {
    async query<RowType extends Row>(
      text: string,
      values?: readonly unknown[]
    ): Promise<QueryResult<RowType>> {
      expect(text).toContain("LIMIT 8");
      expect(text).not.toMatch(
        /INSERT|UPDATE|DELETE|native_circle_home_read\(/
      );
      expect(values?.[0]).toBe("circles_admin");
      return { rows: metadata as RowType[] };
    },
  };
}

describe("optional native Home read capability", () => {
  it("accepts only the exact prepared read helper plus Home/scoped/provider authority", async () => {
    expect(await nativeHomeReadAvailable(queryFor(rows()))).toBe(true);
  });
  it("keeps the actual installed UPDATE-body Home unavailable", async () => {
    const metadata = rows();
    metadata.find(row => row.proname === "native_circle_home_read")!.body_md5 =
      "e4a32eb95f439921c483d47c48478987";
    expect(await nativeHomeReadAvailable(queryFor(metadata))).toBe(false);
  });
  for (const contract of NATIVE_HOME_READ_CONTRACTS) {
    it(`rejects missing ${contract.proname}`, async () => {
      expect(
        await nativeHomeReadAvailable(
          queryFor(rows().filter(row => row.proname !== contract.proname))
        )
      ).toBe(false);
    });
  }
  it.each([
    ["argtypes", "uuid, text, text"],
    ["body_md5", "0".repeat(32)],
    ["prosecdef", false],
    ["prosecdef", "true"],
    ["owner_name", "postgres"],
    ["provolatile", "s"],
    ["result_type", "jsonb"],
    ["language", "sql"],
    ["proconfig", ["search_path=public"]],
    [
      "proconfig",
      [
        "search_path=pg_catalog, circles_admin, circles_app",
        "row_security=off",
      ],
    ],
    [
      "acl",
      "{circles_admin_native_executor=X/circles_admin_native_executor,=X/circles_admin_native_executor}",
    ],
    [
      "acl",
      "{circles_admin_native_executor=X/circles_admin_native_executor,circles_admin_runtime=X/circles_admin_native_executor}",
    ],
    ["acl", "{circles_admin_native_executor=X*/circles_admin_native_executor}"],
  ])("rejects helper drift in %s", async (key, value) => {
    const metadata = rows();
    metadata[0]![key as string] = value;
    expect(await nativeHomeReadAvailable(queryFor(metadata))).toBe(false);
  });
  it("rejects an overloaded Home, including an exact good signature beside it", async () => {
    const metadata = rows();
    metadata.push({ ...metadata[1], argtypes: "uuid, text, text, integer" });
    expect(await nativeHomeReadAvailable(queryFor(metadata))).toBe(false);
  });
  it("rejects bounded catalog overflow", async () => {
    expect(
      await nativeHomeReadAvailable(queryFor([...rows(), ...rows()]))
    ).toBe(false);
  });
  it("fails closed without revealing inspection error details", async () => {
    const query: AdminQueryClient = {
      async query() {
        throw new Error("fixture catalog unavailable");
      },
    };
    expect(await nativeHomeReadAvailable(query)).toBe(false);
  });
});

function capabilitiesQuery(optional: Row[], owned: Row[]): AdminQueryClient {
  return {
    async query<RowType extends Row>(
      text: string
    ): Promise<QueryResult<RowType>> {
      // Other capability domains intentionally empty; assertions below isolate
      // the optional helper's admission without claiming global readiness.
      const metadata = text.includes("AS body_md5")
        ? optional
        : text.includes("WHERE owner.rolname = $1")
          ? owned
          : [];
      return { rows: metadata as RowType[] };
    },
  };
}
describe("optional Home helper does not create an unknown-callable false green", () => {
  it("absence does not add an optional-helper or unknown-helper write issue", async () => {
    const issues = await nativeCapabilityIssues(capabilitiesQuery([], []));
    expect(
      issues.some(issue => issue.includes("native_require_home_read_actor"))
    ).toBe(false);
    expect(issues).not.toContain(
      "Native executor owns an unexpected callable helper"
    );
  });
  it("accepts only the sealed exact internal helper in the executor allowlist", async () => {
    const helper: Row = {
      ...rows()[0],
      function_config: rows()[0]!.proconfig,
      public_execute: false,
      runtime_execute: false,
      named_execute_grantees: [],
    };
    const owned = [
      {
        schema_name: "circles_admin",
        proname: helper.proname,
        argtypes: helper.argtypes,
      },
    ];
    const issues = await nativeCapabilityIssues(
      capabilitiesQuery([helper], owned)
    );
    expect(
      issues.some(issue => issue.includes("native_require_home_read_actor"))
    ).toBe(false);
    expect(issues).not.toContain(
      "Native executor owns an unexpected callable helper"
    );
  });
  it("rejects a forged body under the allowed optional helper name", async () => {
    const helper: Row = { ...rows()[0], body_md5: "0".repeat(32) };
    expect(
      await nativeCapabilityIssues(
        capabilitiesQuery(
          [helper],
          [
            {
              schema_name: "circles_admin",
              proname: "native_require_home_read_actor",
              argtypes: "uuid, text, text, text",
            },
          ]
        )
      )
    ).toContain(
      "native_require_home_read_actor: exact read-safe helper contract differs"
    );
  });
  it("continues rejecting arbitrary executor-owned callable helpers", async () => {
    expect(
      await nativeCapabilityIssues(
        capabilitiesQuery(
          [],
          [
            {
              schema_name: "circles_admin",
              proname: "native_unknown",
              argtypes: "text",
            },
          ]
        )
      )
    ).toContain("Native executor owns an unexpected callable helper");
  });
});
