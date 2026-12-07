// Author: Grok
import { describe, expect, it } from "vitest";
import inventory from "../../shared/app-capabilities.generated.json";
import mappingsJson from "../../shared/app-parity-mappings.json";
import type { AppCapabilityMapping } from "../../shared/app-parity";
import { unreviewedCapabilities } from "./app-mapping-review";

type Mapping = AppCapabilityMapping & { reviewedDeclarationSha256?: string };
const mappings = mappingsJson as Mapping[];

describe("app mapping review freshness", () => {
  it("passes for the committed mappings against the pinned inventory", () => {
    expect(unreviewedCapabilities(mappings)).toEqual([]);
  });

  it("flags a capability whose declaration changed since it was reviewed", () => {
    const changed = structuredClone(inventory.capabilities);
    changed[0]!.declarationSha256 = "0".repeat(64);
    const findings = unreviewedCapabilities(mappings, changed);
    expect(findings).toEqual([
      { id: changed[0]!.id, reason: "declaration-changed" },
    ]);
  });

  it("flags a capability that has never been reviewed", () => {
    const stripped = mappings.map(
      ({ reviewedDeclarationSha256: _ignored, ...rest }) => rest
    );
    const findings = unreviewedCapabilities(stripped);
    expect(findings).toHaveLength(inventory.capabilities.length);
    expect(findings.every(f => f.reason === "unreviewed")).toBe(true);
  });

  it("flags a capability that is missing from the mappings entirely", () => {
    const missing = mappings.slice(1);
    const findings = unreviewedCapabilities(missing);
    expect(findings).toEqual([{ id: mappings[0]!.id, reason: "unreviewed" }]);
  });
});
