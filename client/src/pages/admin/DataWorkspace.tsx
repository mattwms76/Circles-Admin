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
import type { AdminSnapshot } from "@shared/admin";
import {
  MOBILE_SCHEMA,
  type MobileTable,
  type NativeAction,
  type TablePolicy,
} from "@shared/parity";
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
import { SchemaTableSummary } from "./data-workspace/schema-summary";

export interface DataWorkspaceProps {
  data: AdminSnapshot;
  search: string;
  initialTable?: MobileTable;
  title?: string;
}

import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  NATIVE_TABLES,
  NEVER_BROWSE_TABLES,
  TABLES,
  actionAvailableForRow,
  actionDescription,
  actionLabel,
  actionRoleAllowed,
  asciiCaseFold,
  codePointLength,
  enumValues,
  formatValue,
  isBrowsable,
  isPrivateColumn,
  isReadableByActor,
  mediaSafeExportRows,
  pageRequestKey,
  policyFor,
  positiveInteger,
  readableField,
  requiresScope,
  safeAggregateRows,
  safeFields,
  safeRows,
  savedLoadContextError,
  scopeLabel,
  stringValue,
  tableFor,
  titleCase,
  toneForClassification,
  type CapturedTable,
  type NativeActionType,
  type PendingSavedLoad,
  type Row,
} from "./data-workspace/model";

// Re-exported: both are part of this screen's public surface and are imported
// directly by the parity and redaction tests.
export { isPrivateColumn, mediaSafeExportRows };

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
    lastCursor,
  } = useDataWorkspace({
    mode: data.connection.mode,
    actorId: actorIdentity,
  });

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
    policy.classification === "aggregate" &&
    tableReadable;
  const isAggregate = policy.classification === "aggregate";
  const scopeKind = policy.scope;
  const scopeRequired = requiresScope(policy);
  const effectiveQuery = isAggregate ? "" : query.trim();
  const page =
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
  const viewContext = `${data.actor.id}:${data.connection.mode}:${selectedTable}:${effectiveQuery}:${scope}:${limit}`;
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

  function browse(offset = 0, cursor?: string) {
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
      // Keyset cursor takes precedence for users/posts when available.
      ...(cursor ? { cursor } : {}),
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
          onResolved={() => browse(0)}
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
                disabled={!canBrowse || !page || page.rows.length === 0}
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
            NEVER_BROWSE_TABLES.has(selectedTable) ? (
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
                        onClick={() =>
                          browse(offset + page.limit, lastCursor ?? undefined)
                        }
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
