// Author: Grok
import { describe, expect, it, vi } from "vitest";
import {
  APPROVED_PRODUCTS_MOBILE_SCHEMA,
  SOURCE_B22_MOBILE_SCHEMA,
  schemaForSourceColumns,
} from "@shared/mobile-schema-current";
import { compareSourceContract, executeNativeAction } from "./parity-service";
import {
  NATIVE_COHORT_CONTRACTS,
  installedNativeCohorts,
  nativeBodyIssues,
  variant,
} from "./parity-capability-cohorts";
import type { AdminIdentity, AdminTransactionalPool } from "./types";
type Row = Record<string, unknown>;
function sourceRows() {
  const schema = APPROVED_PRODUCTS_MOBILE_SCHEMA;
  return {
    tables: schema.tables.map(table => ({
      table_name: table.table_name,
      rls_enabled: table.rls_enabled,
      rls_forced: table.rls_forced,
    })),
    columns: schema.tables.flatMap(table =>
      table.columns.map(column => ({
        table_name: table.table_name,
        ...column,
        max_length: column.maxLength,
      }))
    ),
    constraints: schema.tables.flatMap(table =>
      table.constraints.map(constraint => ({ ...constraint }))
    ),
    policies: schema.tables.flatMap(table =>
      table.policies.map(policy => ({ ...policy }))
    ),
    enums: schema.enums.map(item => ({ ...item })),
    indexes: schema.tables.flatMap(table =>
      table.indexes.map(index => ({ ...index, is_valid: true, is_ready: true }))
    ),
  };
}
function completeBodies(): Row[] {
  return Object.entries(NATIVE_COHORT_CONTRACTS.contracts).map(
    ([name, contract]) => {
      const group = [
        "native_assert_replay",
        "native_post_restore",
        "native_post_removal_hold",
      ].includes(name)
        ? "G11"
        : contract.group === "base"
          ? "app-binding004"
          : contract.group;
      const value = variant(name, group)!;
      return {
        proname: name,
        argument_names: value.argumentNames,
        body_sha256: value.bodySha256,
        definition_sha256: value.definitionSha256,
        return_type: value.returnType,
        language_name: value.language,
        provolatile: value.volatility,
        pronargdefaults: 0,
        proisstrict: false,
        proleakproof: false,
        proparallel: "u",
        proretset: name === "native_require_actor",
      };
    }
  );
}
const productNames = [
  "native_user_set_verification",
  "native_circle_set_paused",
  "native_assert_product_replay",
  "native_assert_report_threshold_authority",
];
describe("approved product exact source and provenance (pure contract tests)", () => {
  it("accepts exactly the whole actual source-plus0062 column cohort", () => {
    const rows = sourceRows();
    expect(schemaForSourceColumns(rows.columns)).toBe(
      APPROVED_PRODUCTS_MOBILE_SCHEMA
    );
    expect(compareSourceContract(rows)).toEqual([]);
  });
  it("preserves exact current49 no-field selection rather than marking products installed", () => {
    const rows = sourceRows();
    rows.columns = rows.columns.filter(
      column => !["operatorVerified", "paused"].includes(column.name)
    );
    expect(schemaForSourceColumns(rows.columns)).toBe(SOURCE_B22_MOBILE_SCHEMA);
    expect(compareSourceContract(rows)).toEqual([]);
  });
  it.each(["operatorVerified", "paused"])(
    "one %s marker selects the entire successor and rejects partial installation",
    field => {
      const rows = sourceRows();
      rows.columns = rows.columns.filter(column => column.name !== field);
      expect(schemaForSourceColumns(rows.columns)).toBe(
        APPROVED_PRODUCTS_MOBILE_SCHEMA
      );
      expect(compareSourceContract(rows).join("\n")).toContain(
        "missing column"
      );
    }
  );
  it.each(["operatorVerified", "paused"])(
    "rejects %s default/nullability/type/identity/underlying-type drift",
    field => {
      for (const [key, value] of Object.entries({
        default: "true",
        nullable: "YES",
        type: "text",
        identity: "ALWAYS",
        udt_name: "text",
        udt_schema: "public",
      })) {
        const rows = sourceRows();
        const column = rows.columns.find(item => item.name === field)!;
        Object.assign(column, { [key]: value });
        expect(compareSourceContract(rows).length, key).toBeGreaterThan(0);
      }
    }
  );
  it("rejects an arbitrary extra field without relaxing approved product metadata", () => {
    const rows = sourceRows();
    rows.columns.push({
      ...rows.columns[0],
      name: "unapprovedExtra",
      table_name: "users",
    });
    expect(compareSourceContract(rows).join("\n")).toContain(
      "unexpected column"
    );
  });
  it("rejects loss of FORCE RLS on a product parent", () => {
    const rows = sourceRows();
    rows.tables.find(table => table.table_name === "users")!.rls_forced = false;
    expect(compareSourceContract(rows).join("\n")).toContain("RLS force");
  });
  it("accepts the sole badge policy successor but rejects simultaneous old/new restrictive policies", () => {
    const rows = sourceRows();
    const old = rows.policies.find(
      policy => policy.policyname === "circles_admin_native_users_lock_only"
    )!;
    rows.policies = rows.policies.filter(policy => policy !== old);
    rows.policies.push({
      ...old,
      policyname: "circles_admin_native_users_badge_only",
      with_check: "true",
    });
    expect(compareSourceContract(rows)).toEqual([]);
    rows.policies.push(old);
    expect(compareSourceContract(rows).length).toBeGreaterThan(0);
  });
  it("accepts all exact complete product bodies only with the retained safety dependencies", () => {
    const rows = completeBodies();
    const cohorts = installedNativeCohorts(rows);
    expect([...cohorts].sort()).toEqual(
      [
        "G08",
        "G09",
        "G10",
        "G11",
        "G13",
        "G14",
        "productReplay",
        "thresholdAuthority",
      ].sort()
    );
    expect(nativeBodyIssues(rows, cohorts)).toEqual([]);
  });
  for (const name of productNames) {
    it.each([
      "argument_names",
      "body_sha256",
      "definition_sha256",
      "return_type",
      "language_name",
      "provolatile",
      "pronargdefaults",
      "proisstrict",
      "proleakproof",
      "proparallel",
      "proretset",
    ])(
      `rejects ${name} %s drift rather than using names as activation`,
      key => {
        const rows = completeBodies();
        rows.find(row => row.proname === name)![key] =
          key === "pronargdefaults" ? 1 : "drift";
        expect(
          nativeBodyIssues(rows, installedNativeCohorts(rows)).length
        ).toBeGreaterThan(0);
      }
    );
  }
  it.each(["native_user_set_verification", "native_circle_set_paused"])(
    "rejects product replay with missing dependency %s",
    name => {
      const rows = completeBodies().filter(row => row.proname !== name);
      expect(nativeBodyIssues(rows, installedNativeCohorts(rows))).toContain(
        "Product replay requires both exact approved badge/pause bundles"
      );
    }
  );
  it("rejects products whose exact G09/G10/G11 dependencies are absent", () => {
    const rows = completeBodies().filter(row =>
      productNames.includes(String(row.proname))
    );
    expect(nativeBodyIssues(rows, installedNativeCohorts(rows))).toContain(
      "Approved product actions require exact G09/G10/G11 dependencies"
    );
  });
});
const actor: AdminIdentity = {
  id: "17",
  operatorId: "52c7c3e4-1b50-4b15-9cc7-9d55b1db4b7b",
  name: "Synthetic",
  email: "fixture@example.invalid",
  role: "admin",
  openId: "fixture-source",
  isPlatformAdmin: true,
  sessionFingerprint: "a".repeat(64),
  expiresAt: new Date(Date.now() + 60_000),
};
const requestId = "7f5c944b-4681-4ec5-b6d2-2b30f5c7c260";
describe("strict approved product native parser (before any DB connection)", () => {
  for (const [type, field] of [
    ["user.verification", "userId"],
    ["circle.pause", "circleId"],
  ] as const) {
    it.each([undefined, null, "true", 1, 0, [], {}])(
      `${type} refuses desired value %j without coercion`,
      async value => {
        const connect = vi.fn(async () => {
          throw new Error("must not connect");
        });
        const pool: AdminTransactionalPool = {
          connect,
          query: async () => {
            throw new Error("must not query");
          },
        };
        await expect(
          executeNativeAction(
            pool,
            actor,
            { type, [field]: "2", value, note: "Reviewed product state" },
            requestId
          )
        ).rejects.toMatchObject({ status: 400 });
        expect(connect).not.toHaveBeenCalled();
      }
    );
    it.each(["0", "-1", "02", "2.0", "2e0", "2147483648"])(
      `${type} refuses malformed/out-of-range target %s`,
      async target => {
        const connect = vi.fn(async () => {
          throw new Error("must not connect");
        });
        const pool: AdminTransactionalPool = {
          connect,
          query: async () => {
            throw new Error("must not query");
          },
        };
        await expect(
          executeNativeAction(
            pool,
            actor,
            {
              type,
              [field]: target,
              value: true,
              note: "Reviewed product state",
            },
            requestId
          )
        ).rejects.toMatchObject({ status: 400 });
        expect(connect).not.toHaveBeenCalled();
      }
    );
    it(`${type} rejects injected actor authority fields`, async () => {
      const connect = vi.fn(async () => {
        throw new Error("must not connect");
      });
      const pool: AdminTransactionalPool = {
        connect,
        query: async () => {
          throw new Error("must not query");
        },
      };
      await expect(
        executeNativeAction(
          pool,
          actor,
          {
            type,
            [field]: "2",
            value: true,
            note: "Reviewed product state",
            operatorId: actor.operatorId,
          },
          requestId
        )
      ).rejects.toMatchObject({ status: 400 });
      expect(connect).not.toHaveBeenCalled();
    });
  }
});
