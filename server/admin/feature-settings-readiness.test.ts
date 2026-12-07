// Author: Grok
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  FEATURE_SETTINGS_CONTRACT,
  featureSettingsAcceptanceIssues,
  readFeatureSettingsReadiness,
  type FeatureSettingsRequirements,
} from "./feature-settings-readiness";
import type { AdminQueryClient, QueryResult } from "./types";

const expected = {
  sourceManifestSha256: "a".repeat(64),
  consumerArtifactSha256: "b".repeat(64),
  deploymentId: "synthetic-not-an-acceptance-receipt",
};
const requirements: FeatureSettingsRequirements = {
  enabled: "true",
  expected,
  acceptance: {
    ...expected,
    contract: FEATURE_SETTINGS_CONTRACT,
    acceptedAt: "2026-12-05T00:00:00Z",
    admissionSemantics: "statement-snapshot-not-commit-cancellation",
    externalStorageSemantics:
      "admission-and-claim-recheck-not-provider-rollback",
  },
};
const now = new Date("2026-12-05T13:00:00Z");
type Row = Record<string, unknown>;
function fixtures(): Row[][] {
  const body = readFileSync(
    new URL(
      "../../integration/prepared-cross-app-20261205/001_feature_settings.sql",
      import.meta.url
    ),
    "utf8"
  )
    .split("AS $reader$")[1]!
    .split("$reader$;")[0]!;
  return [
    [
      {
        rolcanlogin: false,
        rolsuper: false,
        rolcreatedb: false,
        rolcreaterole: false,
        rolinherit: false,
        rolreplication: false,
        rolbypassrls: false,
        schema_create: false,
        table_select: false,
        table_write: false,
        app_columns: false,
        app_table: false,
        schema_usage: true,
        singleton_select: true,
        value_select: true,
        relrowsecurity: true,
        relforcerowsecurity: true,
      },
    ],
    [
      {
        args: "",
        result: "jsonb",
        prosecdef: true,
        provolatile: "v",
        prokind: "f",
        lanname: "plpgsql",
        owner: "circles_admin_feature_reader",
        app_execute: true,
        acl_exact: true,
        proconfig: ["search_path=pg_catalog, circles_admin"],
        prosrc: body,
      },
    ],
    [],
    [{ nspname: "circles_admin", proname: "read_mobile_feature_settings_v2" }],
    ["singleton", "value"].map(column_name => ({
      nspname: "circles_admin",
      relname: "settings",
      column_name,
      privilege_type: "SELECT",
      is_grantable: false,
    })),
    [
      {
        polcmd: "r",
        polpermissive: true,
        expression: "(singleton = true)",
        no_check: true,
        role_exact: true,
      },
    ],
    [
      {
        value: {
          registrationsOpen: true,
          circleCreationEnabled: true,
          liveStreamingEnabled: true,
          maintenanceMode: false,
          maxUploadMb: 20,
          reportThreshold: 3,
        },
        max_upload_text: "20",
      },
    ],
  ];
}
function clientFor(data: Row[][]): AdminQueryClient & { calls: string[] } {
  let index = 0;
  const calls: string[] = [];
  return {
    calls,
    async query<Row extends Record<string, unknown>>(
      sql: string
    ): Promise<QueryResult<Row>> {
      calls.push(sql);
      return { rows: (data[index++] ?? []) as Row[] };
    },
  };
}

describe("G06 feature settings readiness (synthetic catalog results, not SQL proof)", () => {
  it("requires exact opt-in and independently supplied matching acceptance", () => {
    for (const enabled of [undefined, "TRUE", "false"]) {
      expect(
        featureSettingsAcceptanceIssues({ ...requirements, enabled }, now)
      ).not.toEqual([]);
    }
    expect(
      featureSettingsAcceptanceIssues(
        { ...requirements, acceptance: null },
        now
      )
    ).not.toEqual([]);
    expect(
      featureSettingsAcceptanceIssues({ ...requirements, expected: null }, now)
    ).not.toEqual([]);
    expect(featureSettingsAcceptanceIssues(requirements, now)).toEqual([]);
  });
  it("denies stale candidate, wrong target, future receipt and obsolete semantics", () => {
    for (const patch of [
      { sourceManifestSha256: "c".repeat(64) },
      { consumerArtifactSha256: "c".repeat(64) },
      { deploymentId: "different" },
      { acceptedAt: "2027-01-01T00:00:00Z" },
      { admissionSemantics: "commit-cancellation" },
      { externalStorageSemantics: "rollback" },
    ]) {
      const input = {
        ...requirements,
        acceptance: { ...requirements.acceptance!, ...patch },
      } as FeatureSettingsRequirements;
      expect(featureSettingsAcceptanceIssues(input, now)).not.toEqual([]);
    }
  });
  it("does not inspect the database when opt-in or evidence is absent", async () => {
    const client = clientFor(fixtures());
    expect(
      (
        await readFeatureSettingsReadiness(
          client,
          { ...requirements, enabled: undefined },
          now
        )
      ).ready
    ).toBe(false);
    expect(client.calls).toEqual([]);
  });
  it("accepts exact catalog metadata but does not enable anything or call the app-only function", async () => {
    const client = clientFor(fixtures());
    expect(
      (await readFeatureSettingsReadiness(client, requirements, now)).ready
    ).toBe(true);
    expect(client.calls).toHaveLength(7);
    for (const sql of client.calls) {
      expect(sql).toMatch(/LIMIT (2|64)/);
      expect(sql).not.toMatch(
        /\b(?:UPDATE|INSERT|DELETE|GRANT|FOR SHARE|FOR UPDATE)\b(?![,'])/
      );
      expect(sql).not.toContain(
        "SELECT circles_admin.read_mobile_feature_settings_v2()"
      );
    }
  });
  it.each([
    [0, "rolcanlogin", true],
    [0, "rolbypassrls", true],
    [0, "relforcerowsecurity", false],
    [0, "app_table", true],
    [0, "table_select", true],
    [1, "prosecdef", false],
    [1, "prosrc", "SELECT true"],
    [1, "owner", "postgres"],
    [1, "acl_exact", false],
    [1, "proconfig", ["search_path=public"]],
    [5, "expression", "true"],
  ])("fails closed on metadata drift %s/%s", async (index, key, value) => {
    const data = fixtures();
    data[index as number]![0]![key as string] = value;
    expect(
      (await readFeatureSettingsReadiness(clientFor(data), requirements, now))
        .ready
    ).toBe(false);
  });
  it("refuses overloads, reader memberships, unexpected grants and malformed values", async () => {
    for (const mutate of [
      (data: Row[][]) => data[1]!.push(data[1]![0]!),
      (data: Row[][]) => data[2]!.push({ roleid: 1, member: 2 }),
      (data: Row[][]) =>
        data[4]!.push({
          nspname: "circles_app",
          relname: "users",
          column_name: "email",
          privilege_type: "SELECT",
          is_grantable: false,
        }),
      (data: Row[][]) => {
        data[6]![0]!.value = { maxUploadMb: 21 };
      },
    ]) {
      const data = fixtures();
      mutate(data);
      expect(
        (await readFeatureSettingsReadiness(clientFor(data), requirements, now))
          .ready
      ).toBe(false);
    }
  });
  it("does not cache readiness and does not expose database errors", async () => {
    const client = clientFor(fixtures());
    expect(
      (await readFeatureSettingsReadiness(client, requirements, now)).ready
    ).toBe(true);
    expect(
      (await readFeatureSettingsReadiness(client, requirements, now)).ready
    ).toBe(false);
    const failing = {
      async query() {
        throw new Error("synthetic private detail");
      },
    };
    const denied = await readFeatureSettingsReadiness(
      failing,
      requirements,
      now
    );
    expect(denied.ready).toBe(false);
    expect(JSON.stringify(denied)).not.toContain("private detail");
  });
});

describe("current-owner reader creation edge", () => {
  const edge = {
    role_name: "circles_admin_feature_reader",
    member_name: "postgres",
    schema_owner: "postgres",
    admin_option: true,
    inherit_option: false,
    set_option: false,
  };
  it("allows only the inert schema-owner creator ADMIN edge without inherited or SET authority", async () => {
    const data = fixtures();
    data[2]!.push({ ...edge });
    expect(
      (await readFeatureSettingsReadiness(clientFor(data), requirements, now))
        .ready
    ).toBe(true);
  });
  it.each([
    { member_name: "circles_app_runtime" },
    { member_name: "circles_admin_runtime" },
    { role_name: "unreviewed_role" },
    { schema_owner: "unreviewed_owner" },
    { admin_option: false },
    { inherit_option: true },
    { set_option: true },
  ])("rejects any altered creator-edge field %j", async patch => {
    const data = fixtures();
    data[2]!.push({ ...edge, ...patch });
    expect(
      (await readFeatureSettingsReadiness(clientFor(data), requirements, now))
        .ready
    ).toBe(false);
  });
  it("rejects a second reader membership edge even when one creator edge is inert", async () => {
    const data = fixtures();
    data[2]!.push({ ...edge }, { ...edge });
    expect(
      (await readFeatureSettingsReadiness(clientFor(data), requirements, now))
        .ready
    ).toBe(false);
  });
});
