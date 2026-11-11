import { useCallback, useEffect, useRef, useState } from "react";
import type { AdminAction, AdminRole, AdminSnapshot } from "@shared/admin";
import { settingsEqual } from "@shared/settings-concurrency";
import { toast } from "sonner";
import { applyDemoAction, createDemo } from "./demo";
import {
  authSignInPending,
  authLogoutHeaders,
  confirmLogoutIntentHeaders,
  beginBrowserAuthIntent,
  coordinateLogout,
  currentAuthGeneration,
} from "./auth-intent";

const STORAGE_KEY = "circles-admin-demo-v1";
const LEGACY_AUTH_STORAGE_KEY = "manus-cookie";
export const LOGOUT_REVOCATION_TIMEOUT_MS = 5_000;

export class AdminOperationError extends Error {
  constructor(
    public readonly code:
      | "canceled"
      | "write-unconfirmed"
      | "snapshot-unconfirmed"
      | "busy",
    message: string
  ) {
    super(message);
    this.name = "AdminOperationError";
  }
}

export class AdminRequestError extends Error {
  constructor(
    public readonly status: number,
    message: string
  ) {
    super(message);
    this.name = "AdminRequestError";
  }
}

function workspaceIdentity(snapshot: AdminSnapshot): string {
  return JSON.stringify([
    snapshot.actor.id,
    snapshot.actor.operatorId ?? "",
    snapshot.actor.openId ?? "",
    snapshot.actor.role,
    snapshot.connection.mode,
  ]);
}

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
      res.status,
      result.error || result.message || `Request failed (${res.status}).`
    );
  return result;
}

export function useAdmin() {
  const [data, setData] = useState<AdminSnapshot>(loadDemo);
  const current = useRef(data);
  current.current = data;
  const epoch = useRef(0);
  const pendingRequests = useRef(new Set<AbortController>());
  const pendingMutation = useRef<{
    epoch: number;
    controller: AbortController;
  } | null>(null);
  const pendingConnection = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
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
          const next = applyDemoAction(current.current, action);
          persist(next);
          toast.success("Saved to demo workspace");
          return next;
        } catch (error) {
          toast.error((error as Error).message);
          throw error;
        }
      }
      if (authSignInPending())
        throw new AdminOperationError(
          "busy",
          "Finish or cancel sign-in before saving an administrator action."
        );
      const activeEpoch = epoch.current;
      if (
        (pendingMutation.current?.epoch === activeEpoch &&
          !pendingMutation.current.controller.signal.aborted) ||
        (pendingConnection.current && !pendingConnection.current.signal.aborted)
      ) {
        throw new AdminOperationError(
          "busy",
          "Wait for the current administrator action or workspace refresh to finish before saving again."
        );
      }
      const activeIdentity = workspaceIdentity(current.current);
      const controller = beginRequest();
      const operation = { epoch: activeEpoch, controller };
      pendingMutation.current = operation;
      let writeAcknowledged = false;
      const assertCurrent = () => {
        if (
          activeEpoch !== epoch.current ||
          controller.signal.aborted ||
          activeIdentity !== workspaceIdentity(current.current)
        ) {
          throw new AdminOperationError(
            "canceled",
            writeAcknowledged
              ? "The action was acknowledged, but this workspace changed before confirmation. Refresh and review before saving again."
              : "The action was canceled or superseded. Its server outcome is unconfirmed; refresh and review before saving again."
          );
        }
      };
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
        writeAcknowledged = true;
        assertCurrent();
        const next = await api<AdminSnapshot>("/api/admin/snapshot", {
          signal: controller.signal,
        });
        assertCurrent();
        if (workspaceIdentity(next) !== activeIdentity) {
          current.current = next;
          setData(next);
          throw new AdminOperationError(
            "canceled",
            "Administrator authority changed during confirmation. Review the current workspace before saving again."
          );
        }
        current.current = next;
        setData(next);
        if (
          action.type === "settings.update" &&
          !settingsEqual(next.settings, {
            ...action.value,
            // Match live desired-value validation, not baseline validation.
            appName: action.value.appName.trim(),
            supportEmail: action.value.supportEmail.trim().toLowerCase(),
            description: action.value.description.trim(),
          })
        ) {
          throw new AdminOperationError(
            "snapshot-unconfirmed",
            "The action was acknowledged, but settings changed before confirmation. The latest workspace is loaded; review your preserved draft before saving again."
          );
        }
        toast.success("Administrator action recorded");
        return next;
      } catch (error) {
        // Cancellation never resolves as success, including late transports
        // that ignored AbortSignal. An acknowledged write is not rolled back.
        assertCurrent();
        if (error instanceof AdminOperationError) throw error;
        if (writeAcknowledged) {
          const unconfirmed = new AdminOperationError(
            "snapshot-unconfirmed",
            "The action was acknowledged, but the latest settings could not be confirmed. Refresh and review before saving again."
          );
          toast.error(unconfirmed.message);
          throw unconfirmed;
        }
        if (
          error instanceof AdminRequestError &&
          error.status >= 400 &&
          error.status < 500 &&
          error.status !== 408
        ) {
          toast.error(error.message);
          throw error;
        }
        const unconfirmed = new AdminOperationError(
          "write-unconfirmed",
          "The action outcome is unconfirmed. Refresh and review before saving again; do not automatically retry."
        );
        toast.error(unconfirmed.message);
        throw unconfirmed;
      } finally {
        finishRequest(controller);
        if (pendingMutation.current === operation)
          pendingMutation.current = null;
      }
    },
    [beginRequest, finishRequest]
  );

  const connectLive = useCallback(async () => {
    if (authSignInPending())
      throw new AdminOperationError(
        "busy",
        "Finish or cancel sign-in before refreshing the workspace."
      );
    if (
      pendingMutation.current?.epoch === epoch.current &&
      !pendingMutation.current.controller.signal.aborted
    ) {
      throw new AdminOperationError(
        "busy",
        "Wait for the current administrator action to finish before refreshing the workspace."
      );
    }
    const activeEpoch = ++epoch.current;
    const authGeneration = currentAuthGeneration();
    abortPendingRequests();
    const controller = beginRequest();
    pendingConnection.current = controller;
    setBusy(true);
    try {
      await api("/api/admin/session", { signal: controller.signal });
      const next = await api<AdminSnapshot>("/api/admin/snapshot", {
        signal: controller.signal,
      });
      if (
        activeEpoch === epoch.current &&
        authGeneration === currentAuthGeneration()
      ) {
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
      if (pendingConnection.current === controller)
        pendingConnection.current = null;
      if (activeEpoch === epoch.current) setBusy(false);
    }
  }, [abortPendingRequests, beginRequest, finishRequest]);

  const switchDemo = useCallback(() => {
    epoch.current++;
    abortPendingRequests();
    setBusy(false);
    const next = loadDemo();
    current.current = next;
    setData(next);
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
    const intentHeaders = authLogoutHeaders();
    const logoutEpoch = ++epoch.current;
    abortPendingRequests();
    setBusy(false);
    clearLocalAdminWorkspace();
    const next = createDemo();
    current.current = next;
    setData(next);

    const controller = new AbortController();
    let deadline!: (reason: unknown) => void;
    const deadlinePromise = new Promise<never>((_, reject) => {
      deadline = reject;
    });
    const timeout = window.setTimeout(() => {
      controller.abort();
      deadline(new Error("Revocation deadline exceeded"));
    }, LOGOUT_REVOCATION_TIMEOUT_MS);
    let revocationConfirmed = true;
    try {
      const transport = api("/api/admin/logout", {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          "x-circles-admin": "1",
          ...intentHeaders,
        },
        body: "{}",
      });
      coordinateLogout(transport);
      await Promise.race([transport, deadlinePromise]);
      confirmLogoutIntentHeaders(intentHeaders);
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

  const beginSignIn = useCallback(async () => {
    if (pendingMutation.current || pendingConnection.current)
      throw new AdminOperationError(
        "busy",
        "Wait for the administrator action or workspace refresh before signing in."
      );
    return beginBrowserAuthIntent();
  }, []);

  return {
    data,
    onAction,
    status,
    busy,
    connectLive,
    switchDemo,
    resetDemo,
    setDemoRole,
    refresh,
    logout,
    beginSignIn,
  };
}
