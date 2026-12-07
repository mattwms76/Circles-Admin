// Author: Grok
import { describe, expect, it } from "vitest";
import inventory from "../../shared/app-capabilities.generated.json";
import mappingsJson from "../../shared/app-parity-mappings.json";
import {
  validateAppCapabilityMappings,
  type AppCapabilityMapping,
} from "../../shared/app-parity";

const mappings = mappingsJson as AppCapabilityMapping[];
const byId = new Map(mappings.map(mapping => [mapping.id, mapping]));

describe("reviewed app capability source mapping", () => {
  it("covers the pinned capability inventory exactly once", () => {
    // Derived, not hardcoded: a stale literal here is what let 46 unclassified
    // capabilities sit unnoticed against a 359-commit-old pin.
    const total = inventory.capabilities.length;
    expect(mappings).toHaveLength(total);
    expect(validateAppCapabilityMappings(mappings)).toEqual([]);
    expect(new Set(mappings.map(mapping => mapping.id)).size).toBe(total);
  });

  it("keeps ordinary email identity separate from the operator provider lifecycle", () => {
    for (const id of [
      "rest:GET:/api/auth/email/status",
      "rest:POST:/api/auth/email/sign-in",
      "rest:POST:/api/auth/email/sign-up",
      "rest:POST:/api/auth/email/connect",
    ]) {
      expect(byId.get(id)?.disposition).toBe("separate-auth-lifecycle");
      expect(byId.get(id)?.reason).toMatch(/private|provider|identity/i);
    }
  });

  it("maps platform suspension to native operations, pending approval, not to a retired action", () => {
    expect(byId.get("trpc:safety.adminSuspend")?.disposition).toBe(
      "native-operation"
    );
    expect(byId.get("trpc:safety.adminSuspend")?.counterpart).toMatch(
      /^user\.suspend/
    );
    expect(byId.get("trpc:safety.adminUnsuspend")?.counterpart).toMatch(
      /^user\.unsuspend/
    );
    expect(byId.get("trpc:safety.adminSuspend")?.reason).toMatch(
      /executor approval/
    );
  });

  it("does not infer unsafe consumer or broad operator counterparts", () => {
    expect(byId.get("rest:GET:/api/media/*")?.disposition).toBe(
      "protected-consumer-boundary"
    );
    expect(byId.get("trpc:system.notifyOwner")?.counterpart).toBe(
      "No broad admin notification console"
    );
    expect(byId.get("trpc:live.end")?.counterpart).toBe("stream.forceEnd");
    expect(byId.get("trpc:social.updateProfile")?.counterpart).toBe(
      "profile.correct"
    );
    expect(byId.get("trpc:social.updateProfile")?.reason).toMatch(
      /never impersonated/i
    );
  });
});
