import SavedViewsPanel from "@/admin/SavedViewsPanel";
import SchemaDriftPanel from "@/admin/SchemaDriftPanel";
import { ReviewHandoffsPanel } from "@/admin/ReviewHandoffsPanel";
import { AppParityPanel } from "@/admin/AppParityPanel";
import {
  canLoadSavedView,
  validateSavedView,
  type SavedView,
} from "@shared/enhancements/saved-views";
import {
  appParitySummary,
  type AppCapabilityMapping,
} from "@shared/app-parity";
import mappings from "@shared/app-parity-mappings.json";
import * as React from "react";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Database,
  Eye,
  FileWarning,
  LoaderCircle,
  LockKeyhole,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
} from "lucide-react";
import type { AdminRole, AdminSnapshot } from "@shared/admin";
import {
  MOBILE_SCHEMA,
  type DataPage,
  type MobileTable,
  type NativeAction,
  type SourceParityStatus,
  type TablePolicy,
} from "@shared/parity";
import { TABLE_POLICIES } from "@shared/parity-policy";
import { Badge, ConfirmDialog, EmptyState, ExportCsvButton } from "@/admin/ui";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { AdminDataError, useDataWorkspace } from "@/admin/useData";

export interface DataWorkspaceProps {
  data: AdminSnapshot;
  search: string;
  initialTable?: MobileTable;
  title?: string;
}

type CapturedTable = (typeof MOBILE_SCHEMA.tables)[number];
type NativeActionType = NativeAction["type"];
type Row = Record<string, unknown>;
const readableField = (name: string) =>
  name
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/_/g, " ")
    .replace(/^./, c => c.toUpperCase());

interface PendingSavedLoad {
  view: SavedView;
  identity: string;
  resolve: () => void;
  reject: (reason: unknown) => void;
}

const MAX_PAGE_SIZE = 50;
const DEFAULT_PAGE_SIZE = 25;
const TABLES = MOBILE_SCHEMA.tables as readonly CapturedTable[];
const STATIC_POLICIES = TABLE_POLICIES as Record<MobileTable, TablePolicy>;

/*
 * Client redaction is deliberate defense in depth. The backend also projects
 * allowed fields; the UI will neither request nor render sensitive source data.
 */
const NEVER_BROWSE_TABLES = new Set<MobileTable>([
  "applicationSessions",
  "conversations",
  "conversationParticipants",
  "liveSignals",
  "messages",
  "socialUploads",
]);
const SOCIAL_UPLOAD_AGGREGATE_FIELDS = [
  "mimeType",
  "total",
  "bytes",
  "claimed",
] as const;
function approvedSocialUploadAggregate(policy: TablePolicy) {
  return (
    policy.classification === "aggregate" &&
    !policy.scope &&
    !policy.scopedFields?.length &&
    policy.fields.length === SOCIAL_UPLOAD_AGGREGATE_FIELDS.length &&
    SOCIAL_UPLOAD_AGGREGATE_FIELDS.every(field => policy.fields.includes(field))
  );
}
function canExposeAggregate(table: MobileTable, policy: TablePolicy) {
  return (
    policy.classification === "aggregate" &&
    (!NEVER_BROWSE_TABLES.has(table) ||
      (table === "socialUploads" && approvedSocialUploadAggregate(policy)))
  );
}
const PRIVATE_FIELD_NAMES = new Set([
  "avatar",
  "cover",
  "interests",
  "onboardingStep",
  "onboardingCompletedAt",
  "sessionFingerprint",
  "userOpenId",
  "appId",
  "media",
  "thumbnail",
  "image",
]);
const PRIVATE_FIELD_PATTERN =
  /(?:fingerprint|webrtc|payload|candidate|offer|answer|sdp|ice|upload|objectkey|storagekey|signedurl|token|secret|password|private.*(?:message|detail)|onboarding)/i;

const FALLBACK_POLICY: TablePolicy = {
  classification: "protected",
  description:
    "No captured table policy is available. Source row browsing is disabled until the authorized policy is returned.",
  readRoles: [],
  fields: [],
  nativeActions: [],
};

const NATIVE_TABLES: Record<MobileTable, NativeActionType[]> = {
  _dataMigrations: [],
  activeHostLeases: [],
  activityCirclePreferences: [],
  activityItems: [],
  activityPreferences: [],
  applicationSessions: [],
  bookmarks: [],
  circles: ["circle.home", "circle.pin"],
  comments: [],
  conversationParticipants: [],
  conversations: [],
  follows: [],
  liveChat: [],
  liveSignals: [],
  liveViewers: [],
  memberships: ["membership.approve", "membership.role", "membership.remove"],
  messages: [],
  moderationActions: [],
  moderationCases: ["moderation.resolve"],
  posts: [],
  profiles: ["profile.correct"],
  reactions: [],
  reports: [],
  socialSeedMarkers: [],
  socialUploads: [],
  streams: ["stream.forceEnd"],
  users: [],
};

function toneForClassification(classification: TablePolicy["classification"]) {
  if (classification === "directory") return "green" as const;
  if (classification === "scoped") return "amber" as const;
  if (classification === "protected") return "coral" as const;
  return "neutral" as const;
}

function titleCase(value: string) {
  return value
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/^./, letter => letter.toUpperCase());
}

function tableFor(name: MobileTable) {
  return TABLES.find(table => table.table_name === name) as CapturedTable;
}

function policyFor(
  status: SourceParityStatus,
  table: MobileTable
): TablePolicy {
  return status.policies?.[table] ?? STATIC_POLICIES[table] ?? FALLBACK_POLICY;
}

function enumValues(udtName: string) {
  const found = MOBILE_SCHEMA.enums.find(entry => entry.type_name === udtName);
  return found?.values ?? [];
}

export function isPrivateColumn(
  table: MobileTable,
  name: string,
  policy: TablePolicy
) {
  if (policy.classification === "protected") return true;
  if (table === "socialUploads") {
    return (
      !approvedSocialUploadAggregate(policy) ||
      !SOCIAL_UPLOAD_AGGREGATE_FIELDS.some(field => field === name)
    );
  }
  if (NEVER_BROWSE_TABLES.has(table)) return true;
  if (table === "profiles" && (name === "avatar" || name === "cover"))
    return false;
  if (PRIVATE_FIELD_NAMES.has(name)) return true;
  return PRIVATE_FIELD_PATTERN.test(name);
}

function formatValue(value: unknown) {
  if (value === null || value === undefined) return "—";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean")
    return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return "[Unavailable value]";
  }
}

function csvValue(value: unknown) {
  if (value === null || value === undefined || typeof value === "string")
    return value;
  if (typeof value === "number" || typeof value === "boolean") return value;
  try {
    return JSON.stringify(value);
  } catch {
    return "";
  }
}

function stringValue(row: Row, key: string) {
  const value = row[key];
  return value === null || value === undefined ? "" : String(value);
}

function positiveInteger(value: unknown) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? String(parsed) : "";
}

function codePointLength(value: string) {
  return Array.from(value).length;
}

/** Fold only portable ASCII letters; do not transform or discard Unicode text. */
function asciiCaseFold(value: string) {
  return value.replace(/[A-Z]/g, letter => letter.toLowerCase());
}

function scopeLabel(scope: TablePolicy["scope"]) {
  if (scope === "circleId") return "Circle ID";
  if (scope === "postId") return "Post ID";
  if (scope === "caseId") return "Case ID";
  if (scope === "streamId") return "Stream ID";
  return "Scope";
}

function isReadableByActor(policy: TablePolicy, role: AdminRole) {
  return policy.readRoles.includes(role);
}

function isBrowsable(policy: TablePolicy, table: MobileTable) {
  return (
    !NEVER_BROWSE_TABLES.has(table) &&
    policy.classification !== "aggregate" &&
    policy.classification !== "protected"
  );
}

function requiresScope(policy: TablePolicy) {
  return (
    policy.classification === "scoped" ||
    (policy.classification === "aggregate" && Boolean(policy.scope))
  );
}

function actionRoleAllowed(role: AdminRole, action: NativeActionType) {
  if (role === "owner" || role === "admin") return true;
  if (role === "analyst") return false;
  return [
    "circle.home",
    "circle.pin",
    "membership.approve",
    "membership.role",
    "membership.remove",
    "moderation.resolve",
  ].includes(action);
}

function actionLabel(action: NativeActionType) {
  const labels: Record<NativeActionType, string> = {
    "profile.correct": "Correct profile",
    "circle.home": "Edit circle home",
    "circle.pin": "Set pinned post",
    "membership.approve": "Approve membership",
    "membership.role": "Set member role",
    "membership.remove": "Remove member",
    "moderation.resolve": "Resolve case",
    "stream.forceEnd": "Force end stream",
  };
  return labels[action];
}

function actionDescription(action: NativeActionType) {
  const descriptions: Record<NativeActionType, string> = {
    "profile.correct":
      "Only the mobile profile public name, handle, and bio can be corrected. Avatar, cover, interests, and onboarding details are never changed here.",
    "circle.home":
      "Update only this circle’s welcome text and rules. Rules retain Unicode text, must be single-line, and are unique using ASCII A–Z case folding; the source enforces the final contract again.",
    "circle.pin":
      "Set or clear a pinned post for this circle. The source verifies the post exists in this same circle.",
    "membership.approve":
      "Approve this pending membership for the displayed circle. The source verifies the operator’s native circle authority.",
    "membership.role":
      "Change this membership between member and moderator. A global console moderator is not automatically a native circle moderator; the source verifies scope.",
    "membership.remove":
      "Remove this membership from the displayed circle. The source verifies scope and may reject an owner or an invalid transition.",
    "moderation.resolve":
      "Resolve the displayed source case from open to kept or removed. Removing is irreversible, cascades source content deletion, and has no restore action.",
    "stream.forceEnd":
      "End this live source stream immediately. This is disruptive for hosts and viewers; source authorization and active-stream state are rechecked.",
  };
  return descriptions[action];
}

function actionAvailableForRow(action: NativeActionType, row: Row) {
  if (action === "circle.home")
    return Object.hasOwn(row, "welcomeMessage") && Object.hasOwn(row, "rules");
  if (action === "circle.pin") return Object.hasOwn(row, "pinnedPostId");
  if (action === "membership.approve")
    return stringValue(row, "role") === "pending";
  if (action === "membership.role")
    return ["member", "moderator"].includes(stringValue(row, "role"));
  if (action === "moderation.resolve")
    return stringValue(row, "status") === "open";
  if (action === "stream.forceEnd")
    return stringValue(row, "status") === "live";
  return true;
}

function safeFields(
  table: MobileTable,
  policy: TablePolicy,
  page: DataPage | null
) {
  const returned = page?.fields.length ? page.fields : policy.fields;
  // Never broaden the policy projection merely because a malformed response
  // names an extra field. Rendering uses this intersection; CSV additionally
  // excludes even public media locators.
  return returned.filter(
    field =>
      (policy.fields.includes(field) ||
        (Boolean(page?.scope) && policy.scopedFields?.includes(field))) &&
      !isPrivateColumn(table, field, policy)
  );
}

export function mediaSafeExportRows(rows: Record<string, unknown>[]) {
  return rows.map(row =>
    Object.fromEntries(
      Object.entries(row).filter(
        ([field]) =>
          !["avatar", "cover", "image", "thumbnail", "media"].includes(field)
      )
    )
  );
}

function safeRows(
  table: MobileTable,
  policy: TablePolicy,
  page: DataPage | null
) {
  const fields = safeFields(table, policy, page);
  return (page?.rows ?? []).map(row =>
    Object.fromEntries(fields.map(field => [field, csvValue(row[field])]))
  );
}

function safeAggregateRows(
  table: MobileTable,
  policy: TablePolicy,
  page: DataPage | null
) {
  if (!page || !canExposeAggregate(table, policy)) return [];
  const fields = safeFields(table, policy, page);
  if (table === "socialUploads") {
    // Grouped operational summaries only. Never stringify an object/raw record
    // or accept a locator hidden inside an ostensibly approved summary field.
    if (
      fields.length !== SOCIAL_UPLOAD_AGGREGATE_FIELDS.length ||
      page.aggregate
    )
      return [];
    return page.rows
      .filter(
        row =>
          typeof row.mimeType === "string" &&
          row.mimeType.length <= 255 &&
          /^[a-zA-Z0-9!#$&^_.+-]+\/[a-zA-Z0-9!#$&^_.+-]+$/.test(row.mimeType) &&
          ["total", "bytes", "claimed"].every(field => {
            const value = row[field];
            return typeof value === "number"
              ? Number.isSafeInteger(value) && value >= 0
              : typeof value === "string" && /^\d+$/.test(value);
          })
      )
      .map(row =>
        Object.fromEntries(
          SOCIAL_UPLOAD_AGGREGATE_FIELDS.map(field => [field, row[field]])
        )
      );
  }
  if (page.aggregate) {
    return [
      Object.fromEntries(
        fields
          .filter(field => Object.hasOwn(page.aggregate!, field))
          .map(field => [field, page.aggregate![field]])
      ),
    ];
  }
  // Grouped aggregate responses are still de-identified policy projections.
  // Render them as summary values, never as generic browsable records.
  return page.rows.map(row =>
    Object.fromEntries(fields.map(field => [field, row[field]]))
  );
}

function pageRequestKey({
  table,
  q,
  offset,
  limit,
  scope,
}: {
  table: MobileTable;
  q: string;
  offset: number;
  limit: number;
  scope: string;
}) {
  return JSON.stringify({ table, q, offset, limit, scope });
}

function savedLoadContextError() {
  return new AdminDataError(
    "The saved view could not be loaded because the active operator, role, or connection changed."
  );
}

function SchemaField({
  table,
  column,
  policy,
}: {
  table: MobileTable;
  column: CapturedTable["columns"][number];
  policy: TablePolicy;
}) {
  const values = enumValues(column.udt_name);
  const protectedColumn = isPrivateColumn(table, column.name, policy);
  return (
    <div className="parity-schema-field">
      <div>
        <code>{column.name}</code>{" "}
        {protectedColumn ? <Badge tone="coral">Protected</Badge> : null}
      </div>
      <p>
        <strong>{column.type}</strong> ·{" "}
        {column.nullable === "YES" ? "nullable" : "required"}
        {column.identity ? ` · identity ${column.identity}` : ""}
        {column.maxLength ? ` · max ${column.maxLength}` : ""}
      </p>
      <p className="muted">
        Default: <code>{column.default ?? "none"}</code>
        {values.length ? ` · Enum: ${values.join(" | ")}` : ""}
      </p>
    </div>
  );
}

function SchemaTableSummary({
  table,
  policy,
  initiallyOpen,
}: {
  table: CapturedTable;
  policy: TablePolicy;
  initiallyOpen: boolean;
}) {
  const mobileTable = table.table_name as MobileTable;
  return (
    <details className="parity-schema-item" open={initiallyOpen}>
      <summary>
        <span>
          <strong>{table.table_name}</strong>
          <small>
            {table.columns.length} fields · RLS{" "}
            {table.rls_enabled ? "enabled" : "disabled"}
            {table.rls_forced ? " (forced)" : ""}
          </small>
        </span>
        <Badge tone={toneForClassification(policy.classification)}>
          {policy.classification}
        </Badge>
      </summary>
      <div className="parity-schema-body">
        <p className="page-note">{policy.description}</p>
        <div
          className="parity-schema-fields"
          aria-label={`${table.table_name} fields`}
        >
          {table.columns.map(column => (
            <SchemaField
              key={column.name}
              table={mobileTable}
              column={column}
              policy={policy}
            />
          ))}
        </div>
        <section className="parity-schema-section">
          <h3>Constraints</h3>
          {table.constraints.length ? (
            <ul>
              {table.constraints.map(constraint => (
                <li key={constraint.constraint_name}>
                  <strong>{constraint.constraint_name}</strong> (
                  {constraint.constraint_type}
                  {constraint.validated ? ", validated" : ", not validated"})
                  <code>{constraint.definition}</code>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">No captured constraints.</p>
          )}
        </section>
        <section className="parity-schema-section">
          <h3>Indexes</h3>
          {table.indexes.length ? (
            <ul>
              {table.indexes.map(index => (
                <li key={index.index_name}>
                  <strong>{index.index_name}</strong>
                  {index.is_unique ? " · unique" : ""}
                  {index.constraint_backed ? " · constraint-backed" : ""}
                  <code>{index.definition}</code>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">No captured indexes.</p>
          )}
        </section>
        <section className="parity-schema-section">
          <h3>Row-level security</h3>
          <p>
            RLS is <strong>{table.rls_enabled ? "enabled" : "disabled"}</strong>
            {table.rls_forced ? " and forced." : "."}
          </p>
          {table.policies.length ? (
            <ul>
              {table.policies.map(rls => (
                <li key={rls.policyname}>
                  <strong>{rls.policyname}</strong> · {rls.cmd} · {rls.roles}
                  <code>
                    USING {rls.qual ?? "—"}; WITH CHECK {rls.with_check ?? "—"}
                  </code>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">No captured RLS policies.</p>
          )}
        </section>
      </div>
    </details>
  );
}

function RowDetailDialog({
  open,
  onOpenChange,
  table,
  policy,
  row,
  fields,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  table: CapturedTable;
  policy: TablePolicy;
  row: Row | null;
  fields: string[];
}) {
  const mobileTable = table.table_name as MobileTable;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="drawer drawer-content parity-detail-dialog">
        <DialogHeader>
          <DialogTitle>{table.table_name} record</DialogTitle>
          <DialogDescription>
            Returned source fields only. Protected metadata and values are never
            displayed in this console.
          </DialogDescription>
        </DialogHeader>
        {row ? (
          <dl className="detail-grid parity-row-detail">
            {table.columns
              .filter(
                column =>
                  fields.includes(column.name) &&
                  !isPrivateColumn(mobileTable, column.name, policy)
              )
              .map(column => {
                const protectedColumn = isPrivateColumn(
                  mobileTable,
                  column.name,
                  policy
                );
                const returned =
                  fields.includes(column.name) && !protectedColumn;
                const values = enumValues(column.udt_name);
                return (
                  <div key={column.name}>
                    <dt>
                      <span
                        title={`${column.name} · ${column.type}${values.length ? ` · ${values.join(" | ")}` : ""}`}
                      >
                        {readableField(column.name)}
                      </span>
                    </dt>
                    <dd>
                      {protectedColumn
                        ? "Protected — not available in this console"
                        : returned
                          ? formatValue(row[column.name])
                          : "Not returned by the source projection"}
                    </dd>
                  </div>
                );
              })}
          </dl>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function ModerationConfirmationDialog({
  open,
  onOpenChange,
  description,
  note,
  remove,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  description: string;
  note: string;
  remove: boolean;
  onConfirm: () => Promise<void>;
}) {
  const [error, setError] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);

  React.useEffect(() => {
    if (open) {
      setError("");
      setSubmitting(false);
    }
  }, [open]);

  async function confirm() {
    setSubmitting(true);
    setError("");
    try {
      await onConfirm();
      onOpenChange(false);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "The source resolution could not be completed. Please try again."
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="drawer drawer-content">
        <DialogHeader>
          <DialogTitle>Confirm source resolution?</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <p className="page-note">
          <strong>Resolution note:</strong>{" "}
          {note || "No source decision note will be stored."}
        </p>
        {error ? (
          <p className="field-error" role="alert">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <button
            className="btn btn-secondary"
            type="button"
            onClick={() => onOpenChange(false)}
            disabled={submitting}
          >
            Cancel
          </button>
          <button
            className={`btn ${remove ? "btn-danger" : "btn-primary"}`}
            type="button"
            onClick={() => void confirm()}
            disabled={submitting}
          >
            {submitting ? (
              <LoaderCircle className="spin" aria-hidden="true" size={16} />
            ) : null}
            {remove ? "Remove permanently" : "Apply source action"}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function NativeActionEditor({
  open,
  onOpenChange,
  action,
  row,
  table,
  scope,
  actor,
  onApply,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  action: NativeActionType | null;
  row: Row | null;
  table: MobileTable;
  scope: string;
  actor: AdminSnapshot["actor"];
  onApply: (action: NativeAction, requestId: string) => Promise<void>;
}) {
  const [name, setName] = React.useState("");
  const [handle, setHandle] = React.useState("");
  const [bio, setBio] = React.useState("");
  const [welcomeMessage, setWelcomeMessage] = React.useState("");
  const [rules, setRules] = React.useState<string[]>([]);
  const [pinnedPostId, setPinnedPostId] = React.useState("");
  const [role, setRole] = React.useState<"member" | "moderator">("member");
  const [resolution, setResolution] = React.useState<"keep" | "remove">("keep");
  const [moderationNote, setModerationNote] = React.useState("");
  const [formError, setFormError] = React.useState("");
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const payloadRef = React.useRef<{
    signature: string;
    requestId: string;
  } | null>(null);

  React.useEffect(() => {
    if (!open || !row || !action) return;
    setName(stringValue(row, "name"));
    setHandle(stringValue(row, "handle"));
    setBio(stringValue(row, "bio"));
    setWelcomeMessage(stringValue(row, "welcomeMessage"));
    const existingRules = row.rules;
    setRules(
      Array.isArray(existingRules)
        ? existingRules.map(item => String(item))
        : []
    );
    setPinnedPostId(positiveInteger(row.pinnedPostId));
    setRole(stringValue(row, "role") === "moderator" ? "moderator" : "member");
    setResolution("keep");
    setModerationNote("");
    setFormError("");
    setConfirmOpen(false);
    payloadRef.current = null;
  }, [action, open, row, table, scope, actor.id]);

  if (!action || !row) return null;

  // The profile projection intentionally excludes its internal profile ID. The
  // active native contract names this exact returned userId as its "profile
  // user identifier", so it is the allowed profile.correct target.
  const rowId =
    positiveInteger(row.id) ||
    (table === "profiles" ? positiveInteger(row.userId) : "");
  const targetUserId = positiveInteger(row.userId);
  const circleId =
    positiveInteger(row.circleId) || (table === "circles" ? rowId : "");
  const sourceStatus = stringValue(row, "status");
  const sourceRole = stringValue(row, "role");

  function validate() {
    if (!rowId) return "This returned row has no valid source ID.";
    if (action?.startsWith("membership.") && !targetUserId)
      return "This membership has no valid mobile user ID.";
    if (
      [
        "circle.home",
        "circle.pin",
        "membership.approve",
        "membership.role",
        "membership.remove",
        "moderation.resolve",
      ].includes(action ?? "") &&
      !circleId
    ) {
      return "This returned row has no valid circle scope.";
    }
    if (
      ["circles", "memberships", "moderationCases"].includes(table) &&
      scope &&
      scope !== circleId
    ) {
      return "The requested circle scope does not match this returned source row.";
    }
    if (table === "streams" && scope && scope !== rowId) {
      return "The requested stream scope does not match this returned source row.";
    }
    if (action === "profile.correct") {
      if (!name.trim() || !handle.trim())
        return "Name and handle are required.";
      if (
        name.trim().length > 120 ||
        handle.trim().length > 48 ||
        bio.trim().length > 2000
      )
        return "Profile values exceed the source character limits.";
      if (
        handle.trim().length < 2 ||
        !/^@?[a-zA-Z0-9_.-]+$/.test(handle.trim())
      ) {
        return "Handle must contain 2–48 ASCII letters, digits, underscores, periods, or hyphens, with at most one leading @.";
      }
    }
    if (action === "circle.home") {
      if (codePointLength(welcomeMessage.trim()) > 2000)
        return "Welcome text must be 2,000 code points or fewer.";
      if (rules.length > 10) return "A circle can have at most 10 rules.";
      const normalized = new Set<string>();
      for (const rule of rules) {
        const trimmed = rule.trim();
        if (!trimmed || codePointLength(trimmed) > 300)
          return "Every rule must contain 1–300 code points.";
        if (/[\r\n]/.test(rule))
          return "Rules must remain on one line; line breaks are not permitted.";
        const key = asciiCaseFold(trimmed);
        if (normalized.has(key)) return "Rules must be unique, ignoring case.";
        normalized.add(key);
      }
    }
    if (
      action === "circle.pin" &&
      pinnedPostId &&
      !positiveInteger(pinnedPostId)
    )
      return "Pinned post ID must be a positive integer or blank to clear it.";
    if (action === "membership.approve" && sourceRole !== "pending")
      return "Only a source membership with role pending can be approved.";
    if (
      action === "membership.role" &&
      !["member", "moderator"].includes(sourceRole)
    )
      return "Only a source member or moderator can receive this role change.";
    if (action === "moderation.resolve" && sourceStatus !== "open")
      return "Only a source moderation case with status open can be resolved.";
    if (
      action === "moderation.resolve" &&
      codePointLength(moderationNote.trim()) > 500
    ) {
      return "Resolution note must contain at most 500 code points.";
    }
    if (action === "stream.forceEnd" && sourceStatus !== "live")
      return "Only a source stream with status live can be force-ended.";
    return "";
  }

  function buildAction(note: string): NativeAction {
    switch (action) {
      case "profile.correct":
        return {
          type: action,
          id: rowId,
          value: { name: name.trim(), handle: handle.trim(), bio: bio.trim() },
          note,
        };
      case "circle.home":
        return {
          type: action,
          circleId,
          value: { welcomeMessage, rules: rules.map(rule => rule.trim()) },
          note,
        };
      case "circle.pin":
        return { type: action, circleId, value: pinnedPostId || null, note };
      case "membership.approve":
        return { type: action, circleId, userId: targetUserId, note };
      case "membership.role":
        return {
          type: action,
          circleId,
          userId: targetUserId,
          value: role,
          note,
        };
      case "membership.remove":
        return { type: action, circleId, userId: targetUserId, note };
      case "moderation.resolve":
        return { type: action, circleId, id: rowId, value: resolution, note };
      case "stream.forceEnd":
        return { type: action, id: rowId, note };
      default:
        throw new Error("No native source action is selected.");
    }
  }

  function beginConfirmation(event: React.FormEvent) {
    event.preventDefault();
    const error = validate();
    setFormError(error);
    if (!error) setConfirmOpen(true);
  }

  async function confirm(reason: string) {
    const sourceAction = buildAction(reason);
    const signature = JSON.stringify(sourceAction);
    const requestId =
      payloadRef.current?.signature === signature
        ? payloadRef.current.requestId
        : crypto.randomUUID();
    payloadRef.current = { signature, requestId };
    await onApply(sourceAction, requestId);
    onOpenChange(false);
  }

  const confirmationDescription =
    action === "moderation.resolve" && resolution === "remove"
      ? "This removes the source post and cascades deletion. It is irreversible and there is no restore action. Confirm only after reviewing the displayed source case."
      : action === "stream.forceEnd"
        ? "This disruptive source operation immediately ends the displayed live stream for hosts and viewers."
        : "This source-backed action is independently authorized by the backend for the exact row, scope, and current operator.";

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="drawer drawer-content parity-action-dialog">
          <DialogHeader>
            <DialogTitle>{actionLabel(action)}</DialogTitle>
            <DialogDescription>{actionDescription(action)}</DialogDescription>
          </DialogHeader>
          <div className="note-box parity-action-context">
            <strong>Source target</strong>: {table} #{rowId || "unavailable"}
            {circleId ? ` · circle ${circleId}` : ""}
            {scope ? ` · requested scope ${scope}` : ""}
            <br />
            <strong>Current operator</strong>: {actor.name} ({actor.role}).
            Backend scope checks may reject this action; console role alone does
            not grant native circle authority.
          </div>
          <form onSubmit={beginConfirmation}>
            {action === "profile.correct" ? (
              <>
                <label className="field">
                  <span className="field-label">Public name</span>
                  <input
                    className="input"
                    value={name}
                    onChange={event => setName(event.target.value)}
                    maxLength={120}
                    required
                  />
                </label>
                <label className="field">
                  <span className="field-label">Public handle</span>
                  <input
                    className="input"
                    value={handle}
                    onChange={event => setHandle(event.target.value)}
                    maxLength={48}
                    required
                  />
                </label>
                <label className="field">
                  <span className="field-label">Public bio</span>
                  <textarea
                    className="input"
                    value={bio}
                    onChange={event => setBio(event.target.value)}
                    maxLength={2000}
                  />
                </label>
              </>
            ) : null}
            {action === "circle.home" ? (
              <>
                <label className="field">
                  <span className="field-label">Welcome text</span>
                  <textarea
                    className="input"
                    value={welcomeMessage}
                    onChange={event => setWelcomeMessage(event.target.value)}
                    maxLength={4000}
                  />
                  <span className="field-help">
                    {codePointLength(welcomeMessage)}/2000 code points
                  </span>
                </label>
                <fieldset className="field parity-rules-field">
                  <legend className="field-label">Rules</legend>
                  <span className="field-help">
                    Up to 10 Unicode rules, one line each, maximum 300 code
                    points. Duplicate checks fold ASCII A–Z only and preserve
                    Unicode exactly.
                  </span>
                  {rules.map((rule, index) => (
                    <div className="parity-rule-row" key={index}>
                      <input
                        className="input"
                        value={rule}
                        maxLength={600}
                        aria-label={`Rule ${index + 1}`}
                        onChange={event =>
                          setRules(current =>
                            current.map((item, itemIndex) =>
                              itemIndex === index ? event.target.value : item
                            )
                          )
                        }
                      />
                      <button
                        className="btn btn-ghost"
                        type="button"
                        onClick={() =>
                          setRules(current =>
                            current.filter(
                              (_, itemIndex) => itemIndex !== index
                            )
                          )
                        }
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                  <button
                    className="btn btn-secondary"
                    type="button"
                    disabled={rules.length >= 10}
                    onClick={() => setRules(current => [...current, ""])}
                  >
                    Add rule
                  </button>
                </fieldset>
              </>
            ) : null}
            {action === "circle.pin" ? (
              <label className="field">
                <span className="field-label">Pinned post ID</span>
                <input
                  className="input"
                  inputMode="numeric"
                  value={pinnedPostId}
                  onChange={event =>
                    setPinnedPostId(event.target.value.replace(/\D/g, ""))
                  }
                  placeholder="Leave blank to clear"
                />
                <span className="field-help">
                  The backend verifies the selected post belongs to this exact
                  circle.
                </span>
              </label>
            ) : null}
            {action === "membership.role" ? (
              <label className="field">
                <span className="field-label">Source membership role</span>
                <select
                  className="input"
                  value={role}
                  onChange={event =>
                    setRole(event.target.value as "member" | "moderator")
                  }
                >
                  <option value="member">member</option>
                  <option value="moderator">moderator</option>
                </select>
              </label>
            ) : null}
            {action === "moderation.resolve" ? (
              <>
                <label className="field">
                  <span className="field-label">Source resolution</span>
                  <select
                    className="input"
                    value={resolution}
                    onChange={event =>
                      setResolution(event.target.value as "keep" | "remove")
                    }
                  >
                    <option value="keep">keep</option>
                    <option value="remove">
                      remove — irreversible cascade, no restore
                    </option>
                  </select>
                  <span className="field-help">
                    Current source case status: {sourceStatus || "unavailable"}.
                    Valid source statuses are open, kept, and removed.
                  </span>
                </label>
                <label className="field">
                  <span className="field-label">
                    Resolution note (optional)
                  </span>
                  <textarea
                    className="input"
                    value={moderationNote}
                    onChange={event => setModerationNote(event.target.value)}
                    maxLength={1000}
                    aria-describedby="moderation-note-help"
                  />
                  <span id="moderation-note-help" className="field-help">
                    Optional source decision note. Whitespace becomes blank; use
                    at most 500 Unicode code points.
                  </span>
                </label>
              </>
            ) : null}
            {action === "membership.approve" ||
            action === "membership.remove" ||
            action === "stream.forceEnd" ? (
              <p className="page-note">
                No mutable values are accepted for this source operation.
              </p>
            ) : null}
            {formError ? (
              <p className="field-error" role="alert">
                {formError}
              </p>
            ) : null}
            <DialogFooter>
              <button
                className="btn btn-secondary"
                type="button"
                onClick={() => onOpenChange(false)}
              >
                Cancel
              </button>
              <button
                className={`btn ${action === "stream.forceEnd" || (action === "moderation.resolve" && resolution === "remove") ? "btn-danger" : "btn-primary"}`}
                type="submit"
              >
                Review source action
              </button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      {action === "moderation.resolve" ? (
        <ModerationConfirmationDialog
          open={confirmOpen}
          onOpenChange={setConfirmOpen}
          description={confirmationDescription}
          note={moderationNote.trim()}
          remove={resolution === "remove"}
          onConfirm={() => confirm(moderationNote.trim())}
        />
      ) : (
        <ConfirmDialog
          open={confirmOpen}
          onOpenChange={setConfirmOpen}
          title={`Confirm ${actionLabel(action).toLowerCase()}?`}
          description={confirmationDescription}
          confirmLabel="Apply source action"
          danger={
            action === "stream.forceEnd" || action === "membership.remove"
          }
          onConfirm={confirm}
        />
      )}
    </>
  );
}

export function DataWorkspace({
  data,
  search,
  initialTable = "circles",
  title,
}: DataWorkspaceProps) {
  const actorIdentity = `${data.actor.operatorId ?? data.actor.id}:${data.actor.role}`;
  const workspaceIdentity = `${data.connection.mode}:${actorIdentity}`;
  const workspaceIdentityRef = React.useRef(workspaceIdentity);
  const priorWorkspaceIdentityRef = React.useRef(workspaceIdentity);
  const pendingSavedLoadRef = React.useRef<PendingSavedLoad | null>(null);
  // Keep this current during render so late responses cannot populate a newly
  // selected mode, operator, or role before its cleanup effects run.
  workspaceIdentityRef.current = workspaceIdentity;
  const [savedLoad, setSavedLoad] = React.useState<PendingSavedLoad | null>(
    null
  );
  const [selectedTable, setSelectedTable] =
    React.useState<MobileTable>(initialTable);
  const [query, setQuery] = React.useState(search);
  const [scope, setScope] = React.useState("");
  const [limit, setLimit] = React.useState(DEFAULT_PAGE_SIZE);
  const [requestedPageKey, setRequestedPageKey] = React.useState<string | null>(
    null
  );
  const [selectedRow, setSelectedRow] = React.useState<Row | null>(null);
  const [detailOpen, setDetailOpen] = React.useState(false);
  const [activeAction, setActiveAction] =
    React.useState<NativeActionType | null>(null);
  const [actionRow, setActionRow] = React.useState<Row | null>(null);
  const [actionError, setActionError] = React.useState("");
  const [actionSuccess, setActionSuccess] = React.useState("");
  const [actionBusy, setActionBusy] = React.useState(false);

  const viewContext = JSON.stringify({
    workspaceIdentity,
    selectedTable,
    query,
    scope,
    limit,
  });
  const viewScopeRef = React.useRef({ context: viewContext, generation: 0 });
  if (viewScopeRef.current.context !== viewContext) {
    viewScopeRef.current = {
      context: viewContext,
      generation: viewScopeRef.current.generation + 1,
    };
  }
  const viewGeneration = viewScopeRef.current.generation;
  const mountedRef = React.useRef(false);
  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const isCurrentView = () =>
    mountedRef.current &&
    viewScopeRef.current.context === viewContext &&
    viewScopeRef.current.generation === viewGeneration;
  const {
    schema,
    schemaState,
    schemaError,
    page: rawPage,
    pageState,
    pageError,
    refreshSchema,
    requestPage,
    clearPage,
    runNativeAction,
  } = useDataWorkspace({
    mode: data.connection.mode,
    actorId: actorIdentity,
    scopeKey: viewContext,
  });

  const selectedSchema = tableFor(selectedTable);
  const policy = policyFor(schema, selectedTable);
  const tableReadable = isReadableByActor(policy, data.actor.role);
  const canBrowse =
    data.connection.mode === "live" &&
    schemaState === "ready" &&
    schema.source === "live" &&
    schema.ready &&
    isBrowsable(policy, selectedTable) &&
    tableReadable;
  const canLoadAggregate =
    data.connection.mode === "live" &&
    schemaState === "ready" &&
    schema.source === "live" &&
    schema.ready &&
    canExposeAggregate(selectedTable, policy) &&
    tableReadable;
  const isAggregate = policy.classification === "aggregate";
  const scopeKind = policy.scope;
  const scopeRequired = requiresScope(policy);
  const effectiveQuery = isAggregate ? "" : query.trim();
  const page =
    pageState === "ready" &&
    rawPage?.table === selectedTable &&
    rawPage &&
    requestedPageKey ===
      pageRequestKey({
        table: selectedTable,
        q: effectiveQuery,
        offset: rawPage.offset,
        limit: Math.min(MAX_PAGE_SIZE, Math.max(1, limit)),
        scope: scope.trim(),
      })
      ? rawPage
      : null;
  const rowFields = safeFields(selectedTable, policy, page);
  const displayRows = safeRows(selectedTable, policy, page);
  const exportRows = mediaSafeExportRows(displayRows);
  const aggregateRows = safeAggregateRows(selectedTable, policy, page);
  const liveWritesReady =
    data.connection.mode === "live" &&
    schema.source === "live" &&
    schema.ready &&
    schema.sourceWritesReady;
  const availableActions = (policy.nativeActions ?? []).filter(action =>
    NATIVE_TABLES[selectedTable].includes(action)
  );
  const viewContextRef = React.useRef(viewContext);
  viewContextRef.current = viewContext;

  const rejectPendingSavedLoad = React.useCallback((error: Error) => {
    const pending = pendingSavedLoadRef.current;
    if (!pending) return;
    pendingSavedLoadRef.current = null;
    pending.reject(error);
  }, []);

  React.useEffect(() => {
    if (priorWorkspaceIdentityRef.current === workspaceIdentity) return;
    priorWorkspaceIdentityRef.current = workspaceIdentity;
    rejectPendingSavedLoad(savedLoadContextError());
    setSavedLoad(null);
  }, [workspaceIdentity, rejectPendingSavedLoad]);

  React.useEffect(() => {
    setQuery(search);
    clearPage();
  }, [search, clearPage]);

  React.useEffect(() => {
    setQuery(search);
    rejectPendingSavedLoad(
      new AdminDataError(
        "The saved view could not be loaded because the workspace search context changed."
      )
    );
    setSavedLoad(null);
    setScope("");
    setSelectedRow(null);
    setDetailOpen(false);
    setActionRow(null);
    setActiveAction(null);
    setActionError("");
    setActionSuccess("");
    clearPage();
  }, [workspaceIdentity, clearPage, rejectPendingSavedLoad, search]);

  React.useEffect(() => {
    // A typed query/scope is a new source context. Abort the old request and
    // discard its row-bound detail/action drafts before it can be displayed.
    setSelectedRow(null);
    setDetailOpen(false);
    setActionRow(null);
    setActiveAction(null);
    setActionError("");
    setActionSuccess("");
    setActionBusy(false);
    setRequestedPageKey(null);
    clearPage();
  }, [selectedTable, query, scope, limit, clearPage]);

  React.useEffect(() => {
    if (!savedLoad) return;
    if (savedLoad.identity !== workspaceIdentity) {
      if (pendingSavedLoadRef.current === savedLoad)
        rejectPendingSavedLoad(savedLoadContextError());
      setSavedLoad(current => (current === savedLoad ? null : current));
      return;
    }
    if (
      selectedTable !== savedLoad.view.table ||
      query !== savedLoad.view.q ||
      scope !== savedLoad.view.scope ||
      limit !== savedLoad.view.limit
    )
      return;
    if (schemaState === "idle" || schemaState === "loading") return;
    if (
      data.connection.mode !== "live" ||
      schemaState !== "ready" ||
      schema.source !== "live" ||
      !schema.ready
    ) {
      if (pendingSavedLoadRef.current === savedLoad) {
        rejectPendingSavedLoad(
          new AdminDataError(
            "The saved view could not be loaded because live source readiness is unavailable."
          )
        );
      }
      setSavedLoad(current => (current === savedLoad ? null : current));
      return;
    }
    if (!canLoadSavedView(savedLoad.view, data.actor.role, schema.policies)) {
      if (pendingSavedLoadRef.current === savedLoad) {
        rejectPendingSavedLoad(
          new AdminDataError(
            "The saved view is unavailable with the current role. Its saved scope does not grant source access."
          )
        );
      }
      setSavedLoad(current => (current === savedLoad ? null : current));
      return;
    }
    const savedPolicy = policyFor(schema, savedLoad.view.table);
    const savedQuery =
      savedPolicy.classification === "aggregate" ? "" : savedLoad.view.q.trim();
    const request = {
      table: savedLoad.view.table,
      q: savedQuery,
      scope: savedLoad.view.scope,
      limit: savedLoad.view.limit,
      offset: 0,
    };
    // This effect deliberately runs after the typed-context cleanup above.
    // Starting the source request earlier would let that cleanup abort it.
    setSavedLoad(current => (current === savedLoad ? null : current));
    setRequestedPageKey(pageRequestKey(request));
    void requestPage(request, { throwOnError: true })
      .then(next => {
        if (
          pendingSavedLoadRef.current !== savedLoad ||
          workspaceIdentityRef.current !== savedLoad.identity ||
          !next
        ) {
          throw savedLoadContextError();
        }
        pendingSavedLoadRef.current = null;
        savedLoad.resolve();
      })
      .catch(error => {
        if (pendingSavedLoadRef.current !== savedLoad) return;
        pendingSavedLoadRef.current = null;
        savedLoad.reject(error);
      });
  }, [
    savedLoad,
    selectedTable,
    query,
    scope,
    limit,
    requestPage,
    workspaceIdentity,
    rejectPendingSavedLoad,
    data.connection.mode,
    data.actor.role,
    schema,
    schemaState,
  ]);

  function loadSavedView(view: SavedView): Promise<void> {
    const validated = validateSavedView(view);
    if (!validated.ok)
      return Promise.reject(new AdminDataError(validated.error));
    if (!canLoadSavedView(validated.value, data.actor.role, schema.policies)) {
      return Promise.reject(
        new AdminDataError(
          "This saved view is unavailable with the current role. Its saved scope does not grant source access."
        )
      );
    }

    rejectPendingSavedLoad(
      new AdminDataError(
        "A newer saved-view load replaced this pending request."
      )
    );
    clearPage();
    setRequestedPageKey(null);
    setSelectedTable(validated.value.table);
    setQuery(validated.value.q);
    setScope(validated.value.scope);
    setLimit(validated.value.limit);
    if (data.connection.mode !== "live") {
      return Promise.reject(
        new AdminDataError(
          "Saved view preference was restored. Demo is metadata-only, so no live source API request was made and no rows were loaded."
        )
      );
    }

    return new Promise<void>((resolve, reject) => {
      const pending: PendingSavedLoad = {
        view: validated.value,
        identity: workspaceIdentity,
        resolve,
        reject,
      };
      pendingSavedLoadRef.current = pending;
      setSavedLoad(pending);
    });
  }

  function selectTable(table: MobileTable) {
    setSelectedTable(table);
    setScope("");
    setSelectedRow(null);
    setDetailOpen(false);
    setActionRow(null);
    setActiveAction(null);
    setActionError("");
    setActionSuccess("");
    clearPage();
  }

  function browse(offset = 0) {
    if (!isCurrentView()) return;
    if (!(canBrowse || canLoadAggregate) || (scopeRequired && !scope.trim()))
      return;
    setSelectedRow(null);
    setDetailOpen(false);
    setActionError("");
    setActionSuccess("");
    const request = {
      table: selectedTable,
      q: effectiveQuery,
      offset: Math.max(0, offset),
      limit: Math.min(MAX_PAGE_SIZE, Math.max(1, limit)),
      scope: scope.trim(),
    };
    setRequestedPageKey(pageRequestKey(request));
    void requestPage(request);
  }

  async function applyNativeAction(action: NativeAction, requestId: string) {
    const actionContext = viewContextRef.current;
    setActionBusy(true);
    setActionError("");
    setActionSuccess("");
    try {
      const result = await runNativeAction(action, requestId);
      if (viewContextRef.current !== actionContext) return;
      setActionSuccess(
        `Source action ${result.action} applied to ${result.targetId}.`
      );
      setActiveAction(null);
      setActionRow(null);
      const request = {
        table: selectedTable,
        q: effectiveQuery,
        offset: page?.offset ?? 0,
        limit: Math.min(MAX_PAGE_SIZE, Math.max(1, limit)),
        scope: scope.trim(),
      };
      await refreshSchema();
      if (viewContextRef.current !== actionContext) return;
      setRequestedPageKey(pageRequestKey(request));
      await requestPage(request);
    } catch (error) {
      if (viewContextRef.current === actionContext) {
        setActionError(
          error instanceof Error
            ? error.message
            : "The source action could not be completed."
        );
      }
      throw error;
    } finally {
      if (viewContextRef.current === actionContext) setActionBusy(false);
    }
  }

  const total = page?.total ?? null;
  const offset = page?.offset ?? 0;
  const hasPrevious = offset > 0;
  const hasNext = total !== null && offset + (page?.rows.length ?? 0) < total;
  const currentPage = page
    ? Math.floor(offset / Math.max(1, page.limit)) + 1
    : 1;
  const pageCount =
    total === null || !page ? null : Math.max(1, Math.ceil(total / page.limit));
  const sourceLabel =
    schema.source === "live" ? "Live source" : "Captured metadata";

  return (
    <section className="data-workspace" aria-labelledby="data-workspace-title">
      <header className="page-heading">
        <div>
          <p className="eyebrow">CIRCLES_APP SOURCE PARITY</p>
          <h1 id="data-workspace-title">{title ?? "Mobile data workspace"}</h1>
          <p>
            Current mobile schema metadata and tightly scoped source operations.
            Legacy console prototype controls do not edit native mobile columns.
          </p>
        </div>
        <div className="heading-actions">
          <Badge tone={schema.source === "live" ? "green" : "amber"}>
            {sourceLabel}
          </Badge>
          <button
            className="btn btn-secondary"
            type="button"
            onClick={() => void refreshSchema()}
            disabled={schemaState === "loading"}
          >
            {schemaState === "loading" ? (
              <LoaderCircle className="spin" size={16} />
            ) : (
              <RefreshCw size={16} />
            )}
            Refresh source status
          </button>
        </div>
      </header>

      <section
        className="panel parity-source-notice"
        aria-label="Source status"
      >
        <div className="panel-head">
          <div>
            <p className="eyebrow">SOURCE DISCLOSURE</p>
            <h2>{sourceLabel}</h2>
            <p>
              Schema: {schema.schema} · capture date {schema.capturedAt}
              {schema.checkedAt ? ` · source checked ${schema.checkedAt}` : ""}
            </p>
          </div>
          <Badge tone={schema.sourceWritesReady ? "green" : "neutral"}>
            {schema.sourceWritesReady
              ? "Source writes ready"
              : "Source writes unavailable"}
          </Badge>
        </div>
        <p className="page-note">
          Captured schema metadata is not a current runtime inspection. Demo
          displays only this captured contract; it never invents mobile source
          rows. Live row browsing and source-backed controls require an
          authorized, ready source connection.
        </p>
        {schemaState === "error" ? (
          <div className="page-note page-note-error" role="alert">
            <strong>Live source status is unavailable.</strong> {schemaError}
            <button
              className="text-link"
              type="button"
              onClick={() => void refreshSchema()}
            >
              Retry source status
            </button>
          </div>
        ) : null}
      </section>

      {selectedTable === "moderationCases" && scope.trim() ? (
        <ReviewHandoffsPanel
          key={`${data.actor.operatorId ?? data.actor.id}:${data.actor.role}:${data.connection.mode}:${scope.trim()}`}
          data={data}
          circleId={scope.trim()}
          onResolved={() => {
            // The keyed child can outlive its originating render in transport.
            if (isCurrentView()) browse(0);
          }}
        />
      ) : null}
      {!title && (
        <label className="mobile-table-picker field">
          <span>Source table</span>
          <select
            className="input"
            value={selectedTable}
            onChange={event => selectTable(event.target.value as MobileTable)}
          >
            {TABLES.map(table => (
              <option key={table.table_name} value={table.table_name}>
                {readableField(table.table_name)}
              </option>
            ))}
          </select>
        </label>
      )}
      <div
        className={`parity-workspace-grid ${title ? "domain-workspace" : ""}`}
      >
        <aside
          hidden={Boolean(title)}
          className="panel parity-table-selector"
          aria-label="Mobile source tables"
        >
          <div className="panel-head">
            <div>
              <p className="eyebrow">CAPTURED TABLES</p>
              <h2>All {TABLES.length} tables</h2>
              <p>Classification is policy-controlled.</p>
            </div>
          </div>
          <div className="parity-table-list" role="list">
            {TABLES.map(table => {
              const name = table.table_name as MobileTable;
              const itemPolicy = policyFor(schema, name);
              return (
                <button
                  key={name}
                  type="button"
                  className={`parity-table-option ${selectedTable === name ? "active" : ""}`}
                  onClick={() => selectTable(name)}
                  aria-pressed={selectedTable === name}
                >
                  <span>
                    <strong>{name}</strong>
                    <small>
                      {table.columns.length} fields ·{" "}
                      {table.rls_enabled ? "RLS" : "No RLS"}
                    </small>
                  </span>
                  <Badge
                    tone={toneForClassification(itemPolicy.classification)}
                  >
                    {itemPolicy.classification}
                  </Badge>
                </button>
              );
            })}
          </div>
        </aside>

        <div className="parity-main-column">
          <section className="panel" aria-labelledby="source-explorer-title">
            <div className="panel-head">
              <div>
                <p className="eyebrow">SOURCE EXPLORER</p>
                <h2 id="source-explorer-title">
                  {title ?? selectedTable.replace(/([a-z])([A-Z])/g, "$1 $2")}
                </h2>
                <p>{policy.description}</p>
              </div>
              <Badge tone={toneForClassification(policy.classification)}>
                {policy.classification}
              </Badge>
            </div>
            <div className="toolbar parity-query-toolbar">
              <div className="toolbar-group">
                <label className="search-field">
                  <span className="sr-only">Query {selectedTable}</span>
                  <SlidersHorizontal size={16} aria-hidden="true" />
                  <input
                    className="input"
                    type="search"
                    value={isAggregate ? "" : query}
                    onChange={event => setQuery(event.target.value)}
                    placeholder={
                      isAggregate
                        ? "Aggregates do not support query"
                        : "Server-side query"
                    }
                    disabled={isAggregate}
                  />
                </label>
                {scopeKind ? (
                  <label className="parity-scope-field">
                    <span className="sr-only">
                      {scopeLabel(scopeKind)}
                      {scopeRequired ? " required" : " optional"}
                    </span>
                    <input
                      className="input"
                      value={scope}
                      onChange={event => setScope(event.target.value)}
                      inputMode="numeric"
                      placeholder={`${scopeLabel(scopeKind)} ${scopeRequired ? "required" : "optional"}`}
                    />
                  </label>
                ) : null}
                <label className="parity-limit-field">
                  <span>Rows</span>
                  <input
                    className="input"
                    type="number"
                    min={1}
                    max={MAX_PAGE_SIZE}
                    value={limit}
                    onChange={event =>
                      setLimit(
                        Math.min(
                          MAX_PAGE_SIZE,
                          Math.max(
                            1,
                            Number(event.target.value) || DEFAULT_PAGE_SIZE
                          )
                        )
                      )
                    }
                  />
                </label>
                <button
                  className="btn btn-primary"
                  type="button"
                  onClick={() => browse(0)}
                  disabled={
                    !(canBrowse || canLoadAggregate) ||
                    Boolean(scopeRequired && !scope.trim()) ||
                    pageState === "loading"
                  }
                >
                  {pageState === "loading" ? (
                    <LoaderCircle className="spin" size={16} />
                  ) : (
                    <Database size={16} />
                  )}
                  {isAggregate ? "Load aggregates" : "Browse source"}
                </button>
              </div>
              <ExportCsvButton
                filename={`${selectedTable}-page`}
                rows={exportRows}
                disabled={
                  !canBrowse ||
                  pageState !== "ready" ||
                  !page ||
                  page.rows.length === 0
                }
              />
            </div>
            <p className="page-note">
              {scopeKind
                ? `${scopeLabel(scopeKind)} is ${scopeRequired ? "required for this scoped aggregate or source relation" : "optional for this public directory; provide it for exact-source context"}. `
                : ""}
              {policy.classification === "protected" ||
              policy.classification === "aggregate"
                ? "This classification does not expose raw row browsing or CSV export."
                : "Only source-returned, policy-permitted fields from the current server page can be viewed or exported."}
            </p>
            {policy.classification === "protected" ||
            (NEVER_BROWSE_TABLES.has(selectedTable) &&
              !canExposeAggregate(selectedTable, policy)) ? (
              <EmptyState
                title="Raw rows protected"
                description="This protected source classification exposes schema metadata, not source row or aggregate actions."
              />
            ) : !tableReadable ? (
              <EmptyState
                title="Permission required"
                description="Your current console role is not permitted to read this source projection. Ask an authorized operator through normal access controls; do not provide credentials here."
              />
            ) : data.connection.mode !== "live" ? (
              <EmptyState
                title="Live data only"
                description="The demo is intentionally metadata-only. It contains no rows presented as mobile source data."
              />
            ) : schemaState === "loading" ? (
              <EmptyState
                title="Checking source status"
                description="Source access is being checked before data is requested."
              />
            ) : schemaState === "error" ||
              schema.source !== "live" ||
              !schema.ready ? (
              <EmptyState
                title="Source not configured or not ready"
                description="Current source rows are unavailable. Captured metadata remains visible above; retry after an authorized connection is ready."
                action={
                  <button
                    className="btn btn-secondary"
                    type="button"
                    onClick={() => void refreshSchema()}
                  >
                    Retry
                  </button>
                }
              />
            ) : pageState === "error" ? (
              <EmptyState
                title="Source request failed"
                description={pageError}
                action={
                  <button
                    className="btn btn-secondary"
                    type="button"
                    onClick={() => browse(offset)}
                  >
                    Retry page
                  </button>
                }
              />
            ) : pageState === "loading" ? (
              <EmptyState
                title="Loading source page"
                description="The prior request was cancelled if its table, scope, account, or mode changed."
              />
            ) : !page ? (
              <EmptyState
                title={
                  isAggregate ? "Ready to load aggregate" : "Ready to browse"
                }
                description={
                  isAggregate
                    ? "Load only the de-identified source aggregate. Raw rows and CSV are unavailable."
                    : "Use server-side query, any required scope ID, and a page size of up to 50 rows."
                }
              />
            ) : isAggregate ? (
              aggregateRows.length ? (
                <div
                  className="parity-aggregate-grid"
                  aria-label={`${selectedTable} aggregate results`}
                >
                  {aggregateRows.map((aggregate, index) => (
                    <dl
                      className="parity-aggregate-card"
                      key={`${selectedTable}-aggregate-${index}`}
                    >
                      {Object.entries(aggregate).map(([key, value]) => (
                        <div key={key}>
                          <dt>{titleCase(key)}</dt>
                          <dd>{formatValue(value)}</dd>
                        </div>
                      ))}
                    </dl>
                  ))}
                  <p className="table-note parity-aggregate-notice">
                    {page.notice}
                  </p>
                </div>
              ) : (
                <EmptyState
                  title="No aggregate values"
                  description={
                    page.notice ||
                    "The source returned no safe aggregate values for this selection."
                  }
                />
              )
            ) : !page.rows.length ? (
              <EmptyState
                title="No source rows"
                description={
                  page.notice ||
                  "No rows matched the current source query and scope."
                }
              />
            ) : (
              <>
                <div className="table-wrap">
                  <table className="data-table parity-data-table">
                    <thead>
                      <tr>
                        {rowFields.map(field => (
                          <th key={field} title={field}>
                            {readableField(field)}
                          </th>
                        ))}
                        <th>
                          <span className="sr-only">Record actions</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {page.rows.map((row, index) => (
                        <tr
                          key={`${stringValue(row, "id") || "row"}-${offset + index}`}
                        >
                          {rowFields.map(field => (
                            <td key={field}>{formatValue(row[field])}</td>
                          ))}
                          <td>
                            <div className="table-action">
                              <button
                                className="btn btn-ghost"
                                type="button"
                                onClick={() => {
                                  setSelectedRow(row);
                                  setDetailOpen(true);
                                }}
                                aria-label={`View ${selectedTable} record ${index + 1}`}
                              >
                                <Eye size={15} />
                              </button>
                              {availableActions
                                .filter(action =>
                                  actionAvailableForRow(action, row)
                                )
                                .map(action => (
                                  <button
                                    className="btn btn-secondary"
                                    type="button"
                                    key={action}
                                    disabled={
                                      !liveWritesReady ||
                                      !actionRoleAllowed(
                                        data.actor.role,
                                        action
                                      ) ||
                                      actionBusy
                                    }
                                    onClick={() => {
                                      setActionError("");
                                      setActionSuccess("");
                                      setActionRow(row);
                                      setActiveAction(action);
                                    }}
                                  >
                                    {actionLabel(action)}
                                  </button>
                                ))}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="parity-page-footer">
                  <p className="table-note">
                    {page.notice}{" "}
                    {total === null
                      ? "Server total unavailable."
                      : `${total} source row${total === 1 ? "" : "s"} total.`}
                  </p>
                  <nav
                    className="pagination"
                    aria-label="Source data pagination"
                  >
                    <span className="pagination-meta">
                      {pageCount
                        ? `Page ${currentPage} of ${pageCount}`
                        : `Offset ${offset}`}
                    </span>
                    <div>
                      <button
                        className="btn btn-ghost icon-button"
                        type="button"
                        disabled={!hasPrevious}
                        onClick={() => browse(Math.max(0, offset - page.limit))}
                        aria-label="Previous source page"
                      >
                        <ChevronLeft size={16} />
                      </button>
                      <button
                        className="btn btn-ghost icon-button"
                        type="button"
                        disabled={!hasNext}
                        onClick={() => browse(offset + page.limit)}
                        aria-label="Next source page"
                      >
                        <ChevronRight size={16} />
                      </button>
                    </div>
                  </nav>
                </div>
              </>
            )}
            {availableActions.length ? (
              <p className="page-note parity-native-note">
                <ShieldCheck size={15} aria-hidden="true" />
                Native source controls are available only for source-approved
                roles and ready writes. Backend checks the exact row, scope,
                current operator, and source state; rejection does not change
                this page.
              </p>
            ) : null}
            {!liveWritesReady && availableActions.length ? (
              <p className="page-note">
                Source-backed write controls are unavailable until the live
                connection and source write status are both ready. Legacy
                suspend, verify, pause, restore, and prototype actions are
                intentionally separate and never sent to the native action
                endpoint.
              </p>
            ) : null}
            {actionError ? (
              <p className="page-note page-note-error" role="alert">
                <AlertTriangle size={15} /> {actionError} No automatic retry was
                sent.
              </p>
            ) : null}
            {actionSuccess ? (
              <p className="page-note parity-success" role="status">
                <ShieldCheck size={15} /> {actionSuccess}
              </p>
            ) : null}
          </section>

          <section
            className="panel parity-selected-schema"
            aria-labelledby="selected-schema-title"
          >
            <div className="panel-head">
              <div>
                <p className="eyebrow">SELECTED TABLE METADATA</p>
                <h2 id="selected-schema-title">{selectedTable}</h2>
                <p>Captured source definition, not a runtime inspection.</p>
              </div>
              <LockKeyhole size={18} aria-hidden="true" />
            </div>
            <SchemaTableSummary
              table={selectedSchema}
              policy={policy}
              initiallyOpen={false}
            />
          </section>
        </div>
      </div>

      <details
        className="panel parity-schema-catalog"
        aria-labelledby="schema-catalog-title"
      >
        <summary>Full schema reference</summary>
        <div className="panel-head">
          <div>
            <p className="eyebrow">FULL CAPTURED SCHEMA</p>
            <h2 id="schema-catalog-title">
              All {TABLES.length} tables · {MOBILE_SCHEMA.enums.length} enum
              types
            </h2>
            <p>
              Fields, types, nullability, defaults, enum values, constraints,
              RLS, and policy classification.
            </p>
          </div>
          <FileWarning size={18} aria-hidden="true" />
        </div>
        <p className="page-note">
          Protected labels describe console exposure. They do not imply a
          current production schema or permission; use the live source status
          only when it is explicitly ready.
        </p>
        <div className="parity-schema-catalog-list">
          {TABLES.map(table => (
            <SchemaTableSummary
              key={table.table_name}
              table={table}
              policy={policyFor(schema, table.table_name as MobileTable)}
              initiallyOpen={false}
            />
          ))}
        </div>
      </details>

      <details className="source-diagnostics">
        <summary>Source diagnostics and saved views</summary>{" "}
        <AppParityPanel
          summary={appParitySummary(mappings as AppCapabilityMapping[], schema)}
          mappings={mappings as AppCapabilityMapping[]}
        />
        <SchemaDriftPanel status={schema} diagnostics={schema.diagnostics} />
        <SavedViewsPanel
          key={`${data.connection.mode}:${data.actor.operatorId ?? data.actor.id}:${data.actor.role}`}
          identity={{
            mode: data.connection.mode,
            operatorId: data.actor.operatorId ?? data.actor.id,
            role: data.actor.role,
          }}
          current={{
            table: selectedTable,
            q: query,
            scope: scope.trim(),
            limit,
          }}
          policies={schema.policies}
          onLoad={async view => {
            if (title && view.table !== initialTable)
              throw new AdminDataError(
                "Open Data & schema to load a saved view for another section."
              );
            return loadSavedView(view);
          }}
        />
      </details>
      <RowDetailDialog
        open={detailOpen}
        onOpenChange={setDetailOpen}
        table={selectedSchema}
        policy={policy}
        row={selectedRow}
        fields={rowFields}
      />
      <NativeActionEditor
        open={Boolean(activeAction && actionRow)}
        onOpenChange={open => {
          if (!open) {
            setActiveAction(null);
            setActionRow(null);
          }
        }}
        action={activeAction}
        row={actionRow}
        table={selectedTable}
        scope={scope}
        actor={data.actor}
        onApply={applyNativeAction}
      />
    </section>
  );
}

export default DataWorkspace;
