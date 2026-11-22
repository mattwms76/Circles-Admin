import { useCallback, useEffect, useRef, useState } from "react";
import type { AdminAction, AdminRole, AdminSnapshot } from "@shared/admin";
import { toast } from "sonner";
import { applyDemoAction, createDemo } from "./demo";
import { requestErrorMessage } from "./request-errors";

/**
 * Request failure that keeps the HTTP status so surfacing code can translate
 * specific codes (e.g. 409 conflicts) into actionable operator guidance.
 */
export class AdminRequestError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "AdminRequestError";
    this.status = status;
  }
}

const STORAGE_KEY = "circles-admin-demo-v1";
const LEGACY_AUTH_STORAGE_KEY = "manus-cookie";
export const LOGOUT_REVOCATION_TIMEOUT_MS = 5_000;

function demoStorage(): Storage | null {
  try {
    return sessionStorage;
  } catch {
    return null;
  }
}

function loadDemo(): AdminSnapshot {
  try {
    const storage = demoStorage();
    const raw =
      storage?.getItem(STORAGE_KEY) ?? localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const value = JSON.parse(raw);
      if (
        value.connection?.mode === "demo" &&
        value.actor?.id === "demo-operator" &&
        [
          "users",
          "circles",
          "posts",
          "reports",
          "streams",
          "team",
          "audit",
          "analytics",
        ].every(key => Array.isArray(value[key])) &&
        value.settings &&
        value.totals
      )
        return value;
    }
  } catch {
    /* Use fresh isolated sample data when browser storage is unavailable. */
  }
  return createDemo();
}

function removeLegacyAuthStorage() {
  try {
    sessionStorage.removeItem(LEGACY_AUTH_STORAGE_KEY);
  } catch {
    /* Cookie authentication remains available when browser storage is blocked. */
  }
}

function clearLocalAdminWorkspace() {
  removeLegacyAuthStorage();
  try {
    demoStorage()?.removeItem(STORAGE_KEY);
  } catch {
    /* Clearing live UI does not depend on writable demo storage. */
  }
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* A fresh in-memory demo remains available when browser storage is blocked. */
  }
}

/**
 * Retained for compatibility with data-workspace callers. Privileged requests
 * are authorized by the HttpOnly application cookie, never browser storage.
 */
export function authHeaders(): Record<string, string> {
  return {};
}

export async function api<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const res = await fetch(path, {
    ...options,
    credentials: "include",
    headers: options.headers,
  });
  const result = await res
    .json()
    .catch(() => ({ error: "The server returned an unreadable response." }));
  if (!res.ok)
    throw new AdminRequestError(
      result.error || result.message || `Request failed (${res.status}).`,
      res.status
    );
  return result;
}

export function useAdmin() {
  const [data, setData] = useState<AdminSnapshot>(loadDemo);
  const current = useRef(data);
  current.current = data;
  const epoch = useRef(0);
  const pendingRequests = useRef(new Set<AbortController>());
  const [busy, setBusy] = useState(false);
  const [snapshotAt, setSnapshotAt] = useState<number | null>(null);
  const [snapshotRefreshError, setSnapshotRefreshError] = useState("");
  const [status, setStatus] = useState<{
    configured: boolean;
    message: string;
    enforcementReady?: boolean;
  }>({ configured: false, message: "Checking live connection…" });

  const beginRequest = useCallback(() => {
    const controller = new AbortController();
    pendingRequests.current.add(controller);
    return controller;
  }, []);

  const finishRequest = useCallback((controller: AbortController) => {
    pendingRequests.current.delete(controller);
  }, []);

  const abortPendingRequests = useCallback(() => {
    for (const controller of pendingRequests.current) controller.abort();
    pendingRequests.current.clear();
  }, []);

  useEffect(() => {
    // Remove the retired Preview compatibility marker before any admin traffic.
    removeLegacyAuthStorage();
    const controller = beginRequest();
    void api<typeof status>("/api/admin/status", { signal: controller.signal })
      .then(next => {
        if (!controller.signal.aborted) setStatus(next);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setStatus({
            configured: false,
            message:
              "Live API is not available. The isolated demo remains available.",
          });
      })
      .finally(() => finishRequest(controller));
    return () => {
      controller.abort();
      finishRequest(controller);
    };
  }, [beginRequest, finishRequest]);

  useEffect(
    () => () => {
      epoch.current++;
      abortPendingRequests();
    },
    [abortPendingRequests]
  );

  const applySnapshot = useCallback((next: AdminSnapshot) => {
    current.current = next;
    setData(next);
    setSnapshotAt(Date.now());
    setSnapshotRefreshError("");
  }, []);

  const persist = (next: AdminSnapshot) => {
    current.current = next;
    setData(next);
    try {
      const storage = demoStorage();
      if (!storage) throw new Error("Demo storage is unavailable");
      storage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      toast.warning(
        "Browser storage is unavailable. Demo changes last until this page closes."
      );
    }
  };

  const onAction = useCallback(
    async (action: AdminAction) => {
      if (current.current.connection.mode === "demo") {
        try {
          persist(applyDemoAction(current.current, action));
          toast.success("Saved to demo workspace");
        } catch (error) {
          toast.error((error as Error).message);
          throw error;
        }
        return;
      }
      const activeEpoch = epoch.current;
      const controller = beginRequest();
      try {
        await api("/api/admin/action", {
          method: "POST",
          signal: controller.signal,
          headers: {
            "Content-Type": "application/json",
            "x-circles-admin": "1",
            "x-request-id": crypto.randomUUID(),
          },
          body: JSON.stringify(action),
        });
      } catch (error) {
        if (activeEpoch !== epoch.current || controller.signal.aborted) return;
        toast.error(
          requestErrorMessage(
            error,
            "The operation could not be completed. Please try again."
          )
        );
        throw error;
      } finally {
        finishRequest(controller);
      }
      // The action phase and the snapshot phase fail for different reasons:
      // an applied action must never be reported as a failed one, and a stale
      // view must be recoverable without re-sending the action.
      const snapshotController = beginRequest();
      try {
        const next = await api<AdminSnapshot>("/api/admin/snapshot", {
          signal: snapshotController.signal,
        });
        if (activeEpoch === epoch.current) {
          applySnapshot(next);
          toast.success("Administrator action recorded");
        }
      } catch (error) {
        if (activeEpoch !== epoch.current || snapshotController.signal.aborted)
          return;
        const message =
          "Action applied, but the view could not be refreshed. Retry the refresh.";
        setSnapshotRefreshError(message);
        toast.warning(message);
      } finally {
        finishRequest(snapshotController);
      }
    },
    [applySnapshot, beginRequest, finishRequest]
  );

  /** Re-fetch only the snapshot after an action applied but the view went stale. */
  const retrySnapshot = useCallback(async () => {
    if (current.current.connection.mode === "demo") {
      setSnapshotRefreshError("");
      return;
    }
    const activeEpoch = epoch.current;
    const controller = beginRequest();
    try {
      const next = await api<AdminSnapshot>("/api/admin/snapshot", {
        signal: controller.signal,
      });
      if (activeEpoch === epoch.current) {
        applySnapshot(next);
        toast.success("Workspace view refreshed");
      }
    } finally {
      finishRequest(controller);
    }
  }, [applySnapshot, beginRequest, finishRequest]);

  const connectLive = useCallback(async () => {
    const activeEpoch = ++epoch.current;
    abortPendingRequests();
    const controller = beginRequest();
    setBusy(true);
    try {
      await api("/api/admin/session", { signal: controller.signal });
      const next = await api<AdminSnapshot>("/api/admin/snapshot", {
        signal: controller.signal,
      });
      if (activeEpoch === epoch.current) {
        applySnapshot(next);
        toast.success(
          next.source?.projection === "private-projection"
            ? "Connected to the control plane. Scoped source work remains in the Mobile data workspace."
            : "Connected to Circles"
        );
      }
    } catch (error) {
      if (activeEpoch !== epoch.current || controller.signal.aborted) return;
      throw error;
    } finally {
      finishRequest(controller);
      if (activeEpoch === epoch.current) setBusy(false);
    }
  }, [abortPendingRequests, applySnapshot, beginRequest, finishRequest]);

  const switchDemo = useCallback(() => {
    epoch.current++;
    abortPendingRequests();
    setBusy(false);
    const next = loadDemo();
    current.current = next;
    setData(next);
    setSnapshotAt(null);
    setSnapshotRefreshError("");
  }, [abortPendingRequests]);

  const resetDemo = useCallback(() => {
    epoch.current++;
    abortPendingRequests();
    persist(createDemo());
    toast.success("Sample workspace reset");
  }, [abortPendingRequests]);

  const setDemoRole = (role: AdminRole) => {
    if (current.current.connection.mode === "demo")
      persist({
        ...current.current,
        actor: { ...current.current.actor, role },
      });
  };

  const refresh = async () => {
    if (current.current.connection.mode === "demo") {
      toast.success("Demo workspace is up to date");
      return;
    }
    await connectLive();
  };

  const logout = useCallback(async () => {
    const logoutEpoch = ++epoch.current;
    abortPendingRequests();
    setBusy(false);
    clearLocalAdminWorkspace();
    const next = createDemo();
    current.current = next;
    setData(next);
    setSnapshotAt(null);
    setSnapshotRefreshError("");

    const controller = new AbortController();
    const timeout = window.setTimeout(
      () => controller.abort(),
      LOGOUT_REVOCATION_TIMEOUT_MS
    );
    let revocationConfirmed = true;
    try {
      await api("/api/admin/logout", {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json", "x-circles-admin": "1" },
        body: "{}",
      });
    } catch {
      revocationConfirmed = false;
    } finally {
      window.clearTimeout(timeout);
    }

    // A later login owns the next epoch; an old logout cannot alter its UI.
    if (logoutEpoch !== epoch.current) return;
    if (revocationConfirmed) toast.success("Signed out of live workspace");
    else
      toast.error(
        "Local session cleared, but server revocation could not be confirmed."
      );
  }, [abortPendingRequests]);

  return {
    data,
    onAction,
    retrySnapshot,
    snapshotAt,
    snapshotRefreshError,
    status,
    busy,
    connectLive,
    switchDemo,
    resetDemo,
    setDemoRole,
    refresh,
    logout,
  };
}
