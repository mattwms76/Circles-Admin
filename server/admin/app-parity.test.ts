import { describe, expect, it } from "vitest";
import inventory from "../../shared/app-capabilities.generated.json";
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
      "199224560485407047832dea0d0a873cbabcd78e"
    );
    expect(inventory.appTree).toBe("26e8ea529beda7701ea9b8ccab84e1bf5b58f061");
    expect(inventory.codeBaseline).toBe(inventory.appCommit);
    expect(inventory.modules).toHaveLength(66);
    expect(inventory.schemaSql).toHaveLength(15);
  });

  it("covers every composed router and explicit ordinary HTTP transport without duplicates", () => {
    expect(inventory.capabilities).toHaveLength(84);
    expect(
      inventory.capabilities.filter(item => item.transport === "trpc")
    ).toHaveLength(70);
    expect(
      inventory.capabilities.filter(item => item.transport === "rest")
    ).toHaveLength(14);
    expect(new Set(inventory.capabilities.map(item => item.id)).size).toBe(84);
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
    expect(captured.nativeOperations).toBe(8);
    expect(captured.privacyBoundaries).toBe(84);
    expect(captured.runtimeSourceReady).toBe(false);
    expect(captured.runtimeNativeReady).toBe(false);
    expect(captured.deploymentParityVerified).toBe(false);
    expect(captured.identityCoverage).toEqual({
      ordinaryEmailCapabilities: 4,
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
});
