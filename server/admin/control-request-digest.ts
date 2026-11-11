import { createHash } from "node:crypto";
import type { AdminAction } from "@shared/admin";
import { actionTarget } from "./validation";

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const object = value as Record<string, unknown>;
    return `{${Object.keys(object)
      .sort()
      .map(key => `${JSON.stringify(key)}:${canonicalJson(object[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

/**
 * Hash admitted action semantics, not wire formatting. REST validation already
 * normalizes desired fields/UUIDs/notes; direct service callers are bound to the
 * exact values they write. Never trim/case-fold expectedSettings snapshots.
 * This versioned control-plane domain is separate from the unchanged native
 * digest contract. Generated operator IDs are results, not requested targets.
 */
export function controlPlaneRequestBinding(action: AdminAction) {
  const requestedTarget = actionTarget(action);
  const metadata = {
    controlPlane: true,
    digestVersion: 1,
    requestedTarget,
  };
  const digest = createHash("sha256")
    .update(
      canonicalJson({
        version: 1,
        domain: "circles-admin-control-plane",
        action: action.type,
        target: requestedTarget,
        payload: "value" in action ? action.value : null,
        expectedSettings:
          action.type === "settings.update"
            ? (action.expectedSettings ?? null)
            : null,
        note: action.note,
      }),
      "utf8"
    )
    .digest("hex");
  // Metadata deliberately omits values, reasons, and session fingerprints.
  return { digest, metadata };
}
