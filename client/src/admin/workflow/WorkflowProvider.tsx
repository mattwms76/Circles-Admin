// Author: Grok
import * as React from "react";
import type { AdminRole, AdminSnapshot } from "@shared/admin";
import type { WatchlistTerm } from "@shared/workflow/watchlist";
import {
  DEFAULT_PREFERENCES,
  type OperatorPreferences,
} from "@shared/workflow/preferences";
import { createLiveWorkflowClient, type WorkflowClient } from "./client";
import { createDemoWorkflowClient } from "./demo-client";

export interface WorkflowContextValue {
  client: WorkflowClient;
  mode: "live" | "demo";
  role: AdminRole;
  actorName: string;
  /** The acting operator's id; the demo uses a fixed sample id. */
  actorId: string;
  preferences: OperatorPreferences;
  /** True once the operator's saved preferences have been read (or failed to). */
  preferencesReady: boolean;
  savePreferences: (patch: Partial<OperatorPreferences>) => Promise<void>;
  /** Active watchlist terms, for flagging content; empty when unavailable. */
  watchlist: WatchlistTerm[];
  reloadWatchlist: () => void;
}

const WorkflowContext = React.createContext<WorkflowContextValue | null>(null);

export function useWorkflow(): WorkflowContextValue {
  const value = React.useContext(WorkflowContext);
  if (!value)
    throw new Error("Workflow features must be rendered inside the provider");
  return value;
}

/** Null outside the provider, for components that also render in isolation. */
export function useOptionalWorkflow(): WorkflowContextValue | null {
  return React.useContext(WorkflowContext);
}

export interface Resource<T> {
  data: T | null;
  error: string;
  loading: boolean;
  reload: () => void;
}

/**
 * Loads one thing for a component and keeps it honest: a failure is shown as a
 * failure (never as an empty list), and a response for a previous identity or
 * input is dropped instead of landing on the wrong record.
 */
export function useResource<T>(
  load: (() => Promise<T>) | null,
  key: string
): Resource<T> {
  const [state, setState] = React.useState<{
    key: string;
    data: T | null;
    error: string;
    loading: boolean;
  }>({ key, data: null, error: "", loading: load !== null });
  const [tick, setTick] = React.useState(0);
  const loadRef = React.useRef(load);
  loadRef.current = load;

  React.useEffect(() => {
    const loader = loadRef.current;
    if (!loader) {
      setState({ key, data: null, error: "", loading: false });
      return;
    }
    let cancelled = false;
    setState(previous => ({
      key,
      data: previous.key === key ? previous.data : null,
      error: "",
      loading: true,
    }));
    loader().then(
      data => {
        if (!cancelled) setState({ key, data, error: "", loading: false });
      },
      cause => {
        if (cancelled) return;
        setState({
          key,
          data: null,
          error:
            cause instanceof Error && cause.message
              ? cause.message
              : "This could not be loaded.",
          loading: false,
        });
      }
    );
    return () => {
      cancelled = true;
    };
  }, [key, tick]);

  const current = state.key === key;
  return {
    data: current ? state.data : null,
    error: current ? state.error : "",
    loading: current ? state.loading : load !== null,
    reload: React.useCallback(() => setTick(value => value + 1), []),
  };
}

export function WorkflowProvider({
  data,
  children,
}: {
  data: AdminSnapshot;
  children: React.ReactNode;
}) {
  const mode = data.connection.mode;
  const dataRef = React.useRef(data);
  dataRef.current = data;

  const client = React.useMemo<WorkflowClient>(
    () =>
      mode === "live"
        ? createLiveWorkflowClient()
        : createDemoWorkflowClient({
            actor: () => ({
              operatorId: dataRef.current.actor.operatorId ?? "demo-operator",
              name: dataRef.current.actor.name,
              role: dataRef.current.actor.role,
            }),
            snapshot: () => dataRef.current,
          }),
    [mode]
  );

  const identity = `${mode}:${data.actor.operatorId ?? data.actor.id}:${data.actor.role}`;
  const [preferences, setPreferences] =
    React.useState<OperatorPreferences>(DEFAULT_PREFERENCES);
  const [preferencesReady, setPreferencesReady] = React.useState(false);
  const [watchlist, setWatchlist] = React.useState<WatchlistTerm[]>([]);
  const [watchlistTick, setWatchlistTick] = React.useState(0);

  React.useEffect(() => {
    let cancelled = false;
    setPreferencesReady(false);
    client.loadPreferences().then(
      loaded => {
        if (cancelled) return;
        setPreferences(loaded);
        setPreferencesReady(true);
      },
      () => {
        if (cancelled) return;
        setPreferences(DEFAULT_PREFERENCES);
        setPreferencesReady(true);
      }
    );
    return () => {
      cancelled = true;
    };
  }, [client, identity]);

  React.useEffect(() => {
    let cancelled = false;
    client.listWatchlist().then(
      terms => {
        if (!cancelled) setWatchlist(terms.filter(term => term.active));
      },
      () => {
        if (!cancelled) setWatchlist([]);
      }
    );
    return () => {
      cancelled = true;
    };
  }, [client, identity, watchlistTick]);

  React.useEffect(() => {
    document.documentElement.dataset.density = preferences.density;
    return () => {
      delete document.documentElement.dataset.density;
    };
  }, [preferences.density]);

  const savePreferences = React.useCallback(
    async (patch: Partial<OperatorPreferences>) => {
      const saved = await client.updatePreferences(patch);
      setPreferences(saved);
    },
    [client]
  );

  const value = React.useMemo<WorkflowContextValue>(
    () => ({
      client,
      mode,
      role: data.actor.role,
      actorName: data.actor.name,
      actorId: data.actor.operatorId ?? "demo-operator",
      preferences,
      preferencesReady,
      savePreferences,
      watchlist,
      reloadWatchlist: () => setWatchlistTick(tick => tick + 1),
    }),
    [
      client,
      mode,
      data.actor.role,
      data.actor.name,
      data.actor.operatorId,
      preferences,
      preferencesReady,
      savePreferences,
      watchlist,
    ]
  );

  return (
    <WorkflowContext.Provider value={value}>
      {children}
    </WorkflowContext.Provider>
  );
}
