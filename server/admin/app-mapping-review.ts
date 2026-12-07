// Author: Grok
import inventory from "../../shared/app-capabilities.generated.json";
import type { AppCapabilityMapping } from "../../shared/app-parity";

/**
 * A mapping is only trustworthy for the declaration a reviewer actually read. Each entry records
 * the declaration hash it was reviewed against. This compares that with the pinned inventory and
 * returns every capability whose declaration changed since review, or that has no review at all.
 *
 * It does not judge whether the disposition is right. It makes sure no app change goes unreviewed.
 */
export type UnreviewedCapability = {
  id: string;
  reason: "unreviewed" | "declaration-changed";
};

export function unreviewedCapabilities(
  mappings: readonly (AppCapabilityMapping & {
    reviewedDeclarationSha256?: string;
  })[],
  pinned: readonly {
    id: string;
    declarationSha256: string;
  }[] = inventory.capabilities
): UnreviewedCapability[] {
  const byId = new Map(mappings.map(m => [m.id, m]));
  const findings: UnreviewedCapability[] = [];
  for (const capability of pinned) {
    const mapping = byId.get(capability.id);
    if (!mapping || !mapping.reviewedDeclarationSha256) {
      findings.push({ id: capability.id, reason: "unreviewed" });
    } else if (
      mapping.reviewedDeclarationSha256 !== capability.declarationSha256
    ) {
      findings.push({ id: capability.id, reason: "declaration-changed" });
    }
  }
  return findings;
}
