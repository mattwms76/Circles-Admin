import { useCallback, useEffect, useRef, useState } from "react";
import { COOKIE_NAME } from "@shared/const";
import type { AdminAction, AdminRole, AdminSnapshot } from "@shared/admin";
import { toast } from "sonner";
import { applyDemoAction, createDemo } from "./demo";
const STORAGE_KEY = "circles-admin-demo-v1";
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
export function authHeaders(): Record<string, string> {
  try {
    const raw = sessionStorage.getItem("manus-cookie");
    const prefix = `${COOKIE_NAME}=`;
    const pair = raw?.split(";").find(s => s.trim().startsWith(prefix));
    const token = pair?.trim().slice(prefix.length);
    if (token) return { Authorization: `Bearer ${token}` };
  } catch {
    /* Normal cookie authentication remains available. */
  }
  return {};
}
export async function api<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const res = await fetch(path, {
    ...options,
    credentials: "include",
    headers: { ...authHeaders(), ...options.headers },
  });
  const result = await res
    .json()
    .catch(() => ({ error: "The server returned an unreadable response." }));
  if (!res.ok)
    throw new Error(
      result.error || result.message || `Request failed (${res.status}).`
    );
  return result;
}
export function useAdmin() {
  const [data, setData] = useState<AdminSnapshot>(loadDemo);
  const current = useRef(data);
  current.current = data;
  const epoch = useRef(0);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{
    configured: boolean;
    message: string;
    enforcementReady?: boolean;
  }>({ configured: false, message: "Checking live connection…" });
  useEffect(() => {
    void api<typeof status>("/api/admin/status")
      .then(setStatus)
      .catch(() =>
        setStatus({
          configured: false,
          message:
            "Live API is not available. The isolated demo remains available.",
        })
      );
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
  const onAction = useCallback(async (action: AdminAction) => {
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
    try {
      await api("/api/admin/action", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-circles-admin": "1",
          "x-request-id": crypto.randomUUID(),
        },
        body: JSON.stringify(action),
      });
      const next = await api<AdminSnapshot>("/api/admin/snapshot");
      if (activeEpoch === epoch.current) {
        current.current = next;
        setData(next);
        toast.success("Administrator action recorded");
      }
    } catch (error) {
      if (activeEpoch === epoch.current) toast.error((error as Error).message);
      throw error;
    }
  }, []);
  const connectLive = async () => {
    const activeEpoch = ++epoch.current;
    setBusy(true);
    try {
      await api("/api/admin/session");
      const next = await api<AdminSnapshot>("/api/admin/snapshot");
      if (activeEpoch === epoch.current) {
        current.current = next;
        setData(next);
        toast.success(
          next.source?.projection === "private-projection"
            ? "Connected to the control plane. Scoped source work remains in the Mobile data workspace."
            : "Connected to Circles"
        );
      }
    } finally {
      if (activeEpoch === epoch.current) setBusy(false);
    }
  };
  const switchDemo = () => {
    epoch.current++;
    setBusy(false);
    const next = loadDemo();
    current.current = next;
    setData(next);
  };
  const resetDemo = () => {
    epoch.current++;
    persist(createDemo());
    toast.success("Sample workspace reset");
  };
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
  const logout = async () => {
    let error: unknown;
    try {
      await api("/api/admin/logout", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-circles-admin": "1" },
        body: "{}",
      });
    } catch (e) {
      error = e;
    } finally {
      try {
        sessionStorage.removeItem("manus-cookie");
      } catch {}
      switchDemo();
    }
    if (error)
      toast.error(
        "Local session cleared, but server revocation could not be confirmed."
      );
    else toast.success("Signed out of live workspace");
  };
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
  };
}
