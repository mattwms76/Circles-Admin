// Author: Grok
import { useCallback, useEffect, useRef, useState } from "react";
import type { AdminAction, AdminRole, AdminSnapshot } from "@shared/admin";
import { toast } from "sonner";
import { setStepUpToken, stepUpHeaders } from "./step-up";
import { STEP_UP_MESSAGES } from "@shared/const";
import { applyDemoAction, createDemo, purgeDemoHolds } from "./demo";

import { cancelNativeStepUp } from "./native-step-up";
import {
  adminRequestErrorMessage,
  adminSessionEpoch,
  advanceAdminSessionEpoch,
  notifyAdminSessionLoss,
  onAdminSessionExpired,
} from "./session-loss";
export { onAdminSessionExpired } from "./session-loss";

import { isAdminSnapshotShape, SNAPSHOT_SHAPE_MESSAGE } from "./snapshot-shape";

const STORAGE_KEY = "circles-admin-demo-v1";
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
    const raw = storage?.getItem(STORAGE_KEY) ?? null;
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
        // Saved demos predate or outlive holds: start missing holds and run
        // the demo purge so expired holds read as permanently deleted.
        return purgeDemoHolds(value);
    }
  } catch {
    /* Use fresh isolated sample data when browser storage is unavailable. */
  }
  return createDemo();
}

function clearLocalAdminWorkspace() {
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

/** Carries the HTTP status so callers can react to auth loss rather than parse strings. */
export class AdminApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "AdminApiError";
    this.status = status;
  }
}

export async function api<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const requestEpoch = adminSessionEpoch();
  const res = await fetch(path, {
    ...options,
    credentials: "include",
    headers: options.headers,
  });
  const result: unknown = await res
    .json()
    .catch(() => ({ error: "The server returned an unreadable response." }));
  if (!res.ok) {
    const message = adminRequestErrorMessage(result, res.status);
    notifyAdminSessionLoss(path, res.status, message, requestEpoch);
    throw new AdminApiError(message, res.status);
  }
  return result as T;
}

export function useAdmin() {
  const [data, setData] = useState<AdminSnapshot>(loadDemo);
  const current = useRef(data);
  current.current = data;
  const epoch = useRef(0);
  // Observable affinity changes even when a new session has the same operator.
  // Never put provider identity, raw auth or the server fingerprint in a UI key.
  const [sessionEpoch, setSessionEpoch] = useState(0);
  const pendingRequests = useRef(new Set<AbortController>());
  const [busy, setBusy] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [pendingStepUp, setPendingStepUp] = useState<AdminAction | null>(null);
  // Mirror for the retry callback so a re-verification never replays a stale
  // action after the component re-rendered.
  const stepUpAction = useRef<AdminAction | null>(null);
  const requestIdRef = useRef<{ signature: string; requestId: string } | null>(
    null
  );
  const [status, setStatus] = useState<{
    configured: boolean;
    message: string;
    enforcementReady?: boolean;
  }>({ configured: false, message: "Checking live connection…" });

  const clearVerification = useCallback(() => {
    stepUpAction.current = null;
    setPendingStepUp(null);
    requestIdRef.current = null;
    cancelNativeStepUp();
  }, []);

  // One expired session clears the trusted workspace exactly once. Panels would
  // otherwise keep rendering stale live data indefinitely with no route back.
  useEffect(
    () =>
      onAdminSessionExpired(() => {
        epoch.current++;
        setSessionEpoch(epoch.current);
        for (const controller of pendingRequests.current) controller.abort();
        pendingRequests.current.clear();
        clearLocalAdminWorkspace();
        clearVerification();
        setStepUpToken(null);
        const next = createDemo();
        current.current = next;
        setData(next);
        setBusy(false);
        setSessionExpired(true);
      }),
    [clearVerification]
  );

  const clearSessionExpired = useCallback(() => setSessionExpired(false), []);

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
      advanceAdminSessionEpoch();
      abortPendingRequests();
    },
    [abortPendingRequests]
  );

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

  // A retry after a network error must replay the SAME request id, or the
  // server treats it as a new action and can apply it twice. The id is reused
  // while the payload is identical and regenerated once it changes.
  const requestIdFor = (action: AdminAction) => {
    const signature = JSON.stringify(action);
    if (requestIdRef.current?.signature !== signature)
      requestIdRef.current = {
        signature,
        requestId: crypto.randomUUID(),
      };
    return requestIdRef.current.requestId;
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
            "x-request-id": requestIdFor(action),
            ...stepUpHeaders(),
          },
          body: JSON.stringify(action),
        });
        const next = await api<AdminSnapshot>("/api/admin/snapshot", {
          signal: controller.signal,
        });
        if (!isAdminSnapshotShape(next))
          throw new Error(SNAPSHOT_SHAPE_MESSAGE);
        if (activeEpoch === epoch.current) {
          current.current = next;
          setData(next);
          requestIdRef.current = null;
          toast.success("Administrator action recorded");
        }
      } catch (error) {
        if (activeEpoch !== epoch.current || controller.signal.aborted) return;
        if (
          STEP_UP_MESSAGES.includes(
            (error as Error).message as (typeof STEP_UP_MESSAGES)[number]
          )
        ) {
          // The server demands fresh re-verification for this sensitive
          // action. Keep it pending: the re-verification dialog retries it
          // with a newly captured provider token. Nothing is persisted.
          stepUpAction.current = action;
          setPendingStepUp(action);
          toast.warning(
            "Re-verification required. Sign in again to confirm this action."
          );
        } else {
          toast.error((error as Error).message);
        }
        throw error;
      } finally {
        finishRequest(controller);
      }
    },
    [beginRequest, finishRequest]
  );

  const dismissStepUp = useCallback(() => {
    stepUpAction.current = null;
    setPendingStepUp(null);
  }, []);

  const retryStepUp = useCallback(
    async (freshToken: string) => {
      const action = stepUpAction.current;
      if (!action) return;
      stepUpAction.current = null;
      setPendingStepUp(null);
      setStepUpToken(freshToken);
      await onAction(action);
    },
    [onAction]
  );

  const connectLive = useCallback(async () => {
    const activeEpoch = ++epoch.current;
    setSessionEpoch(activeEpoch);
    advanceAdminSessionEpoch();
    clearVerification();
    abortPendingRequests();
    const controller = beginRequest();
    setBusy(true);
    try {
      await api("/api/admin/session", { signal: controller.signal });
      const next = await api<AdminSnapshot>("/api/admin/snapshot", {
        signal: controller.signal,
      });
      if (!isAdminSnapshotShape(next)) throw new Error(SNAPSHOT_SHAPE_MESSAGE);
      if (activeEpoch === epoch.current) {
        current.current = next;
        setData(next);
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
  }, [abortPendingRequests, beginRequest, clearVerification, finishRequest]);

  const switchDemo = useCallback(() => {
    epoch.current++;
    setSessionEpoch(epoch.current);
    advanceAdminSessionEpoch();
    clearVerification();
    setStepUpToken(null);
    abortPendingRequests();
    setBusy(false);
    const next = loadDemo();
    current.current = next;
    setData(next);
  }, [abortPendingRequests, clearVerification]);

  const resetDemo = useCallback(() => {
    epoch.current++;
    setSessionEpoch(epoch.current);
    advanceAdminSessionEpoch();
    clearVerification();
    setStepUpToken(null);
    abortPendingRequests();
    persist(createDemo());
    toast.success("Sample workspace reset");
  }, [abortPendingRequests, clearVerification]);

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
    setSessionEpoch(logoutEpoch);
    advanceAdminSessionEpoch();
    clearVerification();
    abortPendingRequests();
    setBusy(false);
    clearLocalAdminWorkspace();
    setStepUpToken(null);
    const next = createDemo();
    current.current = next;
    setData(next);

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
  }, [abortPendingRequests, clearVerification]);

  // Optional for compatible shell consumers; no loader can bind while reconnecting.
  const metricsAffinity: { retainedMetricsAccountKey?: string } = {
    retainedMetricsAccountKey:
      data.connection.mode === "live" && !busy
        ? JSON.stringify([
            data.actor.id,
            data.actor.operatorId ?? data.actor.id,
            data.actor.role,
            sessionEpoch,
          ])
        : undefined,
  };

  return {
    ...metricsAffinity,
    data,
    onAction,
    status,
    busy,
    sessionExpired,
    clearSessionExpired,
    connectLive,
    switchDemo,
    resetDemo,
    setDemoRole,
    refresh,
    logout,
    pendingStepUp,
    dismissStepUp,
    retryStepUp,
  };
}
