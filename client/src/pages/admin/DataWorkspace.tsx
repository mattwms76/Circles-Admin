import { ReviewHandoffsPanel } from "@/admin/ReviewHandoffsPanel";
import {
  canLoadSavedView,
  validateSavedView,
  type SavedView,
} from "@shared/enhancements/saved-views";
import * as React from "react";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Database,
  Eye,
  LoaderCircle,
  LockKeyhole,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
} from "lucide-react";
import type { AdminSnapshot } from "@shared/admin";
import {
  type MobileTable,
  type NativeAction,
  type SourceTable,
} from "@shared/parity";
import { Badge, EmptyState, ExportCsvButton } from "@/admin/ui";
import {
  AdminDataError,
  useDataWorkspace,
  type DataRequest,
} from "@/admin/useData";
import { SchemaTableSummary } from "./data-workspace/schema-summary";
import { RowDetailDialog } from "./data-workspace/row-detail-dialog";
import { NativeActionEditor } from "./data-workspace/native-action-editor";
import { TableSelector } from "./data-workspace/table-selector";
import { FullSchemaCatalog } from "./data-workspace/full-schema-catalog";
import { WorkspaceDiagnosticsTabs } from "./data-workspace/diagnostics-tabs";
import SavedViewsPanel from "@/admin/SavedViewsPanel";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DOMAIN_WORKSPACES,
  DomainRecordDetail,
  DomainRecordTable,
  ScopeGuidance,
  exactScopeId,
  scopeFromNavigation,
  scopeNavigation,
  scopePageMatches,
  sourceActionRow,
  sourceActionDisabledReason,
  workspacePagination,
} from "./data-workspace/domain-workspace";

export interface DataWorkspaceProps {
  data: AdminSnapshot;
  search: string;
  initialTable?: MobileTable;
  title?: string;
  autoLoad?: boolean;
}

import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  NATIVE_TABLES,
  NEVER_BROWSE_TABLES,
  TABLES,
  actionLabel,
  formatValue,
  isBrowsable,
  isMobileTable,
  isPrivateColumn,
  isReadableByActor,
  mediaSafeExportRows,
  pageRequestKey,
  policyFor,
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
  type NativeActionType,
  type PendingSavedLoad,
  type Row,
} from "./data-workspace/model";

// Re-exported: both are part of this screen's public surface and are imported
// directly by the parity and redaction tests.
export { isPrivateColumn, mediaSafeExportRows };

export function DataWorkspace({
  data,
  search,
  initialTable = "circles",
  title,
  autoLoad = false,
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
  } = useDataWorkspace({
    mode: data.connection.mode,
    actorId: actorIdentity,
  });

  const [savedLoad, setSavedLoad] = React.useState<PendingSavedLoad | null>(
    null
  );
  const [selectedTable, setSelectedTable] =
    React.useState<SourceTable>(initialTable);
  const [query, setQuery] = React.useState(search);
  const [scope, setScope] = React.useState(() =>
    title &&
    policyFor(schema, initialTable).scope &&
    typeof window !== "undefined"
      ? scopeFromNavigation(window.location.search)
      : ""
  );
  const [limit, setLimit] = React.useState(DEFAULT_PAGE_SIZE);
  const [pagePosition, setPagePosition] = React.useState(0);
  const [requestedPageKey, setRequestedPageKey] = React.useState<string | null>(
    null
  );
  const [selectedRow, setSelectedRow] = React.useState<Row | null>(null);
  const [detailOpen, setDetailOpen] = React.useState(false);
  const rowContextRef = React.useRef<number | null>(null);
  const actionContextRef = React.useRef<number | null>(null);
  const actionGenerationRef = React.useRef(0);
  const editorGenerationRef = React.useRef(0);
  const mountedRef = React.useRef(true);
  const ownedOperationsRef = React.useRef(
    new Set<{
      contextGeneration: number;
      actionGeneration: number;
      controller: AbortController;
    }>()
  );
  const [activeAction, setActiveAction] =
    React.useState<NativeActionType | null>(null);
  const [actionRow, setActionRow] = React.useState<Row | null>(null);
  const [actionError, setActionError] = React.useState("");
  const [actionSuccess, setActionSuccess] = React.useState("");
  const [actionBusy, setActionBusy] = React.useState(false);
  const [nativeRefresh, setNativeRefresh] = React.useState<{
    viewGeneration: number;
    actionGeneration: number;
    policyKey: string;
    request: DataRequest;
  } | null>(null);

  const domain =
    title && isMobileTable(selectedTable)
      ? DOMAIN_WORKSPACES[selectedTable]
      : undefined;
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
  const pageContextMismatch = Boolean(
    rawPage && !scopePageMatches(rawPage, selectedTable, scope)
  );
  const page =
    rawPage &&
    !pageContextMismatch &&
    priorWorkspaceIdentityRef.current === workspaceIdentity &&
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
  // A server's "global" marker is not an exact scope for scoped home fields.
  const projectionPage = page && !scope.trim() ? { ...page, scope: "" } : page;
  const rowFields = safeFields(selectedTable, policy, projectionPage);
  const displayRows = safeRows(selectedTable, policy, projectionPage);
  const actionRows = displayRows.map((row, index) =>
    sourceActionRow(selectedTable, row, page?.rows[index] ?? {})
  );
  const exportRows = mediaSafeExportRows(displayRows);
  const aggregateRows = safeAggregateRows(selectedTable, policy, page);
  const liveWritesReady =
    data.connection.mode === "live" &&
    schemaState === "ready" &&
    schema.source === "live" &&
    schema.ready &&
    schema.sourceWritesReady;
  const availableActions = (policy.nativeActions ?? []).filter(
    action =>
      isMobileTable(selectedTable) &&
      NATIVE_TABLES[selectedTable].includes(action)
  );
  const viewContext = JSON.stringify([
    workspaceIdentity,
    data.actor.id,
    initialTable,
    search,
    selectedTable,
    query,
    scope,
    limit,
  ]);
  const policyKey = JSON.stringify(policy);
  const authorityContext = JSON.stringify([
    viewContext,
    schemaState,
    schema.source,
    schema.ready,
    schema.sourceWritesReady,
    policyKey,
    pageState,
    requestedPageKey,
    Boolean(page),
  ]);
  const lifetimeRef = React.useRef({
    viewContext,
    viewGeneration: 0,
    authorityContext,
    page: rawPage,
    generation: 0,
  });
  // Only refs change during render. They fence a completion immediately, even
  // before effects abort its signal. A -> B -> A never restores a generation.
  if (lifetimeRef.current.viewContext !== viewContext) {
    lifetimeRef.current.viewContext = viewContext;
    lifetimeRef.current.viewGeneration++;
    actionGenerationRef.current++;
  }
  if (
    lifetimeRef.current.authorityContext !== authorityContext ||
    lifetimeRef.current.page !== rawPage
  ) {
    lifetimeRef.current.authorityContext = authorityContext;
    lifetimeRef.current.page = rawPage;
    lifetimeRef.current.generation++;
  }
  const contextGeneration = lifetimeRef.current.generation;
  const rowIdentity = (row: Row) =>
    JSON.stringify([row.id, row.userId, row.circleId]);
  const settledPage =
    canBrowse &&
    pageState === "ready" &&
    Boolean(page) &&
    (!scopeRequired || Boolean(exactScopeId(scope)));
  const currentDetailRow =
    settledPage && rowContextRef.current === contextGeneration && selectedRow
      ? (displayRows.find(
          row => rowIdentity(row) === rowIdentity(selectedRow)
        ) ?? null)
      : null;
  const currentActionRow =
    settledPage && actionContextRef.current === contextGeneration && actionRow
      ? (actionRows.find(row => rowIdentity(row) === rowIdentity(actionRow)) ??
        null)
      : null;
  const editorAuthorized = Boolean(
    settledPage &&
    liveWritesReady &&
    activeAction &&
    availableActions.includes(activeAction) &&
    currentActionRow &&
    !sourceActionDisabledReason({
      action: activeAction,
      row: currentActionRow,
      role: data.actor.role,
      writesReady: liveWritesReady,
      // Pending blocks conflicting controls, not the editor owning the send.
      pending: false,
      scope,
      table: selectedTable,
    })
  );
  const editorAuthorityRef = React.useRef({
    authorized: editorAuthorized,
    action: activeAction,
  });
  editorAuthorityRef.current = {
    authorized: editorAuthorized,
    action: activeAction,
  };

  React.useEffect(() => {
    for (const operation of ownedOperationsRef.current) {
      if (
        operation.contextGeneration !== lifetimeRef.current.generation ||
        !editorAuthorityRef.current.authorized
      ) {
        operation.controller.abort();
        ownedOperationsRef.current.delete(operation);
      }
    }
    if (
      rowContextRef.current !== null &&
      rowContextRef.current !== lifetimeRef.current.generation
    ) {
      rowContextRef.current = null;
      setSelectedRow(null);
      setDetailOpen(false);
    }
    if (
      actionContextRef.current !== null &&
      (actionContextRef.current !== lifetimeRef.current.generation ||
        !editorAuthorityRef.current.authorized)
    ) {
      actionContextRef.current = null;
      actionGenerationRef.current++;
      setActionRow(null);
      setActiveAction(null);
      setActionError("");
      setActionSuccess("");
      setActionBusy(false);
    }
  }, [contextGeneration, editorAuthorized]);

  React.useEffect(() => {
    mountedRef.current = true;
    const operations = ownedOperationsRef.current;
    return () => {
      mountedRef.current = false;
      lifetimeRef.current.generation++;
      lifetimeRef.current.viewGeneration++;
      actionGenerationRef.current++;
      for (const operation of operations) operation.controller.abort();
      operations.clear();
    };
  }, []);

  // A successful mutation retires its action lifetime before refreshing status.
  // This separate read-only reload token may cross that intentional readiness
  // transition, but never a new view/editor or a changed source policy.
  React.useEffect(() => {
    if (!nativeRefresh) return;
    if (
      nativeRefresh.viewGeneration !== lifetimeRef.current.viewGeneration ||
      nativeRefresh.actionGeneration !== actionGenerationRef.current
    ) {
      setNativeRefresh(null);
      return;
    }
    if (schemaState === "idle" || schemaState === "loading") return;
    setNativeRefresh(null);
    if (!canBrowse || nativeRefresh.policyKey !== policyKey) return;
    setRequestedPageKey(pageRequestKey(nativeRefresh.request));
    void requestPage(nativeRefresh.request);
  }, [
    nativeRefresh,
    schemaState,
    canBrowse,
    liveWritesReady,
    policyKey,
    requestPage,
    contextGeneration,
  ]);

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
    setSelectedTable(initialTable);
  }, [initialTable]);

  React.useEffect(() => {
    setQuery(search);
    clearPage();
  }, [search, clearPage]);

  React.useEffect(() => {
    setQuery(search);
    // Initial navigation IDs are hints, not authority. Clear them on a later
    // account/role/mode change, but do not erase them on the first mount.
    setSelectedRow(null);
    setDetailOpen(false);
    setActionRow(null);
    setActiveAction(null);
    setActionError("");
    setActionSuccess("");
    setActionBusy(false);
    setRequestedPageKey(null);
    setPagePosition(0);
    clearPage();
  }, [workspaceIdentity, clearPage, search]);

  const mountedIdentityRef = React.useRef(workspaceIdentity);
  React.useEffect(() => {
    if (mountedIdentityRef.current === workspaceIdentity) return;
    mountedIdentityRef.current = workspaceIdentity;
    setScope("");
  }, [workspaceIdentity]);

  React.useEffect(() => {
    rejectPendingSavedLoad(
      new AdminDataError(
        "The saved view could not be loaded because the workspace search context changed."
      )
    );
    setSavedLoad(null);
  }, [search, rejectPendingSavedLoad]);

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
    setPagePosition(0);
    clearPage();
  }, [selectedTable, query, scope, limit, clearPage]);

  React.useEffect(() => {
    if (
      !autoLoad ||
      !canBrowse ||
      scopeRequired ||
      savedLoad !== null ||
      pageState !== "idle" ||
      requestedPageKey !== null
    ) {
      return;
    }
    const request = {
      table: selectedTable,
      q: effectiveQuery,
      scope: scope.trim(),
      limit: Math.min(MAX_PAGE_SIZE, Math.max(1, limit)),
      offset: 0,
    };
    setRequestedPageKey(pageRequestKey(request));
    void requestPage(request);
  }, [
    autoLoad,
    canBrowse,
    effectiveQuery,
    limit,
    pageState,
    requestPage,
    requestedPageKey,
    savedLoad,
    scope,
    scopeRequired,
    selectedTable,
  ]);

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
    if (title && view.table !== initialTable) {
      return Promise.reject(
        new AdminDataError(
          "Open Data & schema to load a saved view for another section."
        )
      );
    }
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

  function closeActionDraft() {
    actionGenerationRef.current++;
    editorGenerationRef.current++;
    actionContextRef.current = null;
    for (const operation of ownedOperationsRef.current)
      operation.controller.abort();
    ownedOperationsRef.current.clear();
    setActionRow(null);
    setActiveAction(null);
    setActionBusy(false);
  }

  function openNativeAction(action: NativeActionType, index: number) {
    const row = actionRows[index];
    if (
      !settledPage ||
      !availableActions.includes(action) ||
      !row ||
      sourceActionDisabledReason({
        action,
        row,
        role: data.actor.role,
        writesReady: liveWritesReady,
        pending: actionBusy,
        scope,
        table: selectedTable,
      })
    )
      return;
    closeActionDraft();
    setNativeRefresh(null);
    actionContextRef.current = lifetimeRef.current.generation;
    setActionError("");
    setActionSuccess("");
    setActionRow(row);
    setActiveAction(action);
  }

  function refreshSourceStatus() {
    closeActionDraft();
    rowContextRef.current = null;
    setSelectedRow(null);
    setDetailOpen(false);
    setActionError("");
    setActionSuccess("");
    setNativeRefresh(null);
    void refreshSchema();
  }

  function selectTable(table: SourceTable) {
    closeActionDraft();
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
    if (
      !(canBrowse || canLoadAggregate) ||
      (scopeRequired && !scope.trim()) ||
      (scope.trim() && !exactScopeId(scope))
    )
      return;
    closeActionDraft();
    setNativeRefresh(null);
    setSelectedRow(null);
    setDetailOpen(false);
    setActionRow(null);
    setActiveAction(null);
    setActionError("");
    setActionSuccess("");
    setPagePosition(Math.max(0, offset));
    const request = {
      table: selectedTable,
      q: effectiveQuery,
      // The source cursor contract requires wire offset zero. Keep a separate
      // display position so Previous can still use the bounded offset route.
      offset: cursor ? 0 : Math.max(0, offset),
      limit: Math.min(MAX_PAGE_SIZE, Math.max(1, limit)),
      scope: scope.trim(),
      // Keyset cursor takes precedence for users/posts when available.
      ...(cursor ? { cursor } : {}),
    };
    setRequestedPageKey(pageRequestKey(request));
    void requestPage(request);
  }

  async function applyNativeAction(action: NativeAction, requestId: string) {
    if (
      !mountedRef.current ||
      contextGeneration !== lifetimeRef.current.generation ||
      !editorAuthorityRef.current.authorized ||
      editorAuthorityRef.current.action !== action.type ||
      actionContextRef.current !== contextGeneration ||
      ownedOperationsRef.current.size > 0
    )
      throw new AdminDataError(
        "This source action no longer has a current authorized record context. Reload the permitted page."
      );
    const operation = {
      contextGeneration,
      actionGeneration: ++actionGenerationRef.current,
      controller: new AbortController(),
    };
    ownedOperationsRef.current.add(operation);
    const isCurrent = () =>
      mountedRef.current &&
      !operation.controller.signal.aborted &&
      lifetimeRef.current.generation === operation.contextGeneration &&
      actionGenerationRef.current === operation.actionGeneration &&
      actionContextRef.current === operation.contextGeneration &&
      editorAuthorityRef.current.authorized &&
      editorAuthorityRef.current.action === action.type;
    setActionBusy(true);
    setActionError("");
    setActionSuccess("");
    try {
      const result = await runNativeAction(
        action,
        requestId,
        operation.controller.signal
      );
      if (!isCurrent()) return;
      setActionSuccess(
        `Source action ${result.action} applied to ${result.targetId}.`
      );
      // The accepted operation is terminal; readiness refreshes must not keep
      // its payload alive or allow its finally to affect a later editor.
      ownedOperationsRef.current.delete(operation);
      actionContextRef.current = null;
      actionGenerationRef.current++;
      setActiveAction(null);
      setActionRow(null);
      setActionBusy(false);
      const request = {
        table: selectedTable,
        q: effectiveQuery,
        offset: pagePosition,
        limit: Math.min(MAX_PAGE_SIZE, Math.max(1, limit)),
        scope: scope.trim(),
      };
      const reload = {
        viewGeneration: lifetimeRef.current.viewGeneration,
        actionGeneration: actionGenerationRef.current,
        policyKey,
        request,
      };
      await refreshSchema();
      if (
        mountedRef.current &&
        reload.viewGeneration === lifetimeRef.current.viewGeneration &&
        reload.actionGeneration === actionGenerationRef.current
      )
        setNativeRefresh(reload);
    } catch (error) {
      if (isCurrent()) {
        setActionError(
          error instanceof Error
            ? error.message
            : "The source action could not be completed."
        );
      }
      throw error;
    } finally {
      if (isCurrent()) setActionBusy(false);
      ownedOperationsRef.current.delete(operation);
    }
  }

  const total = page?.total ?? null;
  const offset = page ? pagePosition : 0;
  const {
    hasPrevious,
    hasNext,
    cursor: nextCursor,
  } = workspacePagination(page, offset);
  const currentPage = page
    ? Math.floor(offset / Math.max(1, page.limit)) + 1
    : 1;
  const pageCount =
    total === null || !page ? null : Math.max(1, Math.ceil(total / page.limit));
  const sourceLabel =
    schema.source === "live" ? "Live source" : "Captured metadata";
  const scopeContext =
    page && scope.trim() && page.scope === scope.trim()
      ? selectedTable === "circles"
        ? stringValue(
            displayRows.find(row => stringValue(row, "id") === scope.trim()) ??
              {},
            "name"
          )
        : selectedTable === "streams"
          ? stringValue(
              displayRows.find(
                row => stringValue(row, "id") === scope.trim()
              ) ?? {},
              "title"
            )
          : displayRows.length
            ? "Current scoped read verified; no parent name is returned in this projection"
            : ""
      : "";
  const readDisabledReason =
    pageState === "loading"
      ? "Wait for the current source read to finish."
      : !tableReadable
        ? "Your current console role cannot read this source projection."
        : !(canBrowse || canLoadAggregate)
          ? "A ready, authorized live source read connection is required."
          : scopeRequired && !scope.trim()
            ? `Enter the exact ${scopeLabel(scopeKind)} to verify source access.`
            : scope.trim() && !exactScopeId(scope)
              ? "Enter a positive decimal source ID (up to 2147483647)."
              : "";
  const editorGeneration = editorGenerationRef.current;

  return (
    <section
      className={`data-workspace ${domain ? "domain-source-workspace" : ""}`}
      aria-labelledby="data-workspace-title"
    >
      <header className="page-heading">
        <div>
          <p className="eyebrow">
            {domain ? "SOURCE WORKSPACE" : "CIRCLES_APP SOURCE PARITY"}
          </p>
          <h1 id="data-workspace-title">{title ?? "Mobile data workspace"}</h1>
          <p>
            {domain
              ? domain.description
              : "Current mobile schema metadata and tightly scoped source operations. Legacy console prototype controls do not edit native mobile columns."}
          </p>
        </div>
        <div className="heading-actions">
          <Badge tone={schema.source === "live" ? "green" : "amber"}>
            {sourceLabel}
          </Badge>
          <button
            className="btn btn-secondary"
            type="button"
            onClick={refreshSourceStatus}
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

      {domain ? (
        <div
          className="page-note domain-source-status"
          aria-label="Source status"
        >
          {data.connection.mode === "live"
            ? "Live source records require current authorized reads."
            : "Metadata-only demo: no source records or native actions."}{" "}
          {liveWritesReady
            ? "Source writes ready; exact target authority is rechecked for every action."
            : "Source writes unavailable."}{" "}
          <a className="text-link" href="/data">
            Data &amp; schema diagnostics
          </a>
          {schemaState === "error" ? (
            <p role="alert">Source status unavailable: {schemaError}</p>
          ) : null}
        </div>
      ) : (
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
                {schema.checkedAt
                  ? ` · source checked ${schema.checkedAt}`
                  : ""}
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
                onClick={refreshSourceStatus}
              >
                Retry source status
              </button>
            </div>
          ) : null}
        </section>
      )}

      {selectedTable === "moderationCases" &&
      page &&
      canBrowse &&
      exactScopeId(scope) &&
      page.scope === scope.trim() ? (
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
        {!title ? (
          <TableSelector
            schema={schema}
            selectedTable={selectedTable}
            onSelect={selectTable}
            hidden={false}
          />
        ) : null}

        <div className="parity-main-column">
          <section className="panel" aria-labelledby="source-explorer-title">
            <div className="panel-head">
              <div>
                <p className="eyebrow">
                  {domain ? "PERMITTED RECORDS" : "SOURCE EXPLORER"}
                </p>
                <h2 id="source-explorer-title">
                  {domain
                    ? `${domain.title} ${selectedTable === "moderationCases" ? "review queue" : "directory"}`
                    : selectedTable.replace(/([a-z])([A-Z])/g, "$1 $2")}
                </h2>
                {!domain ? <p>{policy.description}</p> : null}
              </div>
              {!domain ? (
                <Badge tone={toneForClassification(policy.classification)}>
                  {policy.classification}
                </Badge>
              ) : null}
            </div>
            {scopeKind ? (
              <ScopeGuidance
                kind={scopeKind}
                required={scopeRequired}
                scope={scope}
                onChange={setScope}
                context={scopeContext}
                recentIds={(page?.rows ?? [])
                  .map(row => {
                    const value =
                      scopeKind === "circleId"
                        ? (row.circleId ?? row.id)
                        : scopeKind === "postId"
                          ? (row.postId ?? row.id)
                          : scopeKind === "caseId"
                            ? (row.caseId ?? row.id)
                            : (row.streamId ?? row.id);
                    return value == null ? "" : String(value);
                  })
                  .filter(Boolean)}
              />
            ) : null}
            <div className="toolbar parity-query-toolbar workspace-filter-toolbar">
              <div className="toolbar-group workspace-filter-controls">
                <label className="search-field workspace-query-field">
                  <span
                    className={domain ? "workspace-filter-label" : "sr-only"}
                  >
                    {domain?.searchLabel ?? `Query ${selectedTable}`}
                  </span>
                  <SlidersHorizontal size={16} aria-hidden="true" />
                  <input
                    className="input"
                    type="search"
                    value={isAggregate ? "" : query}
                    onChange={event => setQuery(event.target.value)}
                    placeholder={
                      isAggregate
                        ? "Aggregates do not support query"
                        : (domain?.placeholder ?? "Server-side query")
                    }
                    disabled={isAggregate}
                  />
                </label>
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
                  disabled={Boolean(readDisabledReason)}
                  aria-describedby={
                    readDisabledReason ? "workspace-read-reason" : undefined
                  }
                >
                  {pageState === "loading" ? (
                    <LoaderCircle className="spin" size={16} />
                  ) : (
                    <Database size={16} />
                  )}
                  {isAggregate
                    ? "Load aggregates"
                    : domain
                      ? `Load ${domain.title.toLowerCase()}`
                      : "Browse source"}
                </button>
                <button
                  className="btn btn-secondary"
                  type="button"
                  onClick={() => {
                    setQuery("");
                    setScope("");
                    setLimit(DEFAULT_PAGE_SIZE);
                    clearPage();
                  }}
                  disabled={!query && !scope && limit === DEFAULT_PAGE_SIZE}
                >
                  Reset filters
                </button>
              </div>
              <ExportCsvButton
                filename={`${selectedTable}-page`}
                rows={exportRows}
                disabled={!canBrowse || !page || page.rows.length === 0}
              />
            </div>
            {readDisabledReason ? (
              <p className="page-note" id="workspace-read-reason">
                {domain
                  ? `Load ${domain.title.toLowerCase()}: `
                  : "Browse source: "}
                {readDisabledReason}
              </p>
            ) : null}
            {availableActions.includes("circle.pin") ? (
              <p className="page-note workspace-pin-guidance">
                <a
                  className="text-link"
                  href={scopeNavigation("/content", scope.trim())}
                >
                  Find a post to pin
                </a>{" "}
                in permitted Content for this exact circle. Verify the post’s
                circle ID, then copy its exact post ID into Set pinned post. A
                different-circle post is rejected; this link does not grant
                access.
              </p>
            ) : null}
            <p className="page-note">
              {domain ? (
                "View or export only permitted records from the current loaded page. Protected identity fields and media locators are excluded from exports."
              ) : (
                <>
                  {scopeKind
                    ? `${scopeLabel(scopeKind)} is ${scopeRequired ? "required for this scoped aggregate or source relation" : "optional for this public directory; provide it for exact-source context"}. `
                    : ""}
                  {policy.classification === "protected" ||
                  policy.classification === "aggregate"
                    ? "This classification does not expose raw row browsing or CSV export."
                    : "Only source-returned, policy-permitted fields from the current server page can be viewed or exported."}
                </>
              )}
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
                description={
                  domain
                    ? "Current records are unavailable. Retry source status after an authorized live connection is ready; Data & schema contains diagnostic details."
                    : "Current source rows are unavailable. Captured metadata remains visible above; retry after an authorized connection is ready."
                }
                action={
                  <button
                    className="btn btn-secondary"
                    type="button"
                    onClick={refreshSourceStatus}
                  >
                    Retry
                  </button>
                }
              />
            ) : pageState === "error" || pageContextMismatch ? (
              <EmptyState
                title={
                  scope.trim()
                    ? "Scoped records unavailable"
                    : "Source request failed"
                }
                description={
                  scope.trim()
                    ? "This scope could not be loaded. Missing, foreign, and inaccessible targets disclose no record context. Verify the exact ID and your current source access, then retry."
                    : pageError ||
                      "The response did not match the requested record context. Reload the permitted source page."
                }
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
                title={
                  domain
                    ? `Loading ${domain.title.toLowerCase()}`
                    : "Loading source page"
                }
                description="The prior request was cancelled if its table, scope, account, or mode changed."
              />
            ) : !page ? (
              <EmptyState
                title={
                  isAggregate
                    ? "Ready to load aggregate"
                    : domain
                      ? scopeRequired && !scope
                        ? "Choose a circle to review"
                        : `Ready to load ${domain.title.toLowerCase()}`
                      : "Ready to browse"
                }
                description={
                  isAggregate
                    ? "Load only the de-identified source aggregate. Raw rows and CSV are unavailable."
                    : domain
                      ? `Use ${domain.searchLabel.toLowerCase()}${scopeRequired ? " and the required exact circle ID" : ""}, then load up to 50 permitted records.`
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
                title={
                  domain
                    ? `No ${domain.title.toLowerCase()} in these results`
                    : "No source rows"
                }
                description={
                  page.notice ||
                  "No rows matched the current source query and scope."
                }
                action={
                  offset > 0 ? (
                    <button
                      className="btn btn-secondary"
                      type="button"
                      onClick={() => browse(Math.max(0, offset - page.limit))}
                    >
                      Previous source page
                    </button>
                  ) : undefined
                }
              />
            ) : (
              <>
                {domain ? (
                  <DomainRecordTable
                    table={selectedTable as MobileTable}
                    definition={domain}
                    rows={displayRows}
                    fields={rowFields}
                    actions={availableActions}
                    role={data.actor.role}
                    writesReady={liveWritesReady}
                    pending={actionBusy}
                    scope={scope}
                    onView={index => {
                      rowContextRef.current = contextGeneration;
                      setSelectedRow(displayRows[index]);
                      setDetailOpen(true);
                    }}
                    onAction={openNativeAction}
                    onSelectScope={id => {
                      setScope(id);
                      setQuery("");
                    }}
                  />
                ) : (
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
                        {displayRows.map((row, index) => (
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
                                    rowContextRef.current = contextGeneration;
                                    setSelectedRow(row);
                                    setDetailOpen(true);
                                  }}
                                  aria-label={`View ${selectedTable} record ${index + 1}`}
                                >
                                  <Eye size={15} />
                                </button>
                                {availableActions.map(action => {
                                  const reason = sourceActionDisabledReason({
                                    action,
                                    row,
                                    role: data.actor.role,
                                    writesReady: liveWritesReady,
                                    pending: actionBusy,
                                    scope,
                                    table: selectedTable,
                                  });
                                  const reasonId = `workspace-generic-${index}-${action.replace(/\./g, "-")}-reason`;
                                  return (
                                    <div
                                      key={action}
                                      className="workspace-action-availability"
                                    >
                                      <button
                                        className="btn btn-secondary"
                                        type="button"
                                        key={action}
                                        disabled={Boolean(reason)}
                                        aria-describedby={
                                          reason ? reasonId : undefined
                                        }
                                        onClick={() =>
                                          openNativeAction(action, index)
                                        }
                                      >
                                        {actionLabel(action)}
                                      </button>
                                      {reason ? (
                                        <p className="page-note" id={reasonId}>
                                          {reason}
                                        </p>
                                      ) : null}
                                    </div>
                                  );
                                })}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <div className="parity-page-footer">
                  <p className="table-note">
                    {page.notice}{" "}
                    {total === null
                      ? hasNext
                        ? "Total unknown; more records may be available."
                        : "Total unknown; this result has no continuation."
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
                        onClick={() => browse(offset + page.limit, nextCursor)}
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
                roles and ready writes. A console role never implies
                source-circle or platform authority. Backend checks the exact
                row, scope, current operator, and source state; rejection does
                not change this page.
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

          {!domain ? (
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
          ) : null}
        </div>
      </div>

      {!domain ? <FullSchemaCatalog schema={schema} /> : null}

      {domain ? (
        <details className="source-diagnostics workspace-saved-views">
          <summary>Saved views for {domain.title.toLowerCase()}</summary>
          <SavedViewsPanel
            key={workspaceIdentity}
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
            onLoad={loadSavedView}
          />
        </details>
      ) : (
        <WorkspaceDiagnosticsTabs
          data={data}
          schema={schema}
          sourceAvailability={{
            schemaState,
            source: schema.source,
            ready: schema.ready,
            loadPending: pageState === "loading" || savedLoad !== null,
          }}
          selectedTable={selectedTable}
          query={query}
          scope={scope}
          limit={limit}
          onLoadSavedView={async view => {
            if (title && view.table !== initialTable)
              throw new AdminDataError(
                "Open Data & schema to load a saved view for another section."
              );
            return loadSavedView(view);
          }}
        />
      )}
      {domain ? (
        <Dialog
          open={detailOpen && Boolean(currentDetailRow)}
          onOpenChange={setDetailOpen}
        >
          <DialogContent className="drawer drawer-content parity-detail-dialog">
            <DialogHeader>
              <DialogTitle>
                {domain.record === "case"
                  ? "Moderation case"
                  : `${domain.title} record`}
              </DialogTitle>
              <DialogDescription>
                Only permitted values from this authorized source page. The
                exact ID identifies the target; no private context is joined.
              </DialogDescription>
            </DialogHeader>
            {currentDetailRow ? (
              <DomainRecordDetail
                table={selectedTable as MobileTable}
                row={currentDetailRow}
                fields={rowFields}
              />
            ) : null}
          </DialogContent>
        </Dialog>
      ) : (
        <RowDetailDialog
          open={detailOpen && Boolean(currentDetailRow)}
          onOpenChange={setDetailOpen}
          table={selectedSchema}
          policy={policy}
          row={currentDetailRow}
          fields={rowFields}
        />
      )}
      <NativeActionEditor
        key={`${contextGeneration}:${editorGeneration}`}
        open={editorAuthorized}
        onOpenChange={open => {
          if (
            !open &&
            contextGeneration === lifetimeRef.current.generation &&
            editorGeneration === editorGenerationRef.current
          )
            closeActionDraft();
        }}
        action={activeAction}
        row={editorAuthorized ? currentActionRow : null}
        table={isMobileTable(selectedTable) ? selectedTable : "users"}
        scope={scope}
        actor={data.actor}
        onApply={applyNativeAction}
      />
    </section>
  );
}

export default DataWorkspace;
