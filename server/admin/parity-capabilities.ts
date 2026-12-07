// Author: Grok
import {
  normalizedBoolean,
  normalizedWhitespace,
  roleNames,
  settings,
} from "./runtime-boundary";
import { MOBILE_SCHEMA } from "../../shared/parity";
import type { AdminQueryClient } from "./types";
import type { NativeAction } from "../../shared/parity";
import {
  NATIVE_COHORT_CONTRACTS,
  installedNativeCohorts,
  nativeBodyIssues,
  nativeDependencyCatalogIssues,
  variant,
  type NativeCohort,
} from "./parity-capability-cohorts";
export {
  approvedNativePolicyOverlays,
  NATIVE_POLICY_OVERLAY_CONTRACTS,
} from "./parity-capability-cohorts";
import { runtimeBoundaryIssues } from "./runtime-boundary";

type Row = Record<string, unknown>;

type FunctionContract = {
  name: string;
  argtypes: string;
  runtimeCallable: boolean;
  /**
   * Optional contracts belong to a prepared artifact that may not be installed
   * yet. Absent is fine; present must match the sealed executor contract.
   */
  optional?: boolean;
};

const RUNTIME_ROLE = "circles_admin_runtime";
const EXECUTOR_ROLE = "circles_admin_native_executor";
const EXPECTED_SEARCH_PATH =
  "search_path=pg_catalog, circles_admin, circles_app";
const MAX_FUNCTION_ROWS = 32;
const MAX_EXECUTOR_OWNED_FUNCTION_ROWS = 32;
const MAX_RELATION_ROWS = 2048;
const MAX_POLICY_ROWS = 512;
const MAX_ROLE_EDGE_ROWS = 64;
const REMOVAL_HOLD_READ_ROUTINE = "native_post_removal_hold";

const FUNCTION_CONTRACTS: readonly FunctionContract[] = [
  {
    name: "native_require_actor",
    argtypes: "uuid, text, text, text",
    runtimeCallable: false,
  },
  {
    name: "native_append_audit",
    argtypes:
      "uuid, text, text, integer, uuid, text, text, text, text, text, jsonb",
    runtimeCallable: false,
  },
  {
    name: "native_profile_correct",
    argtypes:
      "uuid, text, text, text, uuid, text, text, integer, text, text, text",
    runtimeCallable: true,
  },
  {
    name: "native_circle_home",
    argtypes: "uuid, text, text, text, uuid, text, text, integer, text, jsonb",
    runtimeCallable: true,
  },
  {
    name: "native_circle_pin",
    argtypes: "uuid, text, text, text, uuid, text, text, integer, integer",
    runtimeCallable: true,
  },
  {
    name: "native_membership_approve",
    argtypes: "uuid, text, text, text, uuid, text, text, integer, integer",
    runtimeCallable: true,
  },
  {
    name: "native_membership_role",
    argtypes:
      "uuid, text, text, text, uuid, text, text, integer, integer, text",
    runtimeCallable: true,
  },
  {
    name: "native_membership_remove",
    argtypes: "uuid, text, text, text, uuid, text, text, integer, integer",
    runtimeCallable: true,
  },
  {
    name: "native_moderation_resolve",
    argtypes:
      "uuid, text, text, text, uuid, text, text, integer, integer, text",
    runtimeCallable: true,
  },
  {
    name: "native_stream_force_end",
    argtypes: "uuid, text, text, text, uuid, text, text, integer",
    runtimeCallable: true,
  },
  {
    name: "native_circle_home_read",
    argtypes: "uuid, text, text, text, integer",
    runtimeCallable: true,
  },
  {
    name: "native_assert_replay",
    argtypes: "uuid, text, text, text, text, integer, integer",
    runtimeCallable: true,
  },
  // Removal hold (integration/prepared-removal-hold-20261203).
  {
    name: "native_post_restore",
    argtypes: "uuid, text, text, text, uuid, text, text, integer",
    runtimeCallable: true,
    optional: true,
  },
  {
    name: REMOVAL_HOLD_READ_ROUTINE,
    argtypes: "integer",
    runtimeCallable: true,
    optional: true,
  },
] as const;
const EXTRA_FUNCTION_CONTRACTS: readonly FunctionContract[] = [
  {
    name: "native_user_set_verification",
    argtypes: "uuid, text, text, text, uuid, text, text, integer, boolean",
    runtimeCallable: true,
    optional: true,
  },
  {
    name: "native_circle_set_paused",
    argtypes: "uuid, text, text, text, uuid, text, text, integer, boolean",
    runtimeCallable: true,
    optional: true,
  },
  {
    name: "native_assert_product_replay",
    argtypes: "uuid, text, text, text, text, integer, integer",
    runtimeCallable: true,
    optional: true,
  },
  {
    name: "native_assert_report_threshold_authority",
    argtypes: "uuid, text, text, text",
    runtimeCallable: true,
    optional: true,
  },
  {
    name: "native_user_suspend",
    argtypes: "uuid, text, text, text, uuid, text, text, integer",
    runtimeCallable: true,
    optional: true,
  },
  {
    name: "native_user_unsuspend",
    argtypes: "uuid, text, text, text, uuid, text, text, integer",
    runtimeCallable: true,
    optional: true,
  },
  {
    name: "native_user_suspended",
    argtypes: "integer",
    runtimeCallable: true,
    optional: true,
  },
  {
    name: "native_post_takedown",
    argtypes: "uuid, text, text, text, uuid, text, text, integer",
    runtimeCallable: true,
    optional: true,
  },
  {
    name: "native_post_taken_down",
    argtypes: "integer",
    runtimeCallable: true,
    optional: true,
  },
  {
    name: "native_retained_metrics",
    argtypes:
      "uuid, text, text, text, timestamp with time zone, timestamp with time zone",
    runtimeCallable: true,
    optional: true,
  },
];
const ALL_FUNCTION_CONTRACTS = [
  ...FUNCTION_CONTRACTS,
  ...EXTRA_FUNCTION_CONTRACTS,
];

const REMOVAL_HOLD_ROUTINES = FUNCTION_CONTRACTS.filter(
  contract => contract.optional === true
).map(contract => contract.name);

/**
 * Executor table access the removal-hold artifact adds. Approved only while
 * its routines are installed, and then required; without them it is drift.
 */
const REMOVAL_HOLD_TABLE_SELECT = new Set<string>([
  "circles_app.contentTakedowns",
  "circles_app.moderationAppeals",
]);
const REMOVAL_HOLD_TABLE_INSERT = new Set<string>([
  "circles_app.contentTakedowns",
]);
const REMOVAL_HOLD_TABLE_DELETE = new Set<string>([
  "circles_app.contentTakedowns",
]);

const EXECUTOR_TABLE_SELECT = new Set<string>([
  "circles_admin.operators",
  "circles_admin.sessions",
  "circles_app.users",
  "circles_app.profiles",
  "circles_app.circles",
  "circles_app.memberships",
  "circles_app.posts",
  "circles_app.activityPreferences",
  "circles_app.activityCirclePreferences",
  "circles_app.moderationCases",
  "circles_app.moderationActions",
  "circles_app.streams",
  "circles_app.activeHostLeases",
]);

const EXECUTOR_COLUMN_SELECT = new Map<string, ReadonlySet<string>>([
  ["circles_admin.audit", new Set(["actor_operator_id", "request_id"])],
  ["circles_app.activityItems", new Set(["recipientId", "kind", "sourceId"])],
  ["circles_app.liveSignals", new Set(["streamId"])],
  ["circles_app.reports", new Set<string>()],
]);

const EXECUTOR_TABLE_INSERT = new Set<string>([
  "circles_admin.audit",
  "circles_app.activityItems",
  "circles_app.moderationActions",
]);

const EXECUTOR_COLUMN_INSERT = new Map<string, ReadonlySet<string>>([
  ["circles_app.activeHostLeases", new Set(["hostId"])],
]);

const EXECUTOR_TABLE_DELETE = new Set<string>([
  "circles_app.memberships",
  "circles_app.posts",
  "circles_app.liveSignals",
]);

const EXECUTOR_COLUMN_UPDATE = new Map<string, ReadonlySet<string>>([
  ["circles_admin.operators", new Set(["last_active_at"])],
  ["circles_admin.sessions", new Set(["created_at"])],
  ["circles_app.users", new Set(["updatedAt"])],
  ["circles_app.profiles", new Set(["name", "handle", "bio", "updatedAt"])],
  [
    "circles_app.circles",
    new Set(["welcomeMessage", "rules", "pinnedPostId", "updatedAt"]),
  ],
  ["circles_app.memberships", new Set(["role", "updatedAt"])],
  ["circles_app.moderationCases", new Set(["status", "resolvedAt"])],
  ["circles_app.streams", new Set(["status", "endedAt"])],
  [
    "circles_app.activeHostLeases",
    new Set(["hostId", "streamId", "lastHeartbeatAt"]),
  ],
]);

const REQUIRED_LOCK_POLICIES = [
  {
    relation: "circles_app.users",
    name: "circles_admin_native_users_lock_only",
  },
  {
    relation: "circles_admin.operators",
    name: "circles_admin_native_operators_lock",
  },
  {
    relation: "circles_admin.sessions",
    name: "circles_admin_native_sessions_lock",
  },
] as const;

const PROTECTED_RUNTIME_SELECTS = [
  { relation: "circles_app.messages" },
  { relation: "circles_app.applicationSessions" },
  { relation: "circles_app.liveSignals", columns: ["payload"] },
  { relation: "circles_app.posts", columns: ["media"] },
  { relation: "circles_app.reports", columns: ["reporterId"] },
  {
    relation: "circles_app.profiles",
    columns: ["interests", "onboardingStep", "onboardingCompletedAt"],
  },
  { relation: "circles_app.follows", columns: ["followerId", "followingId"] },
] as const;

const PRIVATE_READ_BOUNDARY_PREFIX = "Private read boundary:";

/**
 * Runtime receives only the listed column grants for de-identified aggregate
 * projections. The native executor's separate preference/item access remains
 * necessary for reviewed definer operations and is deliberately not changed.
 */
const RUNTIME_AGGREGATE_SELECT_COLUMNS = new Map<string, ReadonlySet<string>>([
  ["circles_app.activityItems", new Set(["kind", "readAt"])],
  ["circles_app.socialUploads", new Set(["mimeType", "bytes", "claimedAt"])],
]);

const RUNTIME_PRIVATE_RELATIONS = new Set<string>([
  "circles_app.conversations",
  "circles_app.conversationParticipants",
  "circles_app.activityPreferences",
  "circles_app.activityCirclePreferences",
  ...RUNTIME_AGGREGATE_SELECT_COLUMNS.keys(),
  ...[
    "accountSuspensions",
    "circleBans",
    "circleMemberAudit",
    "contentTakedowns",
    "devicePushTokens",
    "directMessageRequests",
    "liveViewerMutes",
    "mediaDeletionJobs",
    "moderationAppeals",
    "postShares",
    "postVideoPosters",
    "rateLimitBuckets",
    "safetyAdminActions",
    "safetyReportAttempts",
    "safetyReports",
    "scheduledStreams",
    "teenGraduationChoices",
    "teenGraduationReminders",
    "userAgeRecords",
    "userBlockCutoffs",
    "userBlocks",
    "userMutes",
  ].map(name => `circles_app.${name}`),
]);

/** True only for native-capability drift that must also block source reads. */
export function isReadBoundaryCapabilityIssue(issue: string): boolean {
  return issue.startsWith(PRIVATE_READ_BOUNDARY_PREFIX);
}

function relationKey(schema: unknown, table: unknown): string {
  return `${String(schema)}.${String(table)}`;
}

function policyExpression(value: unknown): string {
  let expression = normalizedWhitespace(value).replace(/\s+/g, "");
  while (expression.startsWith("(") && expression.endsWith(")")) {
    expression = expression.slice(1, -1);
  }
  return expression.toLowerCase();
}

function hasColumnPrivilege(row: Row, prefix: string): boolean {
  return (
    normalizedBoolean(row[`${prefix}_table_select`]) ||
    normalizedBoolean(row[`${prefix}_column_select`])
  );
}

function issueForRequiredPrivilege(
  rows: readonly Row[],
  relation: string,
  kind: "table_select" | "table_insert" | "table_delete"
): string[] {
  const row = rows.find(
    item => relationKey(item.schema_name, item.table_name) === relation
  );
  if (!row || !normalizedBoolean(row[`executor_${kind}`])) {
    const label = kind.replace("table_", "").toUpperCase();
    return [`${relation}: executor lacks required ${label} privilege`];
  }
  return [];
}

function issueForRequiredColumnInsertPrivilege(
  rows: readonly Row[],
  relation: string,
  column: string
): string[] {
  const row = rows.find(
    item =>
      relationKey(item.schema_name, item.table_name) === relation &&
      String(item.column_name) === column
  );
  if (!row || !normalizedBoolean(row.executor_column_insert)) {
    return [`${relation}.${column}: executor lacks required INSERT privilege`];
  }
  return [];
}

function functionIssues(rows: readonly Row[]): string[] {
  const issues: string[] = [];
  for (const contract of ALL_FUNCTION_CONTRACTS) {
    const matches = rows.filter(row => String(row.proname) === contract.name);
    const exact = matches.filter(
      row => normalizedWhitespace(row.argtypes) === contract.argtypes
    );
    if (contract.optional && matches.length === 0) continue;
    if (exact.length !== 1 || matches.length !== 1) {
      issues.push(
        `${contract.name}: required signature is missing or overloaded`
      );
      continue;
    }
    const row = exact[0]!;
    if (!normalizedBoolean(row.owner_execute))
      issues.push(
        `${contract.name}: native executor owner EXECUTE is required`
      );
    if (normalizedBoolean(row.execute_grantor_drift))
      issues.push(
        `${contract.name}: EXECUTE grantor differs from immutable owner ACL`
      );
    if (row.prokind !== "f")
      issues.push(`${contract.name}: exact function kind is required`);
    if (normalizedBoolean(row.named_execute_grant_option))
      issues.push(`${contract.name}: named EXECUTE grant option is unapproved`);
    if (String(row.owner_name) !== EXECUTOR_ROLE) {
      issues.push(`${contract.name}: owner is not the native executor`);
    }
    if (!normalizedBoolean(row.prosecdef)) {
      issues.push(`${contract.name}: SECURITY DEFINER is required`);
    }
    if (
      settings(row.function_config).length !== 1 ||
      settings(row.function_config)[0]?.toLowerCase() !== EXPECTED_SEARCH_PATH
    ) {
      issues.push(`${contract.name}: explicit safe search_path is missing`);
    }
    if (contract.runtimeCallable && !normalizedBoolean(row.runtime_execute)) {
      issues.push(`${contract.name}: admin runtime EXECUTE is missing`);
    }
    if (normalizedBoolean(row.public_execute)) {
      issues.push(`${contract.name}: PUBLIC EXECUTE must be revoked`);
    }
    const expectedGrantees = contract.runtimeCallable ? [RUNTIME_ROLE] : [];
    const actualGrantees = roleNames(row.named_execute_grantees).sort();
    if (
      actualGrantees.length !== expectedGrantees.length ||
      actualGrantees.some(
        (grantee, index) => grantee !== expectedGrantees[index]
      )
    ) {
      issues.push(
        `${contract.name}: named EXECUTE grantees differ from the reviewed contract`
      );
    }
    if (!contract.runtimeCallable && normalizedBoolean(row.runtime_execute)) {
      issues.push(
        `${contract.name}: internal helper may not be runtime callable`
      );
    }
  }
  return issues;
}

function roleIssues(row: Row | undefined): string[] {
  if (!row) return ["Native executor role is missing"];
  const issues: string[] = [];
  if (!normalizedBoolean(row.runtime_exists)) {
    issues.push("Admin runtime role is missing");
  }
  if (normalizedBoolean(row.executor_can_login)) {
    issues.push("Native executor must be NOLOGIN");
  }
  if (normalizedBoolean(row.executor_is_superuser)) {
    issues.push("Native executor must be NOSUPERUSER");
  }
  if (normalizedBoolean(row.executor_can_create_database))
    issues.push("Native executor must be NOCREATEDB");
  if (normalizedBoolean(row.executor_replication))
    issues.push("Native executor must be NOREPLICATION");
  if (normalizedBoolean(row.executor_schema_create))
    issues.push("Native executor may not retain schema CREATE");
  if (normalizedBoolean(row.executor_owns_source))
    issues.push("Native executor may not own source relations");
  if (normalizedBoolean(row.executor_can_create_role)) {
    issues.push("Native executor must be NOCREATEROLE");
  }
  if (normalizedBoolean(row.executor_bypasses_rls)) {
    issues.push("Native executor must be NOBYPASSRLS");
  }
  if (normalizedBoolean(row.executor_inherits)) {
    issues.push("Native executor must be NOINHERIT");
  }
  if (normalizedBoolean(row.runtime_can_set_executor)) {
    issues.push("Admin runtime may not SET the native executor role");
  }
  if (normalizedBoolean(row.runtime_is_executor_member)) {
    issues.push("Admin runtime may not be a native executor member");
  }
  return issues;
}

function roleEdgeIssues(
  rows: readonly Row[],
  role: Row | undefined,
  cohorts: ReadonlySet<NativeCohort> = new Set()
): string[] {
  if (!role) return [];
  const schemaOwner = String(role.admin_schema_owner ?? "");
  if (!schemaOwner) {
    return ["circles_admin schema owner metadata is unavailable"];
  }
  const issues: string[] = [];
  const creatorEdges = rows.filter(
    row =>
      String(row.direction) === "incoming" &&
      Number(row.depth) === 1 &&
      String(row.member_name) === schemaOwner &&
      String(row.role_name) === EXECUTOR_ROLE
  );
  const adminCreatorCount = creatorEdges.filter(
    row =>
      normalizedBoolean(row.admin_option) &&
      !normalizedBoolean(row.inherit_option) &&
      !normalizedBoolean(row.set_option)
  ).length;
  if (
    adminCreatorCount > 1 ||
    (["G09", "G10", "G11", "G08"].some(group =>
      cohorts.has(group as NativeCohort)
    ) &&
      adminCreatorCount !== 1)
  ) {
    issues.push(
      "Native executor creator ADMIN membership differs from exact current cohort"
    );
  }
  const inertCreatorEdges = creatorEdges.filter(
    row =>
      !normalizedBoolean(row.admin_option) &&
      !normalizedBoolean(row.inherit_option) &&
      !normalizedBoolean(row.set_option) &&
      row.grantor_name === schemaOwner
  );
  // Original G08's saved-MEMBER SET-option cleanup retains one self-granted,
  // inert creator edge. It confers no new effective rights beside the existing
  // creator ADMIN edge. Only this reviewed current G08 cohort may contain it.
  const allowG08InertCreator =
    cohorts.has("G08") &&
    adminCreatorCount === 1 &&
    inertCreatorEdges.length === 1;
  for (const row of rows) {
    const allowedCreatorEdge =
      String(row.direction) === "incoming" &&
      Number(row.depth) === 1 &&
      String(row.member_name) === schemaOwner &&
      String(row.role_name) === EXECUTOR_ROLE &&
      normalizedBoolean(row.admin_option) &&
      !normalizedBoolean(row.inherit_option) &&
      !normalizedBoolean(row.set_option);
    if (
      !allowedCreatorEdge &&
      !(allowG08InertCreator && inertCreatorEdges[0] === row)
    ) {
      issues.push(
        `Native executor has an unapproved ${String(row.direction)} membership edge`
      );
    }
  }
  return [...new Set(issues)];
}

function executorOwnedFunctionIssues(rows: readonly Row[]): string[] {
  const issues: string[] = [];
  for (const row of rows) {
    const expected =
      String(row.schema_name) === "circles_admin" &&
      ALL_FUNCTION_CONTRACTS.some(
        contract =>
          contract.name === String(row.proname) &&
          contract.argtypes === normalizedWhitespace(row.argtypes)
      );
    if (!expected) {
      issues.push("Native executor owns an unexpected callable helper");
    }
  }
  return [...new Set(issues)];
}

function privateRuntimeReadIssues(
  relationRows: ReadonlyMap<string, readonly Row[]>
): string[] {
  const issues: string[] = [];
  const privateRelations = new Set([
    ...RUNTIME_PRIVATE_RELATIONS,
    ...[...relationRows.keys()].filter(
      key =>
        !key.startsWith("circles_app.") && !key.startsWith("circles_admin.")
    ),
  ]);
  for (const relation of privateRelations) {
    const rows = relationRows.get(relation) ?? [];
    if (rows.some(row => normalizedBoolean(row.runtime_table_select))) {
      issues.push(
        `${PRIVATE_READ_BOUNDARY_PREFIX} ${relation} has a runtime table SELECT grant`
      );
    }

    const allowedAggregateInputs =
      RUNTIME_AGGREGATE_SELECT_COLUMNS.get(relation);
    for (const row of rows) {
      const column = String(row.column_name);
      if (
        normalizedBoolean(row.runtime_column_select) &&
        !allowedAggregateInputs?.has(column)
      ) {
        issues.push(
          `${PRIVATE_READ_BOUNDARY_PREFIX} ${relation}.${column} has an unapproved runtime SELECT grant`
        );
      }
    }
  }
  return [...new Set(issues)];
}

/** True when any removal-hold routine is present in circles_admin. */
function removalHoldPresent(functionRows: readonly Row[]): boolean {
  return functionRows.some(row =>
    REMOVAL_HOLD_ROUTINES.includes(String(row.proname))
  );
}

function removalHoldCompletenessIssues(functionRows: readonly Row[]): string[] {
  if (!removalHoldPresent(functionRows)) return [];
  const missing = REMOVAL_HOLD_ROUTINES.filter(
    name => !functionRows.some(row => String(row.proname) === name)
  );
  return missing.length > 0
    ? ["Removal hold routines are only partly installed"]
    : [];
}

function relationIssues(
  rows: readonly Row[],
  removalHold = false,
  cohorts: ReadonlySet<NativeCohort> = new Set()
): string[] {
  const issues: string[] = [];
  const tableSelect = new Set([
    ...EXECUTOR_TABLE_SELECT,
    ...(removalHold ? REMOVAL_HOLD_TABLE_SELECT : []),
  ]);
  const tableInsert = new Set([
    ...EXECUTOR_TABLE_INSERT,
    ...(removalHold ? REMOVAL_HOLD_TABLE_INSERT : []),
  ]);
  const tableDelete = new Set([
    ...EXECUTOR_TABLE_DELETE,
    ...(removalHold ? REMOVAL_HOLD_TABLE_DELETE : []),
  ]);
  const columnSelect = new Map(
    [...EXECUTOR_COLUMN_SELECT].map(([key, value]) => [key, new Set(value)])
  );
  const columnInsert = new Map(
    [...EXECUTOR_COLUMN_INSERT].map(([key, value]) => [key, new Set(value)])
  );
  const columnUpdate = new Map(
    [...EXECUTOR_COLUMN_UPDATE].map(([key, value]) => [key, new Set(value)])
  );
  // G13 intentionally replaces the old locking-only UPDATE(updatedAt) grant
  // with UPDATE(operatorVerified) only; retaining either broader grant is drift.
  if (cohorts.has("G13"))
    columnUpdate.get("circles_app.users")?.delete("updatedAt");
  for (const cohort of cohorts) {
    if (cohort === "hold") continue;
    for (const grant of NATIVE_COHORT_CONTRACTS.grants[cohort]) {
      const relation = `${grant.schema}.${grant.table}`;
      const privilege = "privilege" in grant ? grant.privilege : "SELECT";
      const columns = grant.columns;
      if (!columns) {
        if (privilege === "DELETE") tableDelete.add(relation);
        if (privilege === "SELECT") tableSelect.add(relation);
        if (privilege === "INSERT") tableInsert.add(relation);
      } else {
        const map =
          privilege === "SELECT"
            ? columnSelect
            : privilege === "INSERT"
              ? columnInsert
              : columnUpdate;
        const available = map.get(relation) ?? new Set<string>();
        columns.forEach(column => available.add(column));
        map.set(relation, available);
      }
    }
  }
  const relationRows = new Map<string, Row[]>();
  for (const row of rows) {
    const key = relationKey(row.schema_name, row.table_name);
    const existing = relationRows.get(key) ?? [];
    existing.push(row);
    relationRows.set(key, existing);
  }

  for (const relation of tableSelect) {
    issues.push(...issueForRequiredPrivilege(rows, relation, "table_select"));
  }
  for (const relation of tableInsert) {
    issues.push(...issueForRequiredPrivilege(rows, relation, "table_insert"));
  }
  for (const [relation, columns] of columnInsert) {
    for (const column of columns) {
      issues.push(
        ...issueForRequiredColumnInsertPrivilege(rows, relation, column)
      );
    }
  }
  for (const relation of tableDelete) {
    issues.push(...issueForRequiredPrivilege(rows, relation, "table_delete"));
  }

  for (const [relation, columns] of columnSelect) {
    const available = relationRows.get(relation) ?? [];
    for (const column of columns) {
      const row = available.find(item => String(item.column_name) === column);
      if (!row || !hasColumnPrivilege(row, "executor")) {
        issues.push(
          `${relation}.${column}: executor lacks required SELECT privilege`
        );
      }
    }
  }
  for (const [relation, columns] of columnUpdate) {
    const available = relationRows.get(relation) ?? [];
    for (const column of columns) {
      const row = available.find(item => String(item.column_name) === column);
      if (!row || !normalizedBoolean(row.executor_column_update)) {
        issues.push(
          `${relation}.${column}: executor lacks required UPDATE privilege`
        );
      }
    }
  }

  for (const [relation, available] of relationRows) {
    const isAppRelation = relation.startsWith("circles_app.");
    for (const row of available) {
      const column = String(row.column_name);
      const allowedSelect =
        tableSelect.has(relation) ||
        columnSelect.get(relation)?.has(column) === true;
      const allowedUpdate = columnUpdate.get(relation)?.has(column) === true;
      const allowedTableInsert = tableInsert.has(relation);
      const allowedColumnInsert =
        columnInsert.get(relation)?.has(column) === true;
      const allowedDelete = tableDelete.has(relation);

      if (
        normalizedBoolean(row.executor_table_update) ||
        (normalizedBoolean(row.executor_column_update) && !allowedUpdate)
      ) {
        issues.push(
          `${relation}.${column}: executor has an unapproved UPDATE privilege`
        );
      }
      if (
        (normalizedBoolean(row.executor_table_insert) && !allowedTableInsert) ||
        (normalizedBoolean(row.executor_column_insert) &&
          !allowedTableInsert &&
          !allowedColumnInsert)
      ) {
        issues.push(
          `${relation}.${column}: executor has an unapproved INSERT privilege`
        );
      }
      if (normalizedBoolean(row.executor_table_delete) && !allowedDelete) {
        issues.push(`${relation}: executor has an unapproved DELETE privilege`);
      }
      if (normalizedBoolean(row.executor_table_truncate)) {
        issues.push(
          `${relation}: executor has an unapproved TRUNCATE privilege`
        );
      }
      if (
        (normalizedBoolean(row.executor_table_select) ||
          normalizedBoolean(row.executor_column_select)) &&
        !allowedSelect
      ) {
        issues.push(
          `${relation}.${column}: executor has an unapproved SELECT privilege`
        );
      }

      if (
        normalizedBoolean(row.executor_table_references) ||
        normalizedBoolean(row.executor_table_trigger) ||
        normalizedBoolean(row.executor_table_maintain) ||
        normalizedBoolean(row.executor_column_references)
      ) {
        issues.push(
          `${relation}.${column}: executor has unapproved REFERENCES/TRIGGER/MAINTAIN privilege`
        );
      }
      if (isAppRelation || !relation.startsWith("circles_admin.")) {
        const runtimeWrites =
          normalizedBoolean(row.runtime_table_insert) ||
          normalizedBoolean(row.runtime_table_update) ||
          normalizedBoolean(row.runtime_table_delete) ||
          normalizedBoolean(row.runtime_table_truncate) ||
          normalizedBoolean(row.runtime_column_insert) ||
          normalizedBoolean(row.runtime_column_update);
        if (runtimeWrites) {
          issues.push(
            `${relation}.${column}: admin runtime has direct source write privilege`
          );
        }
      }
    }
  }

  issues.push(...privateRuntimeReadIssues(relationRows));

  for (const protectedRead of PROTECTED_RUNTIME_SELECTS) {
    const available = relationRows.get(protectedRead.relation) ?? [];
    const columns =
      "columns" in protectedRead ? protectedRead.columns : undefined;
    if (!columns) {
      if (available.some(row => hasColumnPrivilege(row, "runtime"))) {
        issues.push(
          `${PRIVATE_READ_BOUNDARY_PREFIX} ${protectedRead.relation}: admin runtime may read protected rows`
        );
      }
      continue;
    }
    for (const column of columns) {
      const row = available.find(item => String(item.column_name) === column);
      if (row && hasColumnPrivilege(row, "runtime")) {
        issues.push(
          `${PRIVATE_READ_BOUNDARY_PREFIX} ${protectedRead.relation}.${column}: admin runtime may read protected data`
        );
      }
    }
  }

  const auditRows = relationRows.get("circles_admin.audit") ?? [];
  if (
    auditRows.some(
      row =>
        normalizedBoolean(row.runtime_table_update) ||
        normalizedBoolean(row.runtime_table_delete) ||
        normalizedBoolean(row.runtime_column_update)
    )
  ) {
    issues.push(
      "circles_admin.audit: admin runtime may not UPDATE or DELETE audit rows"
    );
  }
  return [...new Set(issues)];
}

function policyIssues(
  relationRows: readonly Row[],
  policyRows: readonly Row[],
  cohorts: ReadonlySet<NativeCohort> = new Set()
): string[] {
  const issues: string[] = [];
  for (const expected of REQUIRED_LOCK_POLICIES) {
    const relation = relationRows.find(
      row => relationKey(row.schema_name, row.table_name) === expected.relation
    );
    const capturedUsers = MOBILE_SCHEMA.tables.find(
      table => table.table_name === "users"
    );
    const expectedEnabled =
      expected.relation === "circles_app.users"
        ? capturedUsers!.rls_enabled
        : true;
    const current49 = relationRows.some(
      row =>
        row.schema_name === "circles_app" && row.table_name === "userAgeRecords"
    );
    const expectedForced =
      expected.relation === "circles_app.users"
        ? current49
          ? true
          : capturedUsers!.rls_forced
        : true;
    if (
      !relation ||
      normalizedBoolean(relation.rls_enabled) !== expectedEnabled ||
      normalizedBoolean(relation.rls_forced) !== expectedForced
    ) {
      issues.push(
        `${expected.relation}: lock-policy RLS differs from the preserved source contract`
      );
    }
    const policy = policyRows.find(
      row =>
        relationKey(row.schema_name, row.table_name) === expected.relation &&
        String(row.policy_name) ===
          (expected.relation === "circles_app.users" && cohorts.has("G13")
            ? "circles_admin_native_users_badge_only"
            : expected.name)
    );
    if (
      !policy ||
      normalizedBoolean(policy.polpermissive) ||
      String(policy.polcmd) !== "w" ||
      policyExpression(policy.qual) !== "true" ||
      policyExpression(policy.with_check) !==
        (expected.relation === "circles_app.users" && cohorts.has("G13")
          ? "true"
          : "false") ||
      roleNames(policy.policy_roles).length !== 1 ||
      roleNames(policy.policy_roles)[0] !== EXECUTOR_ROLE
    ) {
      issues.push(
        `${expected.relation}: required restrictive lock-only UPDATE policy is missing`
      );
    }
  }
  if (
    cohorts.has("G13") &&
    policyRows.some(
      row =>
        row.schema_name === "circles_app" &&
        row.table_name === "users" &&
        row.policy_name === "circles_admin_native_users_lock_only"
    )
  )
    issues.push(
      "G13: old lock-only users policy must not coexist with badge-only successor"
    );
  for (const cohort of cohorts) {
    for (const expected of NATIVE_COHORT_CONTRACTS.policies[cohort]) {
      const matches = policyRows.filter(
        row =>
          relationKey(row.schema_name, row.table_name) ===
            `${expected.schemaname}.${expected.tablename}` &&
          row.policy_name === expected.policyname
      );
      const row = matches[0];
      const cmd: Record<string, string> = {
        SELECT: "r",
        INSERT: "a",
        UPDATE: "w",
        DELETE: "d",
        ALL: "*",
      };
      if (
        matches.length !== 1 ||
        !row ||
        normalizedBoolean(row.polpermissive) !==
          (expected.permissive === "PERMISSIVE") ||
        row.polcmd !== cmd[expected.cmd] ||
        policyExpression(row.qual) !== policyExpression(expected.qual) ||
        policyExpression(row.with_check) !==
          policyExpression(expected.with_check) ||
        roleNames(row.policy_roles).join(",") !==
          "circles_admin_native_executor"
      ) {
        issues.push(
          `${expected.schemaname}.${expected.tablename}: exact ${cohort} policy ${expected.policyname} differs`
        );
      }
    }
  }
  const provider = policyRows.filter(
    row =>
      row.schema_name === "circles_admin" &&
      row.table_name === "sessions" &&
      row.policy_name === "circles_admin_sessions_provider_allowed"
  );
  const row = provider[0];
  if (
    provider.length !== 1 ||
    !row ||
    normalizedBoolean(row.polpermissive) ||
    row.polcmd !== "r" ||
    row.with_check !== null ||
    policyExpression(row.qual) !==
      policyExpression(
        "circles_admin.supabase_session_allowed((fingerprint)::text)"
      ) ||
    roleNames(row.policy_roles).sort().join(",") !==
      "circles_admin_native_executor,circles_admin_runtime"
  ) {
    issues.push(
      "circles_admin.sessions: exact restrictive provider-bound SELECT policy differs"
    );
  }
  return issues;
}

/**
 * Inspects only bounded PostgreSQL catalog metadata. A clean result means the
 * named capability configuration is present; it does not execute an operation
 * or assert that a source mutation has run successfully.
 */
export async function nativeCapabilityIssues(
  pool: AdminQueryClient
): Promise<string[]> {
  try {
    const functionNames = ALL_FUNCTION_CONTRACTS.map(contract => contract.name);
    const [
      functionResult,
      executorOwnedFunctionResult,
      roleResult,
      roleEdgeResult,
      relationResult,
      policyResult,
      runtimeBoundary,
      sequenceResult,
      dependencyResult,
      triggerResult,
    ] = await Promise.all([
      pool.query<Row>(
        `SELECT p.proname,
                pg_catalog.oidvectortypes(p.proargtypes) AS argtypes,
                p.prokind,
                p.proargnames[1:p.pronargs] AS argument_names,
                pg_catalog.has_function_privilege(p.proowner,p.oid,'EXECUTE') AS owner_execute,
                EXISTS(SELECT 1 FROM pg_catalog.aclexplode(COALESCE(p.proacl,pg_catalog.acldefault('f',p.proowner))) a WHERE a.privilege_type='EXECUTE' AND a.grantor<>p.proowner) AS execute_grantor_drift,
                EXISTS(SELECT 1 FROM pg_catalog.aclexplode(COALESCE(p.proacl,pg_catalog.acldefault('f',p.proowner))) a WHERE a.grantee<>p.proowner AND a.is_grantable) AS named_execute_grant_option,
                p.prosecdef,
                p.provolatile, p.proisstrict, p.proleakproof, p.proparallel, p.proretset, p.pronargdefaults,
                pg_catalog.pg_get_function_result(p.oid) AS return_type,
                (SELECT l.lanname FROM pg_catalog.pg_language l WHERE l.oid=p.prolang) AS language_name,
                pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p.prosrc,'UTF8')),'hex') AS body_sha256,
                pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(CASE WHEN p.prokind='f' THEN pg_catalog.pg_get_functiondef(p.oid) ELSE '' END,'UTF8')),'hex') AS definition_sha256,
                owner.rolname AS owner_name,
                p.proconfig AS function_config,
                pg_catalog.has_function_privilege($3::name, p.oid, 'EXECUTE') AS runtime_execute,
                pg_catalog.has_function_privilege('public', p.oid, 'EXECUTE') AS public_execute,
                ARRAY(
                  SELECT grantee.rolname
                  FROM pg_catalog.aclexplode(
                    COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))
                  ) AS acl
                  JOIN pg_catalog.pg_roles grantee ON grantee.oid = acl.grantee
                  WHERE acl.privilege_type = 'EXECUTE'
                    AND acl.grantee <> p.proowner
                  ORDER BY grantee.rolname
                )::text[] AS named_execute_grantees
           FROM pg_catalog.pg_proc p
           JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
           JOIN pg_catalog.pg_roles owner ON owner.oid = p.proowner
          WHERE n.nspname = $1
            AND p.proname = ANY($2::text[])
          ORDER BY p.proname, p.oid
          LIMIT ${MAX_FUNCTION_ROWS}`,
        ["circles_admin", functionNames, RUNTIME_ROLE]
      ),
      pool.query<Row>(
        `SELECT n.nspname AS schema_name, p.proname,
                pg_catalog.oidvectortypes(p.proargtypes) AS argtypes
           FROM pg_catalog.pg_proc p
           JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
           JOIN pg_catalog.pg_roles owner ON owner.oid = p.proowner
          WHERE owner.rolname = $1
          ORDER BY n.nspname, p.proname, p.oid
          LIMIT ${MAX_EXECUTOR_OWNED_FUNCTION_ROWS}`,
        [EXECUTOR_ROLE]
      ),
      pool.query<Row>(
        `SELECT executor.rolcanlogin AS executor_can_login,
                executor.rolsuper AS executor_is_superuser,
                executor.rolcreaterole AS executor_can_create_role,
                executor.rolcreatedb AS executor_can_create_database, executor.rolreplication AS executor_replication,
                pg_catalog.has_schema_privilege(executor.oid,'circles_admin','CREATE') OR pg_catalog.has_schema_privilege(executor.oid,'circles_app','CREATE') AS executor_schema_create,
                EXISTS(SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE c.relowner=executor.oid AND n.nspname LIKE 'circles_%') AS executor_owns_source,
                executor.rolbypassrls AS executor_bypasses_rls,
                executor.rolinherit AS executor_inherits,
                runtime.oid IS NOT NULL AS runtime_exists,
                pg_catalog.pg_has_role(runtime.oid, executor.oid, 'SET') AS runtime_can_set_executor,
                pg_catalog.pg_has_role(runtime.oid, executor.oid, 'MEMBER') AS runtime_is_executor_member,
                (
                  SELECT owner.rolname
                  FROM pg_catalog.pg_namespace admin_schema
                  JOIN pg_catalog.pg_roles owner ON owner.oid = admin_schema.nspowner
                  WHERE admin_schema.nspname = 'circles_admin'
                ) AS admin_schema_owner
           FROM pg_catalog.pg_roles executor
           LEFT JOIN pg_catalog.pg_roles runtime ON runtime.rolname = $2
          WHERE executor.rolname = $1
          LIMIT 1`,
        [EXECUTOR_ROLE, RUNTIME_ROLE]
      ),
      pool.query<Row>(
        `WITH RECURSIVE incoming(direction, depth, member_oid, role_oid, admin_option, inherit_option, set_option, grantor_oid, path) AS (
             SELECT 'incoming'::text,
                    1,
                    membership.member,
                    membership.roleid,
                    membership.admin_option,
                    membership.inherit_option,
                    membership.set_option,
                    membership.grantor,
                    ARRAY[membership.roleid, membership.member]::oid[]
             FROM pg_catalog.pg_auth_members membership
             JOIN pg_catalog.pg_roles executor ON executor.oid = membership.roleid
             WHERE executor.rolname = $1
             UNION ALL
             SELECT 'incoming'::text,
                    incoming.depth + 1,
                    membership.member,
                    membership.roleid,
                    membership.admin_option,
                    membership.inherit_option,
                    membership.set_option,
                    membership.grantor,
                    incoming.path || membership.member
             FROM pg_catalog.pg_auth_members membership
             JOIN incoming ON membership.roleid = incoming.member_oid
             WHERE NOT membership.member = ANY(incoming.path)
               AND incoming.depth < 64
           ),
           outgoing(direction, depth, member_oid, role_oid, admin_option, inherit_option, set_option, grantor_oid, path) AS (
             SELECT 'outgoing'::text,
                    1,
                    membership.member,
                    membership.roleid,
                    membership.admin_option,
                    membership.inherit_option,
                    membership.set_option,
                    membership.grantor,
                    ARRAY[membership.member, membership.roleid]::oid[]
             FROM pg_catalog.pg_auth_members membership
             JOIN pg_catalog.pg_roles executor ON executor.oid = membership.member
             WHERE executor.rolname = $1
             UNION ALL
             SELECT 'outgoing'::text,
                    outgoing.depth + 1,
                    membership.member,
                    membership.roleid,
                    membership.admin_option,
                    membership.inherit_option,
                    membership.set_option,
                    membership.grantor,
                    outgoing.path || membership.roleid
             FROM pg_catalog.pg_auth_members membership
             JOIN outgoing ON membership.member = outgoing.role_oid
             WHERE NOT membership.roleid = ANY(outgoing.path)
               AND outgoing.depth < 64
           )
           SELECT edge.direction,
                  edge.depth,
                  member_role.rolname AS member_name,
                  role_role.rolname AS role_name,
                  grantor_role.rolname AS grantor_name,
                  edge.admin_option,
                  edge.inherit_option,
                  edge.set_option
           FROM (
             SELECT * FROM incoming
             UNION ALL
             SELECT * FROM outgoing
           ) AS edge
           JOIN pg_catalog.pg_roles member_role ON member_role.oid = edge.member_oid
           JOIN pg_catalog.pg_roles role_role ON role_role.oid = edge.role_oid
           JOIN pg_catalog.pg_roles grantor_role ON grantor_role.oid = edge.grantor_oid
          ORDER BY edge.direction, edge.depth, member_role.rolname, role_role.rolname
          LIMIT ${MAX_ROLE_EDGE_ROWS}`,
        [EXECUTOR_ROLE]
      ),
      pool.query<Row>(
        `SELECT n.nspname AS schema_name,
                c.relname AS table_name,
                c.relrowsecurity AS rls_enabled,
                c.relforcerowsecurity AS rls_forced,
                a.attname AS column_name,
                pg_catalog.has_table_privilege($4::name, c.oid, 'SELECT') AS runtime_table_select,
                pg_catalog.has_table_privilege($4::name, c.oid, 'INSERT') AS runtime_table_insert,
                pg_catalog.has_table_privilege($4::name, c.oid, 'UPDATE') AS runtime_table_update,
                pg_catalog.has_table_privilege($4::name, c.oid, 'DELETE') AS runtime_table_delete,
                pg_catalog.has_table_privilege($4::name, c.oid, 'TRUNCATE') AS runtime_table_truncate,
                pg_catalog.has_column_privilege($4::name, c.oid, a.attnum, 'SELECT') AS runtime_column_select,
                pg_catalog.has_column_privilege($4::name, c.oid, a.attnum, 'INSERT') AS runtime_column_insert,
                pg_catalog.has_column_privilege($4::name, c.oid, a.attnum, 'UPDATE') AS runtime_column_update,
                pg_catalog.has_table_privilege($5::name, c.oid, 'SELECT') AS executor_table_select,
                pg_catalog.has_table_privilege($5::name, c.oid, 'INSERT') AS executor_table_insert,
                pg_catalog.has_table_privilege($5::name, c.oid, 'UPDATE') AS executor_table_update,
                pg_catalog.has_table_privilege($5::name, c.oid, 'DELETE') AS executor_table_delete,
                pg_catalog.has_table_privilege($5::name, c.oid, 'TRUNCATE') AS executor_table_truncate,
                pg_catalog.has_table_privilege($5::name,c.oid,'REFERENCES') AS executor_table_references,
                pg_catalog.has_table_privilege($5::name,c.oid,'TRIGGER') AS executor_table_trigger,
                pg_catalog.has_table_privilege($5::name,c.oid,'MAINTAIN') AS executor_table_maintain,
                pg_catalog.has_column_privilege($5::name,c.oid,a.attnum,'REFERENCES') AS executor_column_references,
                pg_catalog.has_column_privilege($5::name, c.oid, a.attnum, 'SELECT') AS executor_column_select,
                pg_catalog.has_column_privilege($5::name, c.oid, a.attnum, 'INSERT') AS executor_column_insert,
                pg_catalog.has_column_privilege($5::name, c.oid, a.attnum, 'UPDATE') AS executor_column_update
           FROM pg_catalog.pg_class c
           JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
           JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
          WHERE (((n.nspname = $1 OR n.nspname IN ('circles_auth','circles_identity','circles_media','circles_ops','circles_publish','circles_retention','circles_stories')) AND c.relkind IN ('r', 'p'))
                 OR (n.nspname = $2 AND c.relname = ANY($3::text[]) AND c.relkind IN ('r', 'p')))
            AND a.attnum > 0
            AND NOT a.attisdropped
          ORDER BY n.nspname, c.relname, a.attnum
          LIMIT ${MAX_RELATION_ROWS}`,
        [
          "circles_app",
          "circles_admin",
          ["audit", "operators", "sessions"],
          RUNTIME_ROLE,
          EXECUTOR_ROLE,
        ]
      ),
      pool.query<Row>(
        `SELECT n.nspname AS schema_name,
                c.relname AS table_name,
                p.polname AS policy_name,
                p.polpermissive,
                p.polcmd,
                pg_catalog.pg_get_expr(p.polqual, p.polrelid) AS qual,
                pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid) AS with_check,
                ARRAY(
                  SELECT role.rolname
                    FROM pg_catalog.pg_roles role
                   WHERE role.oid = ANY(p.polroles)
                   ORDER BY role.rolname
                )::text[] AS policy_roles
           FROM pg_catalog.pg_policy p
           JOIN pg_catalog.pg_class c ON c.oid = p.polrelid
           JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
          WHERE (n.nspname = $1 AND $2::text IS NOT NULL)
             OR (n.nspname = $3 AND c.relname = ANY($4::text[]))
          ORDER BY n.nspname, c.relname, p.polname
          LIMIT ${MAX_POLICY_ROWS}`,
        ["circles_app", "users", "circles_admin", ["operators", "sessions"]]
      ),
      runtimeBoundaryIssues(pool),
      pool.query<Row>(
        `SELECT n.nspname AS schema_name,c.relname AS sequence_name,
        pg_catalog.has_sequence_privilege($1::name,c.oid,'USAGE') AS executor_usage,
        pg_catalog.has_sequence_privilege($1::name,c.oid,'SELECT') AS executor_select,
        pg_catalog.has_sequence_privilege($1::name,c.oid,'UPDATE') AS executor_update,
        pg_catalog.has_sequence_privilege($2::name,c.oid,'USAGE') AS runtime_usage,
        pg_catalog.has_sequence_privilege($2::name,c.oid,'SELECT') AS runtime_select,
        pg_catalog.has_sequence_privilege($2::name,c.oid,'UPDATE') AS runtime_update
        FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname LIKE 'circles_%' AND c.relkind='S' ORDER BY n.nspname,c.relname LIMIT 256`,
        [EXECUTOR_ROLE, RUNTIME_ROLE]
      ),
      pool.query<Row>(
        `SELECT p.proname,pg_catalog.pg_get_userbyid(p.proowner) AS owner_name,p.prosecdef,p.proconfig AS function_config,p.proacl::text AS acl,
        pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.pg_get_functiondef(p.oid),'UTF8')),'hex') AS definition_sha256,
        pg_catalog.has_function_privilege($1::name,p.oid,'EXECUTE') AS executor_execute
        FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
        WHERE n.nspname='circles_admin' AND p.proname IN ('supabase_session_allowed','reject_native_control_lock_mutation')
        ORDER BY p.proname,p.oid LIMIT 8`,
        [EXECUTOR_ROLE]
      ),
      pool.query<Row>(`SELECT t.tgname AS trigger_name,n.nspname AS schema_name,c.relname AS table_name,t.tgenabled AS enabled,
        pg_catalog.pg_get_triggerdef(t.oid,true) AS definition FROM pg_catalog.pg_trigger t
        JOIN pg_catalog.pg_class c ON c.oid=t.tgrelid JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='circles_app' AND t.tgname IN ('circles_admin_g10_posts_lock_only','circles_admin_g10_appeals_lock_only')
        ORDER BY t.tgname LIMIT 8`),
    ]);
    const cohorts = installedNativeCohorts(functionResult.rows);
    const dependencyCatalog = await nativeDependencyCatalogIssues(
      pool,
      cohorts
    );
    const productBoundary =
      cohorts.has("G13") || cohorts.has("G14") || cohorts.has("productReplay")
        ? await approvedProductRuntimeBoundaryIssues(pool)
        : [];

    const issues = [
      ...(functionResult.rows.length >= MAX_FUNCTION_ROWS
        ? ["Native function metadata limit reached"]
        : []),
      ...(executorOwnedFunctionResult.rows.length >=
      MAX_EXECUTOR_OWNED_FUNCTION_ROWS
        ? ["Native executor-owned function metadata limit reached"]
        : []),
      ...(roleEdgeResult.rows.length >= MAX_ROLE_EDGE_ROWS
        ? ["Native executor membership metadata limit reached"]
        : []),
      ...(relationResult.rows.length >= MAX_RELATION_ROWS
        ? ["Native relation metadata limit reached"]
        : []),
      ...(policyResult.rows.length >= MAX_POLICY_ROWS
        ? ["Native policy metadata limit reached"]
        : []),
      ...functionIssues(functionResult.rows),
      ...nativeBodyIssues(functionResult.rows, cohorts),
      ...dependencyCatalog,
      ...productBoundary,
      ...sequenceIssues(sequenceResult.rows, cohorts),
      ...dependencyGuardIssues(dependencyResult.rows, cohorts),
      ...triggerIssues(triggerResult.rows, cohorts),
      ...executorOwnedFunctionIssues(executorOwnedFunctionResult.rows),
      ...roleIssues(roleResult.rows[0]),
      ...roleEdgeIssues(roleEdgeResult.rows, roleResult.rows[0], cohorts),
      ...runtimeBoundary,
      ...removalHoldCompletenessIssues(functionResult.rows),
      ...relationIssues(relationResult.rows, cohorts.has("hold"), cohorts),
      ...policyIssues(relationResult.rows, policyResult.rows, cohorts),
    ];
    return [...new Set(issues)];
  } catch {
    return ["Native capability metadata inspection is unavailable"];
  }
}

async function approvedProductRuntimeBoundaryIssues(
  client: AdminQueryClient
): Promise<string[]> {
  const result = await client.query<Row>(`SELECT x.relation,x.column_name,
      pg_catalog.has_column_privilege('circles_app_runtime',x.relation,x.column_name,'INSERT') AS app_insert,
      pg_catalog.has_column_privilege('circles_app_runtime',x.relation,x.column_name,'UPDATE') AS app_update,
      pg_catalog.has_column_privilege('circles_admin_runtime',x.relation,x.column_name,'INSERT') AS admin_insert,
      pg_catalog.has_column_privilege('circles_admin_runtime',x.relation,x.column_name,'UPDATE') AS admin_update
    FROM (VALUES ('circles_app.users','operatorVerified'),('circles_app.circles','paused')) x(relation,column_name) LIMIT 2`);
  return result.rows.length === 2 &&
    result.rows.every(row =>
      [
        row.app_insert,
        row.app_update,
        row.admin_insert,
        row.admin_update,
      ].every(value => value === false)
    )
    ? []
    : [
        "Approved product flags have an unapproved direct runtime write privilege",
      ];
}

function sequenceIssues(
  rows: readonly Row[],
  cohorts: ReadonlySet<NativeCohort>
): string[] {
  const expected = new Set([
    "circles_app.activityItems_id_seq",
    "circles_app.moderationActions_id_seq",
  ]);
  if (cohorts.has("G10")) expected.add("circles_app.contentTakedowns_id_seq");
  if (cohorts.has("G09")) expected.add("circles_app.safetyAdminActions_id_seq");
  const issues: string[] = [];
  if (rows.length >= 256) issues.push("Native sequence metadata limit reached");
  for (const name of expected) {
    if (
      !rows.some(
        row =>
          `${row.schema_name}.${row.sequence_name}` === name &&
          normalizedBoolean(row.executor_usage)
      )
    )
      issues.push(`${name}: executor lacks exact required sequence USAGE`);
  }
  for (const row of rows) {
    const name = `${row.schema_name}.${row.sequence_name}`;
    if (
      (normalizedBoolean(row.executor_usage) && !expected.has(name)) ||
      normalizedBoolean(row.executor_select) ||
      normalizedBoolean(row.executor_update)
    )
      issues.push(`${name}: executor has unapproved sequence privilege`);
    if (
      row.schema_name !== "circles_admin" &&
      (normalizedBoolean(row.runtime_usage) ||
        normalizedBoolean(row.runtime_select) ||
        normalizedBoolean(row.runtime_update))
    )
      issues.push(
        `${name}: admin runtime has direct source sequence privilege`
      );
  }
  return issues;
}

function dependencyGuardIssues(
  rows: readonly Row[],
  _cohorts: ReadonlySet<NativeCohort>
): string[] {
  // Every sealed actor relies on the provider-bound session RLS predicate.
  const issues: string[] = [];
  for (const [name, expected] of Object.entries(
    NATIVE_COHORT_CONTRACTS.dependencies
  )) {
    const matches = rows.filter(row => row.proname === name);
    const row = matches[0];
    if (
      matches.length !== 1 ||
      row?.definition_sha256 !== expected.definitionSha256 ||
      row?.owner_name !== expected.owner ||
      row?.prosecdef !== expected.securityDefiner ||
      row?.acl !== expected.acl ||
      settings(row?.function_config).join(";") !== expected.config.join(";") ||
      (name === "supabase_session_allowed" &&
        !normalizedBoolean(row?.executor_execute))
    ) {
      issues.push(
        `${name}: immutable provider/lock dependency definition differs`
      );
    }
  }
  if (rows.length >= 8)
    issues.push("Native dependency helper metadata limit reached");
  return issues;
}
function triggerIssues(
  rows: readonly Row[],
  cohorts: ReadonlySet<NativeCohort>
): string[] {
  const expected = [
    [
      "circles_admin_g10_appeals_lock_only",
      "moderationAppeals",
      'CREATE TRIGGER circles_admin_g10_appeals_lock_only BEFORE UPDATE ON circles_app."moderationAppeals" FOR EACH ROW EXECUTE FUNCTION circles_admin.reject_native_control_lock_mutation()',
    ],
    [
      "circles_admin_g10_posts_lock_only",
      "posts",
      "CREATE TRIGGER circles_admin_g10_posts_lock_only BEFORE UPDATE ON circles_app.posts FOR EACH ROW EXECUTE FUNCTION circles_admin.reject_native_control_lock_mutation()",
    ],
  ];
  if (!cohorts.has("G10"))
    return rows.length
      ? [
          "G10 lock-only triggers exist without exact installed capability bundle",
        ]
      : [];
  return expected.flatMap(([name, table, definition]) => {
    const matches = rows.filter(row => row.trigger_name === name);
    const row = matches[0];
    return matches.length === 1 &&
      row?.schema_name === "circles_app" &&
      row.table_name === table &&
      row.enabled === "O" &&
      normalizedWhitespace(row.definition) === definition
      ? []
      : [`${name}: exact enabled G10 lock-only trigger differs`];
  });
}

/** Fresh, uncached action-specific readiness on the caller's transaction client. */
export async function nativeActionCapabilityIssues(
  client: AdminQueryClient,
  action: NativeAction["type"]
): Promise<string[]> {
  const issues = await nativeCapabilityIssues(client);
  if (issues.length) return issues;
  try {
    const result = await client.query<Row>(
      `SELECT p.proname,
      pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p.prosrc,'UTF8')),'hex') AS body_sha256
      FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='circles_admin' AND p.proname=ANY($1::text[]) ORDER BY p.proname,p.oid LIMIT 32`,
      [ALL_FUNCTION_CONTRACTS.map(contract => contract.name)]
    );
    const cohorts = installedNativeCohorts(result.rows);
    if (action === "user.verification" || action === "circle.pause") {
      const group = action === "user.verification" ? "G13" : "G14";
      if (!cohorts.has(group) || !cohorts.has("productReplay"))
        return [
          "Approved product action requires its exact native and authority-only replay bundle",
        ];
    }
    if (["user.suspend", "user.unsuspend", "post.takedown"].includes(action)) {
      if (
        !["G09", "G10", "G11"].every(group =>
          cohorts.has(group as NativeCohort)
        )
      )
        return [
          "Native safety action requires exact G09/G10/G11 dependency bundle",
        ];
    }
    if (action === "moderation.resolve" || action === "post.restore") {
      const current = await client.query<Row>(
        `SELECT EXISTS(SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='circles_app' AND c.relname='userAgeRecords') AS current_hold LIMIT 1`
      );
      if (
        action === "post.restore" &&
        normalizedBoolean(current.rows[0]?.current_hold) &&
        !cohorts.has("G11")
      )
        return [
          "Native current restore requires exact G09/G10/G11 dependency bundle",
        ];
      if (
        action === "moderation.resolve" &&
        normalizedBoolean(current.rows[0]?.current_hold) &&
        !cohorts.has("hold")
      )
        return [
          "Native moderation new writes require exact immutable soft-hold001 body; hard-delete current body is unavailable",
        ];
    }
    return [];
  } catch {
    return ["Native action capability inspection is unavailable"];
  }
}

/** Exact G08 function and dependencies, freshly checked on the metrics transaction. */
export async function retainedMetricsCapabilityIssues(
  client: AdminQueryClient
): Promise<string[]> {
  const issues = await nativeCapabilityIssues(client);
  if (issues.length) return issues;
  try {
    const result =
      await client.query<Row>(`SELECT pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p.prosrc,'UTF8')),'hex') AS body_sha256
      FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='circles_admin' AND p.proname='native_retained_metrics' LIMIT 2`);
    return result.rows.length === 1 &&
      result.rows[0]?.body_sha256 ===
        variant("native_retained_metrics", "G08")?.bodySha256
      ? []
      : ["Retained metrics requires exact installed G08 capability bundle"];
  } catch {
    return ["Retained metrics capability inspection is unavailable"];
  }
}

/** Fresh sealed source-authority helper for audited threshold settings writes. */
export async function reportThresholdAuthorityCapabilityIssues(
  client: AdminQueryClient
): Promise<string[]> {
  const issues = await nativeCapabilityIssues(client);
  if (issues.length) return issues;
  try {
    const result =
      await client.query<Row>(`SELECT pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p.prosrc,'UTF8')),'hex') AS body_sha256
      FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='circles_admin' AND p.proname='native_assert_report_threshold_authority' LIMIT 2`);
    return result.rows.length === 1 &&
      result.rows[0]?.body_sha256 ===
        variant(
          "native_assert_report_threshold_authority",
          "thresholdAuthority"
        )?.bodySha256
      ? []
      : ["Report threshold requires exact locked source-authority helper"];
  } catch {
    return ["Report threshold source-authority inspection is unavailable"];
  }
}
