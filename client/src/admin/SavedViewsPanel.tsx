import * as React from "react";
import { BookmarkPlus, LoaderCircle, Pencil, Trash2 } from "lucide-react";
import type {
  MobileTable,
  SourceParityStatus,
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
 * A view another operator shared. It is a navigation hint, never authority: it
 * reaches `onLoad` through the same `canLoadSavedView` gate as a local view, so
 * it cannot widen what this operator can read. The author's role is display only.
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
  policies?: Readonly<Partial<Record<MobileTable, TablePolicy>>>;
  /** Optional current visible-table list supplied by the mounting workspace. */
  accessibleTables?: readonly MobileTable[];
  /**
   * Current source availability from the mounting workspace, not cached policy
   * authority. Standalone preference consumers may keep their own onLoad gate.
   * Demo restoration does not require live readiness.
   */
  sourceAvailability?: SavedViewSourceAvailability;
  /**
   * The parent applies a view, resets its pagination, and invokes its normal
   * server-backed data request. This component never treats a saved scope as
   * source authority.
   */
  onLoad: (view: SavedView) => void | Promise<void>;
}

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

export function SavedViewsPanel({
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
  // Update during render so an old async parent callback cannot report into a
  // newly selected account/mode/role before the reset effect has run.
  identityRef.current = identityKey;
  identityValueRef.current = identity;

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

  // Do not render a prior identity's local preferences or drafts for even one
  // render while React schedules the effect that loads the new storage key.
  const scopedState =
    storedState.identityKey === identityKey
      ? storedState
      : emptyState(identityKey);
  const visibleNameDraft = draftIdentityKey === identityKey ? nameDraft : "";
  const visibleNotice = notice?.identityKey === identityKey ? notice : null;
  const visiblePending =
    pendingLoad?.identityKey === identityKey ? pendingLoad : null;

  const [sharedViews, setSharedViews] = React.useState<SharedSavedViewRow[]>(
    []
  );
  const [sharedError, setSharedError] = React.useState("");
  const [sharing, setSharing] = React.useState(false);
  const isLive = identity.mode === "live";

  React.useEffect(() => {
    if (!isLive) {
      setSharedViews([]);
      setSharedError("");
      return;
    }
    let cancelled = false;
    void api<{ views: SharedSavedViewRow[] }>("/api/admin/saved-views")
      .then(next => {
        if (!cancelled) setSharedViews(next.views);
      })
      .catch(error => {
        if (!cancelled)
          setSharedError(
            error instanceof Error
              ? error.message
              : "Team saved views could not be loaded."
          );
      });
    return () => {
      cancelled = true;
    };
  }, [isLive, identity.operatorId, identity.role]);

  const viewIsAvailable = React.useCallback(
    (view: SavedView) =>
      canLoadSavedView(view, identity.role, policies, accessibleTables),
    [accessibleTables, identity.role, policies]
  );

  function loadDisabledReason(view: SavedView): string | null {
    if (!viewIsAvailable(view)) {
      return "Unavailable with the current role. A saved scope never grants source access.";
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
      if (identityRef.current !== identityKey) return;
      const next = stateFor(identityValueRef.current);
      if (identityRef.current !== identityKey) return;
      setStoredState(next);
    }

    window.addEventListener("storage", refreshFromOtherTab);
    return () => window.removeEventListener("storage", refreshFromOtherTab);
  }, [identityKey]);

  function setScopedNotice(tone: IdentityNotice["tone"], message: string) {
    if (identityRef.current !== identityKey) return;
    setNotice({ identityKey, tone, message });
  }

  function persist(nextViews: readonly SavedView[]): boolean {
    const result = writeSavedViews(identity, nextViews);
    if (identityRef.current !== identityKey) return false;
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
      setDraftIdentityKey(identityKey);
      setScopedNotice("success", `Saved “${result.value.name}” locally.`);
    }
  }

  /**
   * Saves the current explorer state for every operator, not just this browser.
   * The view is a navigation hint: another operator loading it still goes
   * through canLoadSavedView for *their* role and the current source policies.
   */
  async function shareCurrent() {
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
    setSharing(true);
    try {
      const created = await api<SharedSavedViewRow>("/api/admin/saved-views", {
        method: "POST",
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
      setSharedViews(previous => [created, ...previous]);
      setNameDraft("");
      setScopedNotice("success", `Shared “${created.name}” with the team.`);
    } catch (error) {
      setScopedNotice(
        "error",
        error instanceof Error ? error.message : "The view could not be shared."
      );
    } finally {
      setSharing(false);
    }
  }

  function beginRename(view: SavedView) {
    setRenamingId(view.id);
    setRenameDraft(view.name);
    setNotice(null);
  }

  function rename(view: SavedView) {
    const result = createSavedView(view.id, {
      ...view,
      name: renameDraft,
    });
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
        `Renamed saved view to “${result.value.name}”.`
      );
    }
  }

  function remove(view: SavedView) {
    if (persist(scopedState.views.filter(item => item.id !== view.id))) {
      if (renamingId === view.id) {
        setRenamingId(null);
        setRenameDraft("");
      }
      setScopedNotice("success", `Deleted saved view “${view.name}”.`);
    }
  }

  async function load(view: SavedView) {
    const disabledReason = loadDisabledReason(view);
    if (disabledReason) {
      setScopedNotice("error", disabledReason);
      return;
    }

    const requestIdentity = identityKey;
    setPendingLoad({ identityKey: requestIdentity, id: view.id });
    setNotice(null);
    try {
      await onLoad(view);
      if (identityRef.current !== requestIdentity) return;
      setScopedNotice(
        "success",
        `Loaded “${view.name}”. Pagination was reset by the data workspace.`
      );
    } catch (error) {
      if (identityRef.current !== requestIdentity) return;
      setScopedNotice(
        "error",
        error instanceof Error
          ? error.message
          : "The saved view could not be loaded."
      );
    } finally {
      if (identityRef.current === requestIdentity) setPendingLoad(null);
    }
  }

  return (
    <section
      className="panel saved-views-panel"
      aria-labelledby="saved-views-title"
    >
      <div className="panel-head">
        <div>
          <p className="eyebrow">BROWSER-LOCAL PREFERENCES</p>
          <h2 id="saved-views-title">Saved views</h2>
          <p>
            Saved only in this browser for the current mode, operator, and role.
            No source rows, notes, tokens, or account data are stored.
          </p>
        </div>
        <BookmarkPlus size={18} aria-hidden="true" />
      </div>

      <div className="saved-views-save-form">
        <label className="field" htmlFor="saved-view-name">
          <span className="field-label">Save current view</span>
          <input
            id="saved-view-name"
            className="input"
            aria-label="Save current view"
            value={visibleNameDraft}
            maxLength={SAVED_VIEW_LIMITS.maxNameCodePoints * 2}
            onChange={event => {
              setDraftIdentityKey(identityKey);
              setNameDraft(event.target.value);
            }}
            placeholder="e.g. Open circle reports"
          />
          <span className="field-help">
            Up to {SAVED_VIEW_LIMITS.maxNameCodePoints} code points; maximum{" "}
            {SAVED_VIEW_LIMITS.maxViews} saved views in this scoped browser
            preference.
          </span>
        </label>
        <button
          className="btn btn-secondary"
          type="button"
          onClick={saveCurrent}
        >
          <BookmarkPlus size={16} /> Save current view
        </button>
        {isLive ? (
          <button
            className="btn btn-primary"
            type="button"
            disabled={sharing || !visibleNameDraft.trim()}
            onClick={() => void shareCurrent()}
          >
            {sharing ? <LoaderCircle className="spin" size={16} /> : null}
            Share with the team
          </button>
        ) : null}
      </div>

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
                    rows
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
                      <Pencil size={15} /> Rename
                    </button>
                  )}
                  <button
                    className="btn btn-ghost"
                    type="button"
                    onClick={() => remove(view)}
                    aria-label={`Delete ${view.name}`}
                  >
                    <Trash2 size={15} /> Delete
                  </button>
                  <button
                    className="btn btn-primary"
                    type="button"
                    disabled={Boolean(disabledReason)}
                    aria-describedby={disabledReason ? reasonId : undefined}
                    onClick={() => void load(view)}
                  >
                    {isLoading ? (
                      <LoaderCircle className="spin" size={16} />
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

      {isLive ? (
        <section aria-label="Team saved views" className="saved-views-team">
          <h3 className="saved-views-subhead">Shared with the team</h3>
          {sharedError ? (
            // A failed team-list fetch is a secondary status, not an alert: it
            // must not interrupt the operator or collide with the panel's own
            // save/load error announcements.
            <p className="page-note page-note-error" role="status">
              {sharedError}
            </p>
          ) : null}
          {sharedViews.length ? (
            <ul className="saved-views-list">
              {sharedViews.map(row => {
                // Every row goes through the same per-role gate as a local
                // view: a shared view never grants access on its own.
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
                return (
                  <li key={row.id}>
                    <div>
                      <strong>{row.name}</strong>
                      <span className="muted">
                        {" "}
                        {row.table}
                        {row.scope ? ` · scope ${row.scope}` : ""} · shared by{" "}
                        {row.ownerName}
                      </span>
                      {disabledReason ? (
                        <span className="field-help" id={reasonId}>
                          {disabledReason}
                        </span>
                      ) : null}
                    </div>
                    <button
                      className="btn btn-secondary"
                      type="button"
                      disabled={Boolean(disabledReason)}
                      aria-describedby={disabledReason ? reasonId : undefined}
                      onClick={() => void load(view)}
                    >
                      {isLoading ? (
                        <LoaderCircle className="spin" size={16} />
                      ) : null}
                      Load
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : !sharedError ? (
            <p className="page-note">No operator has shared a view yet.</p>
          ) : null}
        </section>
      ) : null}
    </section>
  );
}

export default SavedViewsPanel;
