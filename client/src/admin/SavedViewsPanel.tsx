import * as React from "react";
import { BookmarkPlus, LoaderCircle, Pencil, Trash2 } from "lucide-react";
import type {
  SourceParityStatus,
  SourceTable,
  TablePolicy,
} from "@shared/parity";
import type { DataLoadState } from "./useData";
import {
  SAVED_VIEW_LIMITS,
  canLoadSavedView,
  createSavedView,
  type SavedView,
  type SavedViewDraft,
  type SavedViewIdentity,
} from "@shared/enhancements/saved-views";
import {
  createSavedViewId,
  readSavedViews,
  savedViewsStorageKey,
  writeSavedViews,
} from "./saved-views";
import { api } from "./useAdmin";

/**
 * An API-returned navigation preference, never authority. Both account-only
 * and team-shared views reach onLoad through the current role/policy gate.
 * Owner metadata is display-only; writes remain owner-authorized by the API.
 */
export interface SharedSavedViewRow {
  id: string;
  name: string;
  table: SavedView["table"];
  q: string;
  scope: string;
  limit: number;
  shared: boolean;
  ownerOperatorId: string;
  ownerName: string;
  updatedAt: string;
}

export interface SavedViewSourceAvailability {
  schemaState: DataLoadState;
  source: SourceParityStatus["source"];
  ready: boolean;
  loadPending: boolean;
}

export interface SavedViewsPanelProps {
  /** Mode, operator, and role scope browser-local preferences. */
  identity: SavedViewIdentity;
  /** The source explorer state that can be saved; no rows are accepted here. */
  current: Omit<SavedViewDraft, "name">;
  /** Optional live policy snapshot. It may narrow, never broaden, static policy. */
  policies?: Readonly<Partial<Record<SourceTable, TablePolicy>>>;
  /** Optional current visible-table list supplied by the mounting workspace. */
  accessibleTables?: readonly SourceTable[];
  /**
   * Current source availability from the mounting workspace, not cached policy
   * authority. Standalone preference consumers may keep their own onLoad gate.
   * Demo restoration does not require live readiness.
   */
  sourceAvailability?: SavedViewSourceAvailability;
  /**
   * The parent applies a view, resets its pagination, and invokes its normal
   * server-backed data request. This component never treats a saved scope as
   * source authority. The parent still cancels its own stale source requests.
   */
  onLoad: (view: SavedView) => void | Promise<void>;
}

type TeamLibraryState =
  | { status: "loading" }
  | { status: "loaded"; views: SharedSavedViewRow[] }
  | { status: "error"; message: string };

type TeamMutation =
  | { kind: "share" }
  | { kind: "delete"; id: string }
  | { kind: "rename"; id: string };

interface PanelState {
  identityKey: string;
  views: SavedView[];
  storageError: string | null;
}

interface IdentityNotice {
  identityKey: string;
  tone: "error" | "success";
  message: string;
}

interface PendingLoad {
  identityKey: string;
  id: string;
}

function stateFor(identity: SavedViewIdentity): PanelState {
  const identityKey = savedViewsStorageKey(identity);
  const stored = readSavedViews(identity);
  return {
    identityKey,
    views: stored.views,
    storageError: stored.error,
  };
}

function emptyState(identityKey: string): PanelState {
  return { identityKey, views: [], storageError: null };
}

/** Keying the entire unit also cancels an A → B → A account/role/mode cycle. */
export function SavedViewsPanel(props: SavedViewsPanelProps) {
  return (
    <ScopedSavedViewsPanel
      key={savedViewsStorageKey(props.identity)}
      {...props}
    />
  );
}

function ScopedSavedViewsPanel({
  identity,
  current,
  policies,
  accessibleTables,
  sourceAvailability,
  onLoad,
}: SavedViewsPanelProps) {
  const identityKey = savedViewsStorageKey(identity);
  const loadReasonId = React.useId();
  const identityRef = React.useRef(identityKey);
  const identityValueRef = React.useRef(identity);
  identityRef.current = identityKey;
  identityValueRef.current = identity;

  const mountedRef = React.useRef(false);
  const libraryRequestRef = React.useRef(0);
  const libraryAbortRef = React.useRef<AbortController | null>(null);
  const mutationAbortRef = React.useRef<AbortController | null>(null);
  const mutationRef = React.useRef<TeamMutation | null>(null);
  // A late share must not clear a new draft after the workspace context changes.
  const contextKey = JSON.stringify([
    current.table,
    current.q,
    current.scope,
    current.limit,
  ]);
  const contextRef = React.useRef(contextKey);
  const contextVersionRef = React.useRef(0);
  const loadScopeRef = React.useRef<{
    targetKey: string;
    invalidated: boolean;
  } | null>(null);
  if (contextRef.current !== contextKey) {
    contextVersionRef.current += 1;
    // Applying a view deliberately moves to its saved context. Any other
    // context change cancels its UI completion, even if the operator returns.
    if (loadScopeRef.current && loadScopeRef.current.targetKey !== contextKey) {
      loadScopeRef.current.invalidated = true;
    }
  }
  contextRef.current = contextKey;
  const draftRevisionRef = React.useRef(0);
  const loadRequestRef = React.useRef(0);

  const [storedState, setStoredState] = React.useState<PanelState>(() =>
    stateFor(identity)
  );
  const [nameDraft, setNameDraft] = React.useState("");
  const [draftIdentityKey, setDraftIdentityKey] = React.useState(identityKey);
  const [renamingId, setRenamingId] = React.useState<string | null>(null);
  const [renameDraft, setRenameDraft] = React.useState("");
  const [notice, setNotice] = React.useState<IdentityNotice | null>(null);
  const [pendingLoad, setPendingLoad] = React.useState<PendingLoad | null>(
    null
  );
  const [teamLibrary, setTeamLibrary] = React.useState<TeamLibraryState>({
    status: "loading",
  });
  const [teamMutation, setTeamMutation] = React.useState<TeamMutation | null>(
    null
  );
  const isLive = identity.mode === "live";

  const scopedState =
    storedState.identityKey === identityKey
      ? storedState
      : emptyState(identityKey);
  const visibleNameDraft = draftIdentityKey === identityKey ? nameDraft : "";
  const visibleNotice = notice?.identityKey === identityKey ? notice : null;
  const visiblePending =
    pendingLoad?.identityKey === identityKey &&
    !loadScopeRef.current?.invalidated
      ? pendingLoad
      : null;

  const refreshTeamLibrary = React.useCallback(async () => {
    if (!isLive || !mountedRef.current) return;
    libraryAbortRef.current?.abort();
    const controller = new AbortController();
    libraryAbortRef.current = controller;
    const request = ++libraryRequestRef.current;
    // Drop the old array, rather than presenting an old or empty list as fresh.
    setTeamLibrary({ status: "loading" });
    const isCurrent = () =>
      mountedRef.current &&
      !controller.signal.aborted &&
      request === libraryRequestRef.current &&
      identityRef.current === identityKey;
    try {
      const next = await api<{ views: SharedSavedViewRow[] }>(
        "/api/admin/saved-views",
        { signal: controller.signal }
      );
      if (!isCurrent()) return;
      // The API returns at most 200 navigation preferences (shared or mine).
      // Preserve the ceiling defensively; never broaden a private row's scope.
      setTeamLibrary({
        status: "loaded",
        views: next.views
          .filter(
            row =>
              row.ownerOperatorId === identity.operatorId ||
              (row.shared && identity.role !== "analyst")
          )
          .slice(0, 200),
      });
    } catch (error) {
      if (!isCurrent()) return;
      setTeamLibrary({
        status: "error",
        message:
          error instanceof Error
            ? error.message
            : "Team saved views could not be loaded.",
      });
    }
  }, [identityKey, identity.operatorId, identity.role, isLive]);

  React.useEffect(() => {
    mountedRef.current = true;
    void refreshTeamLibrary();
    return () => {
      mountedRef.current = false;
      libraryRequestRef.current += 1;
      loadRequestRef.current += 1;
      libraryAbortRef.current?.abort();
      mutationAbortRef.current?.abort();
    };
  }, [refreshTeamLibrary]);

  const viewIsAvailable = React.useCallback(
    (view: SavedView) =>
      canLoadSavedView(view, identity.role, policies, accessibleTables),
    [accessibleTables, identity.role, policies]
  );

  function loadDisabledReason(view: SavedView): string | null {
    if (!viewIsAvailable(view)) {
      return "Unavailable with the current role. Not loadable with your current role or table policy. A saved scope never grants source access.";
    }
    if (isLive && sourceAvailability) {
      if (
        sourceAvailability.schemaState === "idle" ||
        sourceAvailability.schemaState === "loading"
      ) {
        return "Checking live source readiness. Wait for the current source status check to finish before loading a saved view.";
      }
      if (
        sourceAvailability.schemaState !== "ready" ||
        sourceAvailability.source !== "live" ||
        !sourceAvailability.ready
      ) {
        return "Live source readiness is unavailable. Refresh source status and wait for a ready live connection before loading a saved view.";
      }
    }
    if (visiblePending || sourceAvailability?.loadPending) {
      return "A source load is pending. Wait for it to finish before loading another saved view.";
    }
    return null;
  }

  React.useEffect(() => {
    const next = stateFor(identityValueRef.current);
    if (identityRef.current !== identityKey) return;
    setStoredState(next);
    setNameDraft("");
    setDraftIdentityKey(identityKey);
    setRenamingId(null);
    setRenameDraft("");
    setNotice(null);
    setPendingLoad(null);
  }, [identityKey]);

  React.useEffect(() => {
    function refreshFromOtherTab(event: StorageEvent) {
      if (event.key !== null && event.key !== identityKey) return;
      if (!mountedRef.current || identityRef.current !== identityKey) return;
      setStoredState(stateFor(identityValueRef.current));
    }

    window.addEventListener("storage", refreshFromOtherTab);
    return () => window.removeEventListener("storage", refreshFromOtherTab);
  }, [identityKey]);

  function setScopedNotice(tone: IdentityNotice["tone"], message: string) {
    if (!mountedRef.current || identityRef.current !== identityKey) return;
    setNotice({ identityKey, tone, message });
  }

  function persist(nextViews: readonly SavedView[]): boolean {
    if (!mountedRef.current || identityRef.current !== identityKey)
      return false;
    const result = writeSavedViews(identity, nextViews);
    if (!result.ok) {
      setScopedNotice("error", result.error);
      return false;
    }
    setStoredState({ identityKey, views: result.views, storageError: null });
    return true;
  }

  function saveCurrent() {
    const result = createSavedView(createSavedViewId(), {
      name: visibleNameDraft,
      table: current.table,
      q: current.q,
      scope: current.scope,
      limit: current.limit,
    });
    if (!result.ok) {
      setScopedNotice("error", result.error);
      return;
    }
    if (!viewIsAvailable(result.value)) {
      setScopedNotice(
        "error",
        "This table is unavailable with your current role and cannot be saved as a loadable view."
      );
      return;
    }
    if (scopedState.views.length >= SAVED_VIEW_LIMITS.maxViews) {
      setScopedNotice(
        "error",
        `You can save at most ${SAVED_VIEW_LIMITS.maxViews} views for this mode, account, and role.`
      );
      return;
    }
    if (persist([...scopedState.views, result.value])) {
      setNameDraft("");
      draftRevisionRef.current += 1;
      setDraftIdentityKey(identityKey);
      setScopedNotice(
        "success",
        `Saved “${result.value.name}” locally, only in this browser. It was not shared with the team.`
      );
    }
  }

  async function shareCurrent() {
    if (!isLive || !mountedRef.current || mutationRef.current) return;
    const draft = createSavedView(createSavedViewId(), {
      name: visibleNameDraft,
      table: current.table,
      q: current.q,
      scope: current.scope,
      limit: current.limit,
    });
    if (!draft.ok) {
      setScopedNotice("error", draft.error);
      return;
    }
    if (!viewIsAvailable(draft.value)) {
      setScopedNotice(
        "error",
        "This table is unavailable with your current role and cannot be shared as a loadable view."
      );
      return;
    }
    const requestContextVersion = contextVersionRef.current;
    const requestDraftRevision = draftRevisionRef.current;
    const controller = new AbortController();
    mutationAbortRef.current = controller;
    mutationRef.current = { kind: "share" };
    setTeamMutation(mutationRef.current);
    try {
      const created = await api<SharedSavedViewRow>("/api/admin/saved-views", {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          "x-circles-admin": "1",
        },
        body: JSON.stringify({
          name: draft.value.name,
          table: draft.value.table,
          q: draft.value.q,
          scope: draft.value.scope,
          limit: draft.value.limit,
          shared: true,
        }),
      });
      if (!mountedRef.current || controller.signal.aborted) return;
      if (contextVersionRef.current === requestContextVersion) {
        if (draftRevisionRef.current === requestDraftRevision) {
          setNameDraft("");
          draftRevisionRef.current += 1;
        }
        setScopedNotice(
          "success",
          `Shared “${created.name}” with the team. Only view preferences were shared; record access is unchanged.`
        );
      }
      // Do not append a mutation response to a possibly stale list. Request the
      // authorized library again, with loading/error/retry independent of save.
      await refreshTeamLibrary();
    } catch (error) {
      if (
        mountedRef.current &&
        !controller.signal.aborted &&
        contextVersionRef.current === requestContextVersion
      ) {
        setScopedNotice(
          "error",
          error instanceof Error
            ? error.message
            : "The view could not be shared."
        );
      }
    } finally {
      if (mountedRef.current && !controller.signal.aborted) {
        mutationRef.current = null;
        setTeamMutation(null);
      }
    }
  }

  async function removeServerView(row: SharedSavedViewRow) {
    if (
      !isLive ||
      !mountedRef.current ||
      mutationRef.current ||
      row.ownerOperatorId !== identity.operatorId
    ) {
      return;
    }
    const controller = new AbortController();
    mutationAbortRef.current = controller;
    mutationRef.current = { kind: "delete", id: row.id };
    setTeamMutation(mutationRef.current);
    try {
      await api<{ ok: true }>("/api/admin/saved-views/delete", {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          "x-circles-admin": "1",
        },
        body: JSON.stringify({ id: row.id }),
      });
      if (!mountedRef.current || controller.signal.aborted) return;
      setScopedNotice(
        "success",
        row.shared
          ? `Deleted team-shared view “${row.name}”. Browser-local copies and source records are unchanged.`
          : `Deleted account-only server view “${row.name}”. Browser-local copies and source records are unchanged.`
      );
      await refreshTeamLibrary();
    } catch (error) {
      if (mountedRef.current && !controller.signal.aborted) {
        setScopedNotice(
          "error",
          error instanceof Error
            ? error.message
            : "The view could not be deleted."
        );
      }
    } finally {
      if (mountedRef.current && !controller.signal.aborted) {
        mutationRef.current = null;
        setTeamMutation(null);
      }
    }
  }

  function beginRename(view: SavedView) {
    setRenamingId(view.id);
    setRenameDraft(view.name);
    setNotice(null);
  }

  function beginServerRename(row: SharedSavedViewRow) {
    setRenamingId(row.id);
    setRenameDraft(row.name);
    setNotice(null);
  }

  function rename(view: SavedView) {
    const result = createSavedView(view.id, { ...view, name: renameDraft });
    if (!result.ok) {
      setScopedNotice("error", result.error);
      return;
    }
    if (
      persist(
        scopedState.views.map(item =>
          item.id === view.id ? result.value : item
        )
      )
    ) {
      setRenamingId(null);
      setRenameDraft("");
      setScopedNotice(
        "success",
        `Renamed browser-local view to “${result.value.name}”. Team-shared views are unchanged.`
      );
    }
  }

  async function renameServerView(row: SharedSavedViewRow) {
    if (
      !isLive ||
      !mountedRef.current ||
      mutationRef.current ||
      row.ownerOperatorId !== identity.operatorId
    ) {
      return;
    }
    const draft = createSavedView(row.id, {
      name: renameDraft,
      table: row.table,
      q: row.q,
      scope: row.scope,
      limit: row.limit,
    });
    if (!draft.ok) {
      setScopedNotice("error", draft.error);
      return;
    }
    const controller = new AbortController();
    mutationAbortRef.current = controller;
    mutationRef.current = { kind: "rename", id: row.id };
    setTeamMutation(mutationRef.current);
    try {
      const renamed = await api<SharedSavedViewRow>(
        "/api/admin/saved-views/rename",
        {
          method: "POST",
          signal: controller.signal,
          headers: {
            "Content-Type": "application/json",
            "x-circles-admin": "1",
          },
          body: JSON.stringify({ id: row.id, name: draft.value.name }),
        }
      );
      if (!mountedRef.current || controller.signal.aborted) return;
      setRenamingId(null);
      setRenameDraft("");
      setScopedNotice(
        "success",
        row.shared
          ? `Renamed team-shared view to “${renamed.name}”. Record access is unchanged.`
          : `Renamed account-only server view to “${renamed.name}”. Record access is unchanged.`
      );
      await refreshTeamLibrary();
    } catch (error) {
      if (mountedRef.current && !controller.signal.aborted) {
        setScopedNotice(
          "error",
          error instanceof Error
            ? error.message
            : "The view could not be renamed."
        );
      }
    } finally {
      if (mountedRef.current && !controller.signal.aborted) {
        mutationRef.current = null;
        setTeamMutation(null);
      }
    }
  }

  function remove(view: SavedView) {
    if (persist(scopedState.views.filter(item => item.id !== view.id))) {
      if (renamingId === view.id) {
        setRenamingId(null);
        setRenameDraft("");
      }
      setScopedNotice(
        "success",
        `Deleted browser-local view “${view.name}”. Team-shared views are unchanged.`
      );
    }
  }

  async function load(view: SavedView) {
    if (!mountedRef.current || visiblePending) return;
    const disabledReason = loadDisabledReason(view);
    if (disabledReason) {
      setScopedNotice("error", disabledReason);
      return;
    }
    const request = ++loadRequestRef.current;
    loadScopeRef.current = {
      targetKey: JSON.stringify([view.table, view.q, view.scope, view.limit]),
      invalidated: false,
    };
    setPendingLoad({ identityKey, id: view.id });
    setNotice(null);
    const isCurrent = () =>
      mountedRef.current &&
      identityRef.current === identityKey &&
      !loadScopeRef.current?.invalidated &&
      request === loadRequestRef.current;
    try {
      await onLoad(view);
      if (!isCurrent()) return;
      setScopedNotice(
        "success",
        `Loaded “${view.name}”. Pagination was reset by the data workspace.`
      );
    } catch (error) {
      if (!isCurrent()) return;
      setScopedNotice(
        "error",
        error instanceof Error
          ? error.message
          : "The saved view could not be loaded."
      );
    } finally {
      if (isCurrent()) setPendingLoad(null);
    }
  }

  function serverViewList(rows: SharedSavedViewRow[], label: string) {
    return (
      <ul className="saved-views-list" aria-label={label}>
        {rows.map(row => {
          // Rebuild only preferences: owner metadata is never sent to onLoad.
          const view: SavedView = {
            id: row.id,
            name: row.name,
            table: row.table,
            q: row.q,
            scope: row.scope,
            limit: row.limit,
          };
          const disabledReason = loadDisabledReason(view);
          const reasonId = `${loadReasonId}-shared-${row.id}`;
          const isLoading = visiblePending?.id === row.id;
          const owned = row.ownerOperatorId === identity.operatorId;
          const isDeleting =
            teamMutation?.kind === "delete" && teamMutation.id === row.id;
          const isRenaming = renamingId === row.id;
          const isRenamingPending =
            teamMutation?.kind === "rename" && teamMutation.id === row.id;
          return (
            <li className="saved-view-item" key={row.id}>
              <div>
                {isRenaming ? (
                  <label
                    className="field"
                    htmlFor={`saved-view-server-rename-${row.id}`}
                  >
                    <span className="sr-only">Rename {row.name}</span>
                    <input
                      id={`saved-view-server-rename-${row.id}`}
                      className="input"
                      aria-label={`Rename ${row.name}`}
                      value={renameDraft}
                      maxLength={SAVED_VIEW_LIMITS.maxNameCodePoints * 2}
                      onChange={event => setRenameDraft(event.target.value)}
                    />
                  </label>
                ) : (
                  <strong>{row.name}</strong>
                )}
                <p className="table-note">
                  {row.table} · {row.q ? "query saved" : "no query"} ·{" "}
                  {row.scope ? `scope ${row.scope}` : "no scope"} · {row.limit}{" "}
                  rows per page
                </p>
                <p className="table-note">
                  {row.shared ? "Team-shared" : "Account-only on the server"} ·{" "}
                  {owned ? "owned by you" : `shared by ${row.ownerName}`}
                </p>
                {disabledReason ? (
                  <p className="field-help" id={reasonId}>
                    {disabledReason}
                  </p>
                ) : null}
                {!owned ? (
                  <p className="field-help">
                    Only the owner can rename or delete this view.
                  </p>
                ) : null}
              </div>
              <div className="table-action">
                {owned && isRenaming ? (
                  <>
                    <button
                      className="btn btn-secondary"
                      type="button"
                      disabled={Boolean(teamMutation)}
                      onClick={() => void renameServerView(row)}
                    >
                      {isRenamingPending ? (
                        <LoaderCircle
                          className="spin"
                          size={15}
                          aria-hidden="true"
                        />
                      ) : null}
                      {isRenamingPending ? "Saving…" : "Save name"}
                    </button>
                    <button
                      className="btn btn-ghost"
                      type="button"
                      disabled={Boolean(teamMutation)}
                      onClick={() => {
                        setRenamingId(null);
                        setRenameDraft("");
                      }}
                    >
                      Cancel
                    </button>
                  </>
                ) : null}
                {owned && !isRenaming ? (
                  <>
                    <button
                      className="btn btn-ghost"
                      type="button"
                      disabled={Boolean(teamMutation)}
                      onClick={() => beginServerRename(row)}
                      aria-label={`Rename ${row.shared ? "team-shared" : "account-only"} view ${row.name}`}
                    >
                      <Pencil size={15} aria-hidden="true" /> Rename
                    </button>
                    <button
                      className="btn btn-ghost"
                      type="button"
                      disabled={Boolean(teamMutation)}
                      onClick={() => void removeServerView(row)}
                      aria-label={`Delete ${row.shared ? "team-shared" : "account-only"} view ${row.name}`}
                    >
                      {isDeleting ? (
                        <LoaderCircle
                          className="spin"
                          size={15}
                          aria-hidden="true"
                        />
                      ) : (
                        <Trash2 size={15} aria-hidden="true" />
                      )}
                      {isDeleting ? "Deleting…" : "Delete"}
                    </button>
                  </>
                ) : null}
                <button
                  className="btn btn-secondary"
                  type="button"
                  disabled={
                    Boolean(disabledReason) ||
                    Boolean(teamMutation) ||
                    isRenaming
                  }
                  aria-describedby={disabledReason ? reasonId : undefined}
                  onClick={() => void load(view)}
                >
                  {isLoading ? (
                    <LoaderCircle
                      className="spin"
                      size={16}
                      aria-hidden="true"
                    />
                  ) : null}
                  Load
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    );
  }

  const sharedRows =
    teamLibrary.status === "loaded"
      ? teamLibrary.views.filter(row => row.shared)
      : [];
  const accountRows =
    teamLibrary.status === "loaded"
      ? teamLibrary.views.filter(row => !row.shared)
      : [];

  return (
    <section
      className="panel saved-views-panel"
      aria-labelledby="saved-views-title"
    >
      <div className="panel-head">
        <div>
          <p className="eyebrow">VIEW PREFERENCES</p>
          <h2 id="saved-views-title">Saved views</h2>
          <p>
            Save a navigation shortcut, not source records. Loading any view
            rechecks your current role and exact source scope through the data
            workspace.
          </p>
        </div>
        <BookmarkPlus size={18} aria-hidden="true" />
      </div>

      <div className="saved-views-form">
        <label className="field" htmlFor="saved-view-name">
          <span className="field-label">Save current view</span>
          <input
            id="saved-view-name"
            className="input"
            aria-label="Save current view"
            aria-describedby="saved-view-name-help saved-view-scope-help"
            value={visibleNameDraft}
            maxLength={SAVED_VIEW_LIMITS.maxNameCodePoints * 2}
            onChange={event => {
              draftRevisionRef.current += 1;
              setDraftIdentityKey(identityKey);
              setNameDraft(event.target.value);
            }}
            placeholder="e.g. Open circle reports"
          />
          <span className="field-help" id="saved-view-name-help">
            Up to {SAVED_VIEW_LIMITS.maxNameCodePoints} code points.
            Browser-local limit: {SAVED_VIEW_LIMITS.maxViews} views per mode,
            account, and role.
          </span>
        </label>
        <button
          className="btn btn-secondary"
          type="button"
          onClick={saveCurrent}
          aria-describedby="saved-view-local-help"
        >
          <BookmarkPlus size={16} aria-hidden="true" /> Save current view
        </button>
        {isLive ? (
          <button
            className="btn btn-primary"
            type="button"
            disabled={Boolean(teamMutation) || !visibleNameDraft.trim()}
            aria-describedby="saved-view-team-help"
            onClick={() => void shareCurrent()}
          >
            {teamMutation?.kind === "share" ? (
              <LoaderCircle className="spin" size={16} aria-hidden="true" />
            ) : null}
            {teamMutation?.kind === "share"
              ? "Sharing…"
              : "Share with the team"}
          </button>
        ) : null}
      </div>
      <p className="field-help" id="saved-view-scope-help">
        Only the name, table, search query, scope ID, and page limit are saved.
        No source rows, notes, tokens, or account data are stored in
        browser-local preferences. Do not put private record details in a view
        name or query.
      </p>

      {scopedState.storageError ? (
        <p className="page-note page-note-error" role="alert">
          {scopedState.storageError}
        </p>
      ) : null}
      {visibleNotice ? (
        <p
          className={
            visibleNotice.tone === "error"
              ? "page-note page-note-error"
              : "page-note parity-success"
          }
          role={visibleNotice.tone === "error" ? "alert" : "status"}
        >
          {visibleNotice.message}
        </p>
      ) : null}

      <section aria-label="Browser-local saved views">
        <h3 className="saved-views-subhead">Browser-local views</h3>
        <p className="field-help" id="saved-view-local-help">
          Save current view keeps a personal preference only in this browser for
          the current {identity.mode} mode, operator, and role. It is not
          team-shared or synchronized to another browser.
        </p>
        {scopedState.views.length ? (
          <ul className="saved-views-list" aria-label="Saved local views">
            {scopedState.views.map(view => {
              const disabledReason = loadDisabledReason(view);
              const reasonId = `${loadReasonId}-local-${view.id}`;
              const isRenaming = renamingId === view.id;
              const isLoading = visiblePending?.id === view.id;
              return (
                <li className="saved-view-item" key={view.id}>
                  <div>
                    {isRenaming ? (
                      <label
                        className="field"
                        htmlFor={`saved-view-rename-${view.id}`}
                      >
                        <span className="sr-only">Rename {view.name}</span>
                        <input
                          id={`saved-view-rename-${view.id}`}
                          className="input"
                          aria-label={`Rename ${view.name}`}
                          value={renameDraft}
                          maxLength={SAVED_VIEW_LIMITS.maxNameCodePoints * 2}
                          onChange={event => setRenameDraft(event.target.value)}
                        />
                      </label>
                    ) : (
                      <strong>{view.name}</strong>
                    )}
                    <p className="table-note">
                      {view.table} · {view.q ? "query saved" : "no query"} ·{" "}
                      {view.scope ? "scope saved" : "no scope"} · {view.limit}{" "}
                      rows per page
                    </p>
                    {disabledReason ? (
                      <p className="table-note" id={reasonId}>
                        {disabledReason}
                      </p>
                    ) : null}
                  </div>
                  <div className="table-action">
                    {isRenaming ? (
                      <>
                        <button
                          className="btn btn-secondary"
                          type="button"
                          onClick={() => rename(view)}
                        >
                          Save name
                        </button>
                        <button
                          className="btn btn-ghost"
                          type="button"
                          onClick={() => {
                            setRenamingId(null);
                            setRenameDraft("");
                          }}
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <button
                        className="btn btn-ghost"
                        type="button"
                        onClick={() => beginRename(view)}
                        aria-label={`Rename ${view.name}`}
                      >
                        <Pencil size={15} aria-hidden="true" /> Rename
                      </button>
                    )}
                    <button
                      className="btn btn-ghost"
                      type="button"
                      onClick={() => remove(view)}
                      aria-label={`Delete ${view.name}`}
                    >
                      <Trash2 size={15} aria-hidden="true" /> Delete
                    </button>
                    <button
                      className="btn btn-primary"
                      type="button"
                      disabled={
                        Boolean(disabledReason) || Boolean(visiblePending)
                      }
                      aria-describedby={disabledReason ? reasonId : undefined}
                      onClick={() => void load(view)}
                    >
                      {isLoading ? (
                        <LoaderCircle
                          className="spin"
                          size={16}
                          aria-hidden="true"
                        />
                      ) : null}
                      Load
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="page-note">
            No local saved views for this mode, operator, and role.
          </p>
        )}
      </section>

      {isLive ? (
        <section aria-label="Team saved views" className="saved-views-team">
          <h3 className="saved-views-subhead">Team-shared views</h3>
          <p className="field-help" id="saved-view-team-help">
            Share with the team stores the view name, table, query, scope ID,
            and page limit on the admin server, with owner and update metadata.
            No source rows or notes are copied. Eligible operators can see these
            preferences, but sharing never grants record access or circle
            authority. Each load uses the viewer’s current permissions.
          </p>
          {identity.role === "analyst" ? (
            <p className="field-help">
              Your current analyst role can list only your own server views, not
              other operators’ team-shared preferences.
            </p>
          ) : null}
          <p className="field-help">
            Only the owner can delete a server view. Server-view renaming is not
            supported by the current API; browser-local Rename changes only the
            local copy. The server library returns at most 200 visible views.
          </p>
          <div aria-busy={teamLibrary.status === "loading"}>
            {teamLibrary.status === "loading" ? (
              <p className="page-note" role="status">
                <LoaderCircle className="spin" size={16} aria-hidden="true" />{" "}
                Loading team saved views…
              </p>
            ) : teamLibrary.status === "error" ? (
              <>
                <p className="page-note page-note-error" role="status">
                  Team saved views could not be loaded. {teamLibrary.message}
                </p>
                <button
                  className="btn btn-secondary"
                  type="button"
                  onClick={() => void refreshTeamLibrary()}
                >
                  Retry team saved views
                </button>
              </>
            ) : sharedRows.length ? (
              serverViewList(sharedRows, "Saved team-shared views")
            ) : (
              <p className="page-note">
                No team-shared views are available to this account and role.
              </p>
            )}
            {teamLibrary.status === "loaded" && accountRows.length ? (
              <section
                aria-label="Account-only server views"
                className="saved-views-team"
              >
                <h3 className="saved-views-subhead">
                  Account-only server views
                </h3>
                <p className="field-help">
                  These existing server preferences belong to your account and
                  are not shared with the team. They are separate from this
                  browser’s local views.
                </p>
                {serverViewList(accountRows, "Saved account-only server views")}
              </section>
            ) : null}
          </div>
        </section>
      ) : (
        <p className="page-note">
          Demo mode uses browser-local views only. Team sharing requires the
          live admin workspace; no team API is called in demo.
        </p>
      )}
    </section>
  );
}

export default SavedViewsPanel;
