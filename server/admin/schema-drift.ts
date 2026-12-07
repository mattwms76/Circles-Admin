// Author: Grok
import {
  MAX_SCHEMA_DRIFT_DIAGNOSTICS,
  type DecoratedSourceParityStatus,
  type SchemaDriftCapability,
  type SchemaDriftCode,
  type SchemaDriftDiagnostic,
  type SchemaDriftGroup,
  type SchemaDriftRemediationKey,
  type SchemaDriftRunbookGuidance,
  type SourceParityDiagnostics,
} from "@shared/enhancements/schema-drift";
import {
  MOBILE_SCHEMA,
  type MobileTable,
  type SourceParityStatus,
} from "@shared/parity";
import {
  appParitySummary,
  type AppCapabilityMapping,
} from "@shared/app-parity";
import capabilityMappings from "@shared/app-parity-mappings.json";
import { SOURCE_B22_MOBILE_SCHEMA } from "@shared/mobile-schema-current";

const TABLES = new Map<string, (typeof MOBILE_SCHEMA.tables)[number]>(
  MOBILE_SCHEMA.tables.map(table => [table.table_name, table])
);
const ENUMS = new Set<string>(MOBILE_SCHEMA.enums.map(item => item.type_name));
const CURRENT_METADATA_TABLES = new Set<string>(
  SOURCE_B22_MOBILE_SCHEMA.tables.map(table => table.table_name)
);

const GUIDANCE: Record<SchemaDriftRemediationKey, SchemaDriftRunbookGuidance> =
  {
    "verify-live-source": {
      key: "verify-live-source",
      title: "Verify the live source check",
      steps: [
        "Confirm the approved source connection is available to the control plane.",
        "Run the bounded metadata check again; captured metadata is not current runtime proof.",
        "Do not use this dashboard to apply SQL or change source permissions.",
      ],
    },
    "restore-schema-contract": {
      key: "restore-schema-contract",
      title: "Restore the reviewed schema contract",
      steps: [
        "Compare the approved source release with the captured schema contract.",
        "Have the authorized schema owner review the discrepancy before any migration is proposed.",
        "Recheck metadata after an approved change; do not infer readiness from this panel.",
      ],
    },
    "restore-native-capability": {
      key: "restore-native-capability",
      title: "Restore the reviewed native capability",
      steps: [
        "Have the authorized database owner review the native-operation installation and executor posture.",
        "Keep direct source-table writes unavailable to the administrator runtime.",
        "Re-run the bounded readiness check after an approved repair.",
      ],
    },
    "review-safe-access": {
      key: "review-safe-access",
      title: "Review least-privilege access",
      steps: [
        "Review the approved runtime and executor access contract with the database owner.",
        "Do not broaden protected reads or grant direct source write privileges to resolve a warning.",
        "Re-run the capability check after a reviewed access correction.",
      ],
    },
    "contact-owner": {
      key: "contact-owner",
      title: "Escalate an unclassified readiness result",
      steps: [
        "Share the sanitized diagnostic code and source status with the platform owner.",
        "Do not copy raw database errors, SQL, provider material, or credentials into the ticket.",
        "Keep source mutations disabled until an approved investigation confirms the result.",
      ],
    },
  };

function tableGroup(table: MobileTable): SchemaDriftGroup {
  return { kind: "table", table, label: `Table: ${table}` };
}

function capabilityGroup(capability: SchemaDriftCapability): SchemaDriftGroup {
  const labels: Record<SchemaDriftCapability, string> = {
    "source-availability": "Source availability",
    "schema-metadata": "Schema metadata",
    "native-actions": "Native actions",
    "native-executor": "Native executor",
    "native-access": "Native access",
    "capability-inspection": "Capability inspection",
  };
  return { kind: "capability", capability, label: labels[capability] };
}

function diagnostic(
  code: SchemaDriftCode,
  group: SchemaDriftGroup,
  blocks: SchemaDriftDiagnostic["blocks"],
  summary: string,
  remediationKey: SchemaDriftRemediationKey,
  details: Pick<SchemaDriftDiagnostic, "expected" | "observed"> = {}
): SchemaDriftDiagnostic {
  return { code, group, blocks, summary, remediationKey, ...details };
}

function knownTable(value: string): MobileTable | null {
  return TABLES.has(value) ? (value as MobileTable) : null;
}

function sourceAvailabilityIssue(value: string): SchemaDriftDiagnostic | null {
  if (
    value === "Live source metadata inspection is unavailable" ||
    value === "Source metadata limit reached"
  ) {
    return diagnostic(
      "LIVE_METADATA_UNAVAILABLE",
      capabilityGroup("source-availability"),
      "read",
      "A current live source metadata check was unavailable; captured metadata is shown instead.",
      "verify-live-source"
    );
  }
  if (
    value ===
    "Captured schema metadata only. It is not a current runtime inspection."
  ) {
    return diagnostic(
      "CAPTURED_METADATA_ONLY",
      capabilityGroup("source-availability"),
      "read",
      "Only captured schema metadata is available; it is not a current live inspection.",
      "verify-live-source"
    );
  }
  if (
    value ===
    "Demo workspace records are not mobile source rows; live source access is required to browse data."
  ) {
    return diagnostic(
      "CAPTURED_METADATA_ONLY",
      capabilityGroup("source-availability"),
      "read",
      "The demonstration workspace uses captured metadata and does not prove live source access.",
      "verify-live-source"
    );
  }
  return null;
}

function tableIssue(
  value: string,
  currentSource: boolean
): SchemaDriftDiagnostic | null {
  const relation = /^([A-Za-z_][A-Za-z0-9_]*): (.+)$/.exec(value);
  if (!relation) return null;
  const table = knownTable(relation[1]!);
  const detail = relation[2]!;

  if (!table) {
    if (detail === "unexpected relation") {
      return diagnostic(
        "SCHEMA_INVENTORY_MISMATCH",
        capabilityGroup("schema-metadata"),
        "read",
        "The live relation inventory contains a relation outside the captured contract.",
        "restore-schema-contract",
        {
          expected: "Only captured relations",
          observed: "Additional relation found",
        }
      );
    }
    return null;
  }
  if (detail === "missing relation") {
    return diagnostic(
      "TABLE_MISSING",
      tableGroup(table),
      "read",
      "A captured table was not found by the live metadata check.",
      "restore-schema-contract",
      { expected: "Captured relation present", observed: "Not found" }
    );
  }
  if (detail === "RLS enabled differs from contract") {
    const contract = currentSource
      ? SOURCE_B22_MOBILE_SCHEMA.tables.find(item => item.table_name === table)!
      : TABLES.get(table)!;
    const expected = contract.rls_enabled ? "Enabled" : "Disabled";
    return diagnostic(
      "TABLE_RLS_MISMATCH",
      tableGroup(table),
      "read",
      "The table row-level security setting differs from captured metadata.",
      "restore-schema-contract",
      { expected }
    );
  }
  if (detail === "RLS force setting differs from contract") {
    const contract = currentSource
      ? SOURCE_B22_MOBILE_SCHEMA.tables.find(item => item.table_name === table)!
      : TABLES.get(table)!;
    const expected = contract.rls_forced ? "Forced" : "Not forced";
    return diagnostic(
      "TABLE_RLS_MISMATCH",
      tableGroup(table),
      "read",
      "The table forced row-level security setting differs from captured metadata.",
      "restore-schema-contract",
      { expected }
    );
  }
  return null;
}

function tableMemberIssue(value: string): SchemaDriftDiagnostic | null {
  const match =
    /^([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_]*): (.+)$/.exec(value);
  if (!match) return null;
  const table = knownTable(match[1]!);
  if (!table) return null;
  const member = match[2]!;
  const detail = match[3]!;
  const captured = TABLES.get(table)!;
  const group = tableGroup(table);

  if (detail === "unexpected constraint") {
    return diagnostic(
      "CONSTRAINT_METADATA_MISMATCH",
      group,
      "read",
      "The live constraint inventory differs from captured metadata.",
      "restore-schema-contract"
    );
  }

  if (detail === "unexpected index") {
    return diagnostic(
      "INDEX_METADATA_MISMATCH",
      group,
      "read",
      "The live index inventory differs from captured metadata.",
      "restore-schema-contract"
    );
  }

  const column = captured.columns.find(item => item.name === member);
  if (column) {
    if (detail === "missing column") {
      return diagnostic(
        "COLUMN_MISSING",
        group,
        "read",
        "A captured column was not found by the live metadata check.",
        "restore-schema-contract",
        { expected: "Captured column present", observed: "Not found" }
      );
    }
    const columnMismatches: Record<
      string,
      { code: SchemaDriftCode; summary: string; expected?: string }
    > = {
      "type differs": {
        code: "COLUMN_TYPE_MISMATCH",
        summary: "A captured column type differs from live metadata.",
        expected: column.type,
      },
      "nullability differs": {
        code: "COLUMN_NULLABILITY_MISMATCH",
        summary:
          "A captured column nullability setting differs from live metadata.",
        expected: column.nullable === "NO" ? "Required" : "Nullable",
      },
      "default differs": {
        code: "COLUMN_DEFAULT_MISMATCH",
        summary:
          "A captured column default setting differs from live metadata.",
        expected:
          column.default === null ? "No default" : "Captured default present",
      },
      "identity differs": {
        code: "COLUMN_IDENTITY_MISMATCH",
        summary:
          "A captured column identity setting differs from live metadata.",
        expected:
          column.identity === null
            ? "No identity"
            : "Captured identity present",
      },
      "underlying type differs": {
        code: "COLUMN_UNDERLYING_TYPE_MISMATCH",
        summary:
          "A captured column underlying type differs from live metadata.",
        expected: column.udt_name,
      },
      "length differs": {
        code: "COLUMN_LENGTH_MISMATCH",
        summary: "A captured column length setting differs from live metadata.",
        expected:
          column.maxLength === null
            ? "No captured length limit"
            : `Maximum ${column.maxLength}`,
      },
    };
    const mismatch = columnMismatches[detail];
    if (mismatch) {
      return diagnostic(
        mismatch.code,
        group,
        "read",
        mismatch.summary,
        "restore-schema-contract",
        mismatch.expected ? { expected: mismatch.expected } : {}
      );
    }
    if (detail === "unexpected column") {
      return diagnostic(
        "COLUMN_METADATA_MISMATCH",
        group,
        "read",
        "The live column inventory differs from captured metadata.",
        "restore-schema-contract"
      );
    }
  }

  const constraint = captured.constraints.some(
    item => item.constraint_name === member
  );
  if (constraint) {
    if (detail === "missing constraint") {
      return diagnostic(
        "CONSTRAINT_MISSING",
        group,
        "read",
        "A captured constraint was not found by the live metadata check.",
        "restore-schema-contract",
        { expected: "Captured constraint present", observed: "Not found" }
      );
    }
    if (/^constraint (?:type|validation|definition) differs$/.test(detail)) {
      return diagnostic(
        "CONSTRAINT_METADATA_MISMATCH",
        group,
        "read",
        "A captured constraint differs from live metadata.",
        "restore-schema-contract"
      );
    }
  }

  const index = (captured.indexes ?? []).some(
    item => item.index_name === member
  );
  if (index) {
    if (detail === "missing index") {
      return diagnostic(
        "INDEX_MISSING",
        group,
        "read",
        "A captured index was not found by the live metadata check.",
        "restore-schema-contract",
        { expected: "Captured index present", observed: "Not found" }
      );
    }
    if (
      /^index (?:uniqueness|constraint backing|definition) differs$/.test(
        detail
      ) ||
      detail === "index is not valid and ready"
    ) {
      return diagnostic(
        "INDEX_METADATA_MISMATCH",
        group,
        "read",
        "A captured index differs from live metadata.",
        "restore-schema-contract"
      );
    }
  }

  const policy = captured.policies.some(item => item.policyname === member);
  if (policy) {
    if (detail === "missing mobile RLS policy") {
      return diagnostic(
        "POLICY_MISSING",
        group,
        "read",
        "A captured mobile row-level security policy was not found by the live metadata check.",
        "restore-schema-contract",
        { expected: "Captured policy present", observed: "Not found" }
      );
    }
    if (
      /^RLS policy (?:command or role|command, role or permissiveness|predicate|check) differs$/.test(
        detail
      )
    ) {
      return diagnostic(
        "POLICY_METADATA_MISMATCH",
        group,
        "read",
        "A captured mobile row-level security policy differs from live metadata.",
        "restore-schema-contract"
      );
    }
  }

  return diagnostic(
    "COLUMN_METADATA_MISMATCH",
    group,
    "read",
    "Captured metadata for this table differs from the live check.",
    "restore-schema-contract"
  );
}

function enumIssue(value: string): SchemaDriftDiagnostic | null {
  if (/^circles_app\.[A-Za-z_][A-Za-z0-9_]*: unexpected enum$/.test(value)) {
    return diagnostic(
      "ENUM_METADATA_MISMATCH",
      capabilityGroup("schema-metadata"),
      "read",
      "The live enum inventory differs from captured metadata.",
      "restore-schema-contract"
    );
  }
  const match = /^circles_app\.([A-Za-z_][A-Za-z0-9_]*): (.+)$/.exec(value);
  if (!match || !ENUMS.has(match[1]!)) return null;
  if (match[2] === "missing enum") {
    return diagnostic(
      "ENUM_MISSING",
      capabilityGroup("schema-metadata"),
      "read",
      "A captured enum was not found by the live metadata check.",
      "restore-schema-contract",
      { expected: "Captured enum present", observed: "Not found" }
    );
  }
  if (match[2] === "enum values differ") {
    return diagnostic(
      "ENUM_METADATA_MISMATCH",
      capabilityGroup("schema-metadata"),
      "read",
      "A captured enum differs from live metadata.",
      "restore-schema-contract"
    );
  }
  return null;
}

function capabilityTableGroup(value: string): SchemaDriftGroup | null {
  const match = /^circles_app\.([A-Za-z_][A-Za-z0-9_]*)/.exec(value);
  const table = match ? knownTable(match[1]!) : null;
  return table ? tableGroup(table) : null;
}

function capabilityIssue(value: string): SchemaDriftDiagnostic | null {
  if (value.startsWith("Private read boundary:")) {
    return diagnostic(
      "CAPABILITY_ACCESS_CONTRACT",
      capabilityGroup("native-access"),
      "read",
      "A protected source read boundary differs from the reviewed runtime contract.",
      "review-safe-access"
    );
  }
  if (
    value.includes("named operation is not executable by the admin runtime")
  ) {
    return diagnostic(
      "NATIVE_OPERATION_UNAVAILABLE",
      capabilityGroup("native-actions"),
      "write",
      "A reviewed source action is not callable by the administrator runtime.",
      "restore-native-capability",
      {
        expected: "Callable by administrator runtime",
        observed: "Not callable",
      }
    );
  }
  if (
    /^Native (?:function|executor-owned function|executor membership|relation|policy) metadata limit reached$/.test(
      value
    )
  ) {
    return diagnostic(
      "CAPABILITY_METADATA_INCOMPLETE",
      capabilityGroup("capability-inspection"),
      "write",
      "The bounded native capability inspection reached its metadata limit.",
      "verify-live-source"
    );
  }
  if (value === "Native capability metadata inspection is unavailable") {
    return diagnostic(
      "CAPABILITY_INSPECTION_UNAVAILABLE",
      capabilityGroup("capability-inspection"),
      "write",
      "Native capability metadata could not be inspected, so source writes remain disabled.",
      "verify-live-source"
    );
  }
  if (/^native_[a-z0-9_]+:/.test(value)) {
    return diagnostic(
      "CAPABILITY_FUNCTION_CONTRACT",
      capabilityGroup("native-actions"),
      "write",
      "A reviewed native action capability differs from its approved contract.",
      "restore-native-capability"
    );
  }
  if (
    value.startsWith("Native executor") ||
    value.startsWith("Admin runtime") ||
    value.includes("schema owner metadata")
  ) {
    return diagnostic(
      "CAPABILITY_EXECUTOR_HARDENING",
      capabilityGroup("native-executor"),
      "write",
      "The reviewed native executor posture differs from the approved capability contract.",
      "restore-native-capability"
    );
  }
  const table = capabilityTableGroup(value);
  if (table) {
    return diagnostic(
      "CAPABILITY_ACCESS_CONTRACT",
      table,
      "write",
      "Reviewed native access for this captured table differs from the approved contract.",
      "review-safe-access"
    );
  }
  if (value.startsWith("circles_admin.")) {
    return diagnostic(
      "CAPABILITY_ACCESS_CONTRACT",
      capabilityGroup("native-access"),
      "write",
      "Reviewed administrative capability access differs from the approved contract.",
      "review-safe-access"
    );
  }
  return null;
}

function currentMetadataIssue(value: string): SchemaDriftDiagnostic | null {
  const match = /^([A-Za-z_][A-Za-z0-9_]*)(?:\.[A-Za-z_][A-Za-z0-9_]*)?: /.exec(
    value
  );
  if (
    !match ||
    TABLES.has(match[1]!) ||
    !CURRENT_METADATA_TABLES.has(match[1]!)
  )
    return null;
  // Keep the existing MobileTable DTO/data allowlist unchanged. Newly private
  // catalog models receive only a generic sanitized metadata diagnostic.
  return diagnostic(
    "SCHEMA_INVENTORY_MISMATCH",
    capabilityGroup("schema-metadata"),
    "read",
    "The selected current-source private metadata differs from its exact local contract.",
    "restore-schema-contract"
  );
}

function mapIssue(
  value: unknown,
  currentSource: boolean
): SchemaDriftDiagnostic {
  const raw = typeof value === "string" ? value.trim() : "";
  return (
    sourceAvailabilityIssue(raw) ??
    tableIssue(raw, currentSource) ??
    tableMemberIssue(raw) ??
    enumIssue(raw) ??
    capabilityIssue(raw) ??
    currentMetadataIssue(raw) ??
    diagnostic(
      "UNRECOGNIZED_SOURCE_PARITY_ISSUE",
      capabilityGroup("schema-metadata"),
      "none",
      "The source readiness check returned an unclassified result. Raw diagnostic text is intentionally hidden.",
      "contact-owner"
    )
  );
}

function fallbackDiagnostics(
  status: SourceParityStatus,
  issues: readonly SchemaDriftDiagnostic[]
): SchemaDriftDiagnostic[] {
  const next = [...issues];
  const add = (item: SchemaDriftDiagnostic) => {
    if (next.length < MAX_SCHEMA_DRIFT_DIAGNOSTICS) next.push(item);
  };

  if (
    status.source === "captured" &&
    !next.some(item => item.code === "CAPTURED_METADATA_ONLY") &&
    !next.some(item => item.code === "LIVE_METADATA_UNAVAILABLE")
  ) {
    add(
      diagnostic(
        "CAPTURED_METADATA_ONLY",
        capabilityGroup("source-availability"),
        "read",
        "Only captured schema metadata is available; it is not a current live inspection.",
        "verify-live-source"
      )
    );
  }
  if (!status.ready && !next.some(item => item.blocks === "read")) {
    add(
      diagnostic(
        "SOURCE_READINESS_UNVERIFIED",
        capabilityGroup("source-availability"),
        "read",
        "Source read readiness is reported as unverified; the underlying reason was not safely classified.",
        "contact-owner"
      )
    );
  }
  return next;
}

function guidanceFor(
  issues: readonly SchemaDriftDiagnostic[]
): readonly SchemaDriftRunbookGuidance[] {
  const keys = new Set(issues.map(item => item.remediationKey));
  return Array.from(keys, key => GUIDANCE[key]);
}

/**
 * Converts existing SourceParityStatus issue strings to an HTTP-safe, typed
 * operator DTO. The raw strings are used only for exact server-side matching
 * and are never included in this result.
 */
export function diagnoseSourceParity(
  status: SourceParityStatus
): SourceParityDiagnostics {
  const rawIssues = Array.isArray(status.issues) ? status.issues : [];
  const truncated = rawIssues.length > MAX_SCHEMA_DRIFT_DIAGNOSTICS;
  const currentSource =
    status.capturedAt === SOURCE_B22_MOBILE_SCHEMA.capturedAt;
  const mapped = rawIssues
    .slice(0, MAX_SCHEMA_DRIFT_DIAGNOSTICS)
    .map(value => mapIssue(value, currentSource));
  const issues = fallbackDiagnostics(status, mapped).slice(
    0,
    MAX_SCHEMA_DRIFT_DIAGNOSTICS
  );
  return { issues, truncated, guidance: guidanceFor(issues) };
}

/**
 * Prepares a schema/readiness API payload while retaining all original source,
 * checkedAt, read-ready, and write-ready flags. Raw issue strings are excluded.
 */
export function decorateSourceParity(
  status: SourceParityStatus
): DecoratedSourceParityStatus {
  const { issues: _rawIssues, ...sourceFlags } = status;
  return {
    ...sourceFlags,
    diagnostics: diagnoseSourceParity(status),
    appParity: appParitySummary(
      capabilityMappings as AppCapabilityMapping[],
      status
    ),
  };
}
