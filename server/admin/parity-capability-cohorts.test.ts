// Author: Grok
import { describe, expect, it } from "vitest";
import {
  NATIVE_COHORT_CONTRACTS,
  NATIVE_POLICY_OVERLAY_CONTRACTS,
  installedNativeCohorts,
  nativeBodyIssues,
  variant,
  approvedNativePolicyOverlays,
  nativeDependencyCatalogIssues,
} from "./parity-capability-cohorts";
import { isReadBoundaryCapabilityIssue } from "./parity-capabilities";
import type { AdminQueryClient } from "./types";

type Row = Record<string, unknown>;
function row(name: string, cohort: string): Row {
  const v = variant(name, cohort)!;
  return {
    proname: name,
    argument_names: v.argumentNames,
    body_sha256: v.bodySha256,
    definition_sha256: v.definitionSha256,
    return_type: v.returnType,
    language_name: v.language,
    provolatile: v.volatility,
    pronargdefaults: 0,
    proisstrict: false,
    proleakproof: false,
    proparallel: "u",
    proretset: name === "native_require_actor",
  };
}
function completed(hold = false): Row[] {
  const rows = Object.entries(NATIVE_COHORT_CONTRACTS.contracts)
    .filter(
      ([, contract]) =>
        !["G13", "G14", "productReplay", "thresholdAuthority"].includes(
          contract.group
        )
    )
    .map(([name, contract]) => {
      const cohort =
        name === "native_moderation_resolve" && hold
          ? "historical-hold001"
          : [
                "native_assert_replay",
                "native_post_restore",
                "native_post_removal_hold",
              ].includes(name)
            ? "G11"
            : contract.group === "base"
              ? "app-binding004"
              : contract.group;
      return row(name, cohort);
    });
  return rows;
}
describe("exact native body provenance and cohorts", () => {
  it("accepts exact finite no-hold and historical-hold current worker bodies", () => {
    for (const hold of [false, true]) {
      const rows = completed(hold);
      const cohorts = installedNativeCohorts(rows);
      expect([...cohorts].sort()).toEqual(
        hold
          ? ["G08", "G09", "G10", "G11", "hold"]
          : ["G08", "G09", "G10", "G11"]
      );
      expect(nativeBodyIssues(rows, cohorts)).toEqual([]);
    }
  });
  it("does not infer G11 or historical hold from routine names", () => {
    const rows = [
      { proname: "native_assert_replay" },
      { proname: "native_post_restore" },
      { proname: "native_post_removal_hold" },
    ];
    expect(installedNativeCohorts(rows).size).toBe(0);
    expect(nativeBodyIssues(rows, new Set()).join("\n")).toContain(
      "body definition differs"
    );
  });
  it("does not relabel immutable old004 and hold001 hashes as G11 approvals", () => {
    expect(
      variant("native_assert_replay", "app-binding004")!.bodySha256
    ).not.toBe(variant("native_assert_replay", "G11")!.bodySha256);
    expect(
      variant("native_post_restore", "historical-hold001")!.bodySha256
    ).not.toBe(variant("native_post_restore", "G11")!.bodySha256);
    const legacy =
      NATIVE_COHORT_CONTRACTS.contracts.native_post_restore.variants.find(
        v => v.cohort === "historical-hold001"
      )!;
    expect(legacy.sourceSqlPath).toBe(
      "integration/prepared-removal-hold-20261203/001_native_removal_hold.sql"
    );
  });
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
  ])("rejects %s drift on the same signature", key => {
    const rows = completed();
    rows.find(r => r.proname === "native_user_suspend")![key] =
      key === "pronargdefaults" ? 1 : "drift";
    expect(
      nativeBodyIssues(rows, installedNativeCohorts(rows)).length
    ).toBeGreaterThan(0);
  });
  it("requires complete exact G09/G10 dependencies for final G11", () => {
    const rows = completed().filter(
      r => !String(r.proname).startsWith("native_user_")
    );
    expect(nativeBodyIssues(rows, installedNativeCohorts(rows))).toContain(
      "G11: exact G09 dependency bundle is required"
    );
  });
  it("returns only finite explicit source-policy overlays", () => {
    expect(NATIVE_POLICY_OVERLAY_CONTRACTS).toHaveLength(24);
    const names = completed().map(r => String(r.proname));
    expect(approvedNativePolicyOverlays(names, { g11: true })).toHaveLength(21);
    expect(
      approvedNativePolicyOverlays(names, { g11: true, removalHold: true })
    ).toHaveLength(23);
    expect(approvedNativePolicyOverlays([])).toEqual([]);
  });
  it("classifies only private-read issues as source read-boundary blockers", () => {
    expect(
      isReadBoundaryCapabilityIssue(
        "Private read boundary: circles_app.userAgeRecords raw grant"
      )
    ).toBe(true);
    expect(
      isReadBoundaryCapabilityIssue(
        "native_user_suspend: body definition differs"
      )
    ).toBe(false);
  });
  it("never queries current dependency tables for the old27 base cohort", async () => {
    const client: AdminQueryClient = {
      async query() {
        throw new Error("must not query");
      },
    };
    await expect(
      nativeDependencyCatalogIssues(client, new Set())
    ).resolves.toEqual([]);
  });
  it("redacts fresh dependency-catalog failures rather than reporting successful zero", async () => {
    const client: AdminQueryClient = {
      async query() {
        throw new Error("private connection metadata");
      },
    };
    await expect(
      nativeDependencyCatalogIssues(client, new Set(["G08"]))
    ).resolves.toEqual([
      "Prepared native dependency catalog inspection is unavailable",
    ]);
  });
});
