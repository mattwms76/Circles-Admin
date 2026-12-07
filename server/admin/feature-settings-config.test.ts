// Author: Grok
import { describe, expect, it } from "vitest";
import { getFeatureSettingsRequirements } from "./config";
import {
  FEATURE_SETTINGS_CONTRACT,
  featureSettingsAcceptanceIssues,
} from "./feature-settings-readiness";

// Synthetic evidence tests parser/binding only, not an operator-reviewed receipt.
const receipt = {
  contract: FEATURE_SETTINGS_CONTRACT,
  sourceManifestSha256: "a".repeat(64),
  consumerArtifactSha256: "b".repeat(64),
  deploymentId: "synthetic-unit-target",
  acceptedAt: "2026-12-01T00:00:00Z",
  admissionSemantics: "statement-snapshot-not-commit-cancellation",
  externalStorageSemantics: "admission-and-claim-recheck-not-provider-rollback",
};
const synthetic = {
  CIRCLES_ADMIN_FEATURE_SETTINGS_ENABLED: "true",
  CIRCLES_ADMIN_FEATURE_SETTINGS_REVIEWED_RECEIPT_JSON: JSON.stringify(receipt),
  CIRCLES_ADMIN_FEATURE_SETTINGS_VERIFIED_SOURCE_MANIFEST_SHA256:
    receipt.sourceManifestSha256,
  CIRCLES_ADMIN_FEATURE_SETTINGS_VERIFIED_CONSUMER_ARTIFACT_SHA256:
    receipt.consumerArtifactSha256,
  CIRCLES_ADMIN_FEATURE_SETTINGS_VERIFIED_DEPLOYMENT_ID: receipt.deploymentId,
};
const now = new Date("2026-12-05T00:00:00Z");
function issues(env: NodeJS.ProcessEnv) {
  return featureSettingsAcceptanceIssues(
    getFeatureSettingsRequirements(env),
    now
  );
}

describe("server-only feature settings review config", () => {
  it("defaults unaccepted and off without fabricated identity", () => {
    expect(getFeatureSettingsRequirements({})).toEqual({
      enabled: undefined,
      acceptance: null,
      expected: null,
    });
    expect(issues({})).not.toEqual([]);
  });
  it.each([undefined, "false", "TRUE", "1", " true "])(
    "requires exact-string opt-in %s",
    enabled => {
      expect(
        issues({
          ...synthetic,
          CIRCLES_ADMIN_FEATURE_SETTINGS_ENABLED: enabled,
        })
      ).not.toEqual([]);
    }
  );
  it("does not treat opt-in or expected identity presence as review", () => {
    expect(
      issues({ CIRCLES_ADMIN_FEATURE_SETTINGS_ENABLED: "true" })
    ).not.toEqual([]);
    expect(
      issues({
        ...synthetic,
        CIRCLES_ADMIN_FEATURE_SETTINGS_REVIEWED_RECEIPT_JSON: undefined,
      })
    ).not.toEqual([]);
  });
  it.each([
    "not json",
    "[]",
    "null",
    "{}",
    JSON.stringify({ ...receipt, ignored: true }),
    "x".repeat(4097),
  ])("rejects malformed/broad review config %s", raw => {
    const requirements = getFeatureSettingsRequirements({
      ...synthetic,
      CIRCLES_ADMIN_FEATURE_SETTINGS_REVIEWED_RECEIPT_JSON: raw,
    });
    expect(requirements.acceptance).toBeNull();
    expect(featureSettingsAcceptanceIssues(requirements, now)).not.toEqual([]);
  });
  it.each([
    "CIRCLES_ADMIN_FEATURE_SETTINGS_VERIFIED_SOURCE_MANIFEST_SHA256",
    "CIRCLES_ADMIN_FEATURE_SETTINGS_VERIFIED_CONSUMER_ARTIFACT_SHA256",
    "CIRCLES_ADMIN_FEATURE_SETTINGS_VERIFIED_DEPLOYMENT_ID",
  ])("requires separately verified exact identity %s", key => {
    expect(issues({ ...synthetic, [key]: undefined })).not.toEqual([]);
    expect(issues({ ...synthetic, [key]: "different" })).not.toEqual([]);
  });
  it("passes only matching synthetic receipt/independently supplied identity to semantic checker", () => {
    expect(issues(synthetic)).toEqual([]);
    for (const change of [
      { acceptedAt: "2026-12-06T00:00:00Z" },
      { admissionSemantics: "commit-cancellation" },
      { externalStorageSemantics: "provider-rollback" },
      { contract: "different" },
    ]) {
      expect(
        issues({
          ...synthetic,
          CIRCLES_ADMIN_FEATURE_SETTINGS_REVIEWED_RECEIPT_JSON: JSON.stringify({
            ...receipt,
            ...change,
          }),
        })
      ).not.toEqual([]);
    }
  });
  it("never substitutes public variables or copies receipt identity into expected fields", () => {
    expect(
      issues({
        CIRCLES_ADMIN_FEATURE_SETTINGS_ENABLED: "true",
        CIRCLES_ADMIN_FEATURE_SETTINGS_REVIEWED_RECEIPT_JSON:
          JSON.stringify(receipt),
        VITE_FEATURE_SETTINGS_READY: "true",
      })
    ).not.toEqual([]);
    expect(
      getFeatureSettingsRequirements({
        VITE_CIRCLES_ADMIN_FEATURE_SETTINGS_ENABLED: "true",
      }).enabled
    ).toBeUndefined();
  });
});
