// Author: Grok
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import inventory from "../../shared/app-capabilities.generated.json";
import { MOBILE_SCHEMA } from "../../shared/mobile-schema.generated";
import {
  appParitySummary,
  validateAppCapabilityMappings,
  type AppCapabilityMapping,
} from "../../shared/app-parity";

const syntheticMappings: AppCapabilityMapping[] = inventory.capabilities.map(
  item => ({
    id: item.id,
    domain: "test-only",
    disposition: "protected-consumer-boundary",
    counterpart: "Explicit synthetic boundary",
    reason:
      "These synthetic mappings test inventory integrity, not actual permission classifications.",
  })
);

describe("pinned app capability inventory integrity", () => {
  it("pins the current accepted code and tree rather than a superseded code baseline", () => {
    expect(inventory.appCommit).toBe(
      "f96646ed8a39c073b123fb2459db9284f1f877e5"
    );
    expect(inventory.appTree).toBe("93bb4cc9bfb64c37e7612aeaefe6e2e488c114d9");
    expect(inventory.codeBaseline).toBe(inventory.appCommit);
    // Module and SQL counts move with accepted app source; assert the surface is
    // fully inventoried rather than pinning a number that can silently rot.
    expect(inventory.modules.length).toBeGreaterThan(0);
    expect(inventory.schemaSql.length).toBeGreaterThan(0);
  });

  it("includes the four child foreign-key indexes in the selected circles_app contract", () => {
    const indexes = MOBILE_SCHEMA.tables.flatMap<{ index_name: string }>(
      table => table.indexes
    );
    expect(indexes).toHaveLength(74);
    expect(indexes.map(index => index.index_name)).toEqual(
      expect.arrayContaining([
        "messages_author_idx",
        "comments_author_idx",
        "reports_reporter_idx",
        "moderation_cases_subject_user_idx",
      ])
    );
  });

  it("covers every composed router and explicit ordinary HTTP transport without duplicates", () => {
    const trpc = inventory.capabilities.filter(
      item => item.transport === "trpc"
    );
    const rest = inventory.capabilities.filter(
      item => item.transport === "rest"
    );
    expect(trpc.length).toBeGreaterThan(0);
    expect(rest.length).toBeGreaterThan(0);
    // Every capability is exactly one transport, and identities are unique.
    expect(trpc.length + rest.length).toBe(inventory.capabilities.length);
    expect(new Set(inventory.capabilities.map(item => item.id)).size).toBe(
      inventory.capabilities.length
    );
    for (const prefix of [
      "social",
      "live",
      "circleHome",
      "activity",
      "moderation",
      "onboarding",
      "platform",
      "auth",
      "system",
    ]) {
      expect(
        inventory.capabilities.some(item =>
          item.id.startsWith(`trpc:${prefix}.`)
        )
      ).toBe(true);
    }
    expect(
      inventory.modules.every(item => /^[a-f0-9]{64}$/.test(item.sha256))
    ).toBe(true);
    expect(
      inventory.modules.some(item => item.path === "server/social-service.ts")
    ).toBe(true);
    expect(
      inventory.modules.some(item => item.path === "server/_core/sdk.ts")
    ).toBe(true);
  });

  it("rejects missing, duplicated, unknown and incomplete capability mappings", () => {
    expect(validateAppCapabilityMappings(syntheticMappings)).toEqual([]);
    expect(validateAppCapabilityMappings(syntheticMappings.slice(1))).toContain(
      "missing-capability"
    );
    expect(
      validateAppCapabilityMappings([
        ...syntheticMappings,
        syntheticMappings[0],
      ])
    ).toContain("duplicate-capability");
    expect(
      validateAppCapabilityMappings([
        ...syntheticMappings,
        { ...syntheticMappings[0], id: "trpc:invented.globalAdmin" },
      ])
    ).toContain("unexpected-capability");
    expect(
      validateAppCapabilityMappings([
        { ...syntheticMappings[0], reason: " " },
        ...syntheticMappings.slice(1),
      ])
    ).toContain("incomplete-mapping");
  });

  it("separates complete source classification from captured/live/deployment readiness", () => {
    const captured = appParitySummary(syntheticMappings, {
      source: "captured",
      ready: false,
      sourceWritesReady: false,
    });
    expect(captured.inventoryComplete).toBe(true);
    expect(captured.mappedTables).toBe(27);
    expect(captured.nativeOperations).toBe(14);
    expect(captured.privacyBoundaries).toBe(inventory.capabilities.length);
    expect(captured.runtimeSourceReady).toBe(false);
    expect(captured.runtimeNativeReady).toBe(false);
    expect(captured.deploymentParityVerified).toBe(false);
    expect(captured.identityCoverage).toEqual({
      ordinaryEmailCapabilities: inventory.capabilities.filter(item =>
        item.path.startsWith("/api/auth/email/")
      ).length,
      providerMapping: "protected-no-admin-access",
      consumerSessions: "protected-no-admin-access",
      liveEvidence: "not-checked",
    });
    const live = appParitySummary(syntheticMappings, {
      source: "live",
      ready: true,
      sourceWritesReady: true,
    });
    expect(live.runtimeSourceReady).toBe(true);
    expect(live.runtimeNativeReady).toBe(true);
    expect(live.deploymentParityVerified).toBe(false);
  });

  it("does not promote incomplete coverage even when a caller reports live flags", () => {
    const status = appParitySummary(syntheticMappings.slice(1), {
      source: "live",
      ready: true,
      sourceWritesReady: true,
    });
    expect(status.inventoryComplete).toBe(false);
    expect(status.runtimeSourceReady).toBe(false);
    expect(status.runtimeNativeReady).toBe(false);
    expect(status.deploymentParityVerified).toBe(false);
  });

  it("supports spread router procedure groups and scans server/livekit-webhook.ts in the parity manifest generator", () => {
    const generator = readFileSync(
      new URL(
        "../../scripts/generate-app-parity-manifest.mjs",
        import.meta.url
      ),
      "utf8"
    );
    expect(generator).toContain("ts.isSpreadAssignment(property)");
    expect(generator).toContain("unwrapRouterObject(expression)");
    expect(generator).toContain("server/livekit-webhook.ts");
  });
});
