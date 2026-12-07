// Author: Grok
import type { MobileTable, SourceParityStatus } from "../parity";
import type { AppParitySummary } from "../app-parity";

/** A fixed upper bound for sanitized findings returned to the operator UI. */
export const MAX_SCHEMA_DRIFT_DIAGNOSTICS = 100;

export type SchemaDriftBlock = "read" | "write" | "none";

export type SchemaDriftCapability =
  | "source-availability"
  | "schema-metadata"
  | "native-actions"
  | "native-executor"
  | "native-access"
  | "capability-inspection";

/**
 * Findings are grouped only by a generated mobile table name or a fixed
 * capability category. Arbitrary relation/function names never become groups.
 */
export type SchemaDriftGroup =
  | {
      kind: "table";
      table: MobileTable;
      label: string;
    }
  | {
      kind: "capability";
      capability: SchemaDriftCapability;
      label: string;
    };

export type SchemaDriftCode =
  | "CAPTURED_METADATA_ONLY"
  | "LIVE_METADATA_UNAVAILABLE"
  | "SOURCE_READINESS_UNVERIFIED"
  | "TABLE_MISSING"
  | "TABLE_RLS_MISMATCH"
  | "SCHEMA_INVENTORY_MISMATCH"
  | "COLUMN_MISSING"
  | "COLUMN_TYPE_MISMATCH"
  | "COLUMN_NULLABILITY_MISMATCH"
  | "COLUMN_DEFAULT_MISMATCH"
  | "COLUMN_IDENTITY_MISMATCH"
  | "COLUMN_UNDERLYING_TYPE_MISMATCH"
  | "COLUMN_LENGTH_MISMATCH"
  | "COLUMN_METADATA_MISMATCH"
  | "CONSTRAINT_MISSING"
  | "CONSTRAINT_METADATA_MISMATCH"
  | "INDEX_MISSING"
  | "INDEX_METADATA_MISMATCH"
  | "POLICY_MISSING"
  | "POLICY_METADATA_MISMATCH"
  | "ENUM_MISSING"
  | "ENUM_METADATA_MISMATCH"
  | "NATIVE_OPERATION_UNAVAILABLE"
  | "CAPABILITY_FUNCTION_CONTRACT"
  | "CAPABILITY_EXECUTOR_HARDENING"
  | "CAPABILITY_ACCESS_CONTRACT"
  | "CAPABILITY_METADATA_INCOMPLETE"
  | "CAPABILITY_INSPECTION_UNAVAILABLE"
  | "UNRECOGNIZED_SOURCE_PARITY_ISSUE"
  | "DIAGNOSTICS_UNAVAILABLE";

export type SchemaDriftRemediationKey =
  | "verify-live-source"
  | "restore-schema-contract"
  | "restore-native-capability"
  | "review-safe-access"
  | "contact-owner";

/**
 * Expected and observed are intentionally optional. They are present only when
 * the parity collector positively established that value, never by inference.
 */
export interface SchemaDriftDiagnostic {
  code: SchemaDriftCode;
  group: SchemaDriftGroup;
  blocks: SchemaDriftBlock;
  summary: string;
  expected?: string;
  observed?: string;
  remediationKey: SchemaDriftRemediationKey;
}

export interface SchemaDriftRunbookGuidance {
  key: SchemaDriftRemediationKey;
  title: string;
  steps: readonly string[];
}

export interface SourceParityDiagnostics {
  issues: readonly SchemaDriftDiagnostic[];
  truncated: boolean;
  guidance: readonly SchemaDriftRunbookGuidance[];
}

/**
 * HTTP-safe schema readiness response. It retains source/read/write flags but
 * deliberately removes SourceParityStatus.issues, whose producer strings may
 * include raw catalog details unsuitable for the browser.
 */
export type DecoratedSourceParityStatus = Omit<SourceParityStatus, "issues"> & {
  diagnostics: SourceParityDiagnostics;
  appParity?: AppParitySummary;
};
