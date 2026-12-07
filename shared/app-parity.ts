// Author: Grok
import inventory from "./app-capabilities.generated.json";
import { MOBILE_SCHEMA, type SourceParityStatus } from "./parity";
import { TABLE_POLICIES } from "./parity-policy";

export type AppParityDisposition =
  | "native-operation"
  | "source-projection"
  | "aggregate-only"
  | "protected-consumer-boundary"
  | "separate-auth-lifecycle"
  | "operational-counterpart";

export interface AppCapabilityMapping {
  id: string;
  domain: string;
  disposition: AppParityDisposition;
  counterpart: string;
  reason: string;
}

export interface AppParitySummary {
  appCommit: string;
  appTree: string;
  codeBaseline: string;
  totalCapabilities: number;
  mappedCapabilities: number;
  sourceTables: number;
  mappedTables: number;
  nativeOperations: number;
  inventoryComplete: boolean;
  sourceClassified: boolean;
  runtimeSourceReady: boolean;
  runtimeNativeReady: boolean;
  /** Actual two-application deployment/real-session parity is a separate proof. */
  deploymentParityVerified: false;
  privacyBoundaries: number;
  dispositions: Record<AppParityDisposition, number>;
  identityCoverage: {
    ordinaryEmailCapabilities: number;
    providerMapping: "protected-no-admin-access";
    consumerSessions: "protected-no-admin-access";
    liveEvidence: "not-checked";
  };
}

const dispositions: AppParityDisposition[] = [
  "native-operation",
  "source-projection",
  "aggregate-only",
  "protected-consumer-boundary",
  "separate-auth-lifecycle",
  "operational-counterpart",
];

export function validateAppCapabilityMappings(
  mappings: readonly AppCapabilityMapping[],
  ids: readonly string[] = inventory.capabilities.map(item => item.id)
): string[] {
  const expected = new Set(ids);
  const mapped = new Set<string>();
  const problems: string[] = [];
  for (const item of mappings) {
    if (!expected.has(item.id)) problems.push("unexpected-capability");
    if (mapped.has(item.id)) problems.push("duplicate-capability");
    if (!dispositions.includes(item.disposition))
      problems.push("invalid-disposition");
    if (
      !item.counterpart.trim() ||
      !item.reason.trim() ||
      !item.domain.trim()
    ) {
      problems.push("incomplete-mapping");
    }
    mapped.add(item.id);
  }
  if (mapped.size !== expected.size || ids.some(id => !mapped.has(id))) {
    problems.push("missing-capability");
  }
  return [...new Set(problems)];
}

export function appParitySummary(
  mappings: readonly AppCapabilityMapping[],
  source?: Pick<SourceParityStatus, "source" | "ready" | "sourceWritesReady">
): AppParitySummary {
  const counts = Object.fromEntries(
    dispositions.map(key => [key, 0])
  ) as Record<AppParityDisposition, number>;
  for (const item of mappings)
    if (dispositions.includes(item.disposition)) counts[item.disposition]++;
  const tableNames = MOBILE_SCHEMA.tables.map(table => table.table_name);
  const mappedTables = tableNames.filter(name =>
    Object.prototype.hasOwnProperty.call(TABLE_POLICIES, name)
  ).length;
  const complete =
    validateAppCapabilityMappings(mappings).length === 0 &&
    mappedTables === tableNames.length;
  return {
    appCommit: inventory.appCommit,
    appTree: inventory.appTree,
    codeBaseline: inventory.codeBaseline,
    totalCapabilities: inventory.capabilities.length,
    mappedCapabilities: new Set(
      mappings
        .filter(item =>
          inventory.capabilities.some(source => source.id === item.id)
        )
        .map(item => item.id)
    ).size,
    sourceTables: tableNames.length,
    mappedTables,
    nativeOperations: new Set(
      Object.values(TABLE_POLICIES).flatMap(policy => policy.nativeActions)
    ).size,
    inventoryComplete: complete,
    sourceClassified: complete,
    runtimeSourceReady:
      complete && source?.source === "live" && source.ready === true,
    runtimeNativeReady:
      complete &&
      source?.source === "live" &&
      source.sourceWritesReady === true,
    deploymentParityVerified: false,
    privacyBoundaries: counts["protected-consumer-boundary"],
    dispositions: counts,
    identityCoverage: {
      ordinaryEmailCapabilities: inventory.capabilities.filter(item =>
        item.path.startsWith("/api/auth/email/")
      ).length,
      providerMapping: "protected-no-admin-access",
      consumerSessions: "protected-no-admin-access",
      liveEvidence: "not-checked",
    },
  };
}
