import {
  AUTH_INTENT_HEADER,
  AUTH_INTENTS_HEADER,
  AUTH_INTENT_LIMIT,
  validAuthIntent,
} from "@shared/auth-intent";
import {
  OAUTH_STATE_COOKIE,
  LOCAL_OAUTH_STATE_COOKIE,
  encodeOAuthState,
} from "@shared/const";
export type BrowserAuthIntent = {
  id: string;
  generation: number;
  sharedEpoch: string;
};
let generation = 0;
const activeSignIns = new Set<string>();
export function authSignInPending(): boolean {
  return activeSignIns.size > 0;
}
export function completeBrowserAuthIntent(intent: BrowserAuthIntent): void {
  activeSignIns.delete(intent.id);
}
const STORAGE_KEY = "circles-admin-auth-intents-v1";
const EPOCH_KEY = `${STORAGE_KEY}-logout-epoch`;
let pendingLogout: Promise<unknown> | null = null;
function sharedAuthEpoch(): string {
  const value = localStorage.getItem(EPOCH_KEY);
  if (value === null) return "initial";
  if (!validAuthIntent(value))
    throw new Error(
      "Sign-in intention storage needs review before signing in."
    );
  return value;
}
function storedIntents(): string[] {
  const ids: string[] = [];
  for (let index = 0; index < localStorage.length; index++) {
    const key = localStorage.key(index);
    if (!key?.startsWith(`${STORAGE_KEY}:`)) continue;
    const id = key.slice(STORAGE_KEY.length + 1);
    if (!validAuthIntent(id) || ids.length >= AUTH_INTENT_LIMIT)
      throw new Error(
        "Sign-in intention storage needs review before signing in."
      );
    ids.push(id);
  }
  return ids;
}
export function confirmLogoutIntentHeaders(
  headers: Record<string, string>
): void {
  for (const id of (headers[AUTH_INTENTS_HEADER] ?? "").split(",")) {
    if (validAuthIntent(id)) {
      try {
        localStorage.removeItem(`${STORAGE_KEY}:${id}`);
      } catch {
        /* bounded fail-closed next attempt */
      }
    }
  }
}
export function currentAuthGeneration(): number {
  return generation;
}
export function authIntentCurrent(intent: BrowserAuthIntent): boolean {
  try {
    return (
      intent.generation === generation &&
      intent.sharedEpoch === sharedAuthEpoch()
    );
  } catch {
    return false;
  }
}
export function authLogoutHeaders(): Record<string, string> {
  generation++;
  activeSignIns.clear();
  try {
    // Publish before collecting IDs: a concurrent tab either registers before
    // this snapshot or observes the changed epoch and never dispatches issuance.
    localStorage.setItem(EPOCH_KEY, crypto.randomUUID());
    return { [AUTH_INTENTS_HEADER]: storedIntents().join(",") };
  } catch {
    return { [AUTH_INTENTS_HEADER]: "invalid-local-intention-storage" };
  }
}
export function coordinateLogout(work: Promise<unknown>): void {
  pendingLogout = work;
  void work
    .finally(() => {
      if (pendingLogout === work) pendingLogout = null;
    })
    .catch(() => undefined);
}
export async function beginBrowserAuthIntent(): Promise<BrowserAuthIntent> {
  // Never auto-retry or wait indefinitely on a transport that ignored abort.
  if (pendingLogout)
    throw new Error(
      "Wait for sign-out revocation to finish before signing in."
    );
  const sharedEpoch = sharedAuthEpoch();
  const ids = storedIntents();
  if (ids.length >= AUTH_INTENT_LIMIT)
    throw new Error(
      "Sign-in intention limit reached. Contact the operator before another attempt."
    );
  const intent = { id: crypto.randomUUID(), generation, sharedEpoch };
  // Non-credential random IDs survive reload and are shared between same-origin tabs.
  // Storage failure prevents dispatch: logout must be able to identify pending issuance.
  try {
    localStorage.setItem(`${STORAGE_KEY}:${intent.id}`, "pending");
    storedIntents();
    if (!authIntentCurrent(intent))
      throw new Error("Sign-in was canceled. Start a new attempt.");
  } catch (error) {
    // Never evict another pending ID to make room: only our undispatched record
    // may be removed after a cross-tab capacity/epoch interleaving.
    try {
      localStorage.removeItem(`${STORAGE_KEY}:${intent.id}`);
    } catch {
      /* subsequent admission remains fail-closed */
    }
    throw error;
  }
  activeSignIns.add(intent.id);
  let res: Response;
  try {
    res = await fetch("/api/auth/intent", {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        "x-circles-admin": "1",
        [AUTH_INTENT_HEADER]: intent.id,
      },
      body: "{}",
    });
  } catch (error) {
    activeSignIns.delete(intent.id);
    throw error;
  }
  if (!res.ok || !authIntentCurrent(intent)) {
    activeSignIns.delete(intent.id);
    throw new Error(
      "Sign-in was canceled or is unavailable. Start a new attempt."
    );
  }
  return intent;
}
export function authIntentHeaders(
  intent: BrowserAuthIntent
): Record<string, string> {
  if (!authIntentCurrent(intent))
    throw new Error("Sign-in was canceled. Start a new attempt.");
  return { [AUTH_INTENT_HEADER]: intent.id };
}
export function cancelBrowserAuthIntent(intent: BrowserAuthIntent): void {
  activeSignIns.delete(intent.id);
  void fetch("/api/auth/intent/cancel", {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      "x-circles-admin": "1",
      [AUTH_INTENT_HEADER]: intent.id,
    },
    body: "{}",
  }).catch(() => undefined);
}
/** Same reviewed Manus URL/app-ID policy, with nonce registered before navigation. */
export function startManusLogin(intent: BrowserAuthIntent): void {
  if (!authIntentCurrent(intent)) throw new Error("Sign-in was canceled.");
  const oauthPortalUrl = window.__MANUS_CONFIG__?.oauthPortalUrl;
  const appId = window.__MANUS_CONFIG__?.projectId;
  if (!oauthPortalUrl || !appId)
    throw new Error("Manus login is not configured");
  const redirectUri = `${window.location.origin}/api/oauth/callback`;
  const local = window.location.protocol === "http:";
  document.cookie = `${local ? LOCAL_OAUTH_STATE_COOKIE : OAUTH_STATE_COOKIE}=${intent.id}; Path=/; Max-Age=600; SameSite=${local ? "Lax" : "None; Secure"}`;
  const url = new URL(`${oauthPortalUrl}/app-auth`);
  url.searchParams.set("appId", appId);
  url.searchParams.set("redirectUri", redirectUri);
  url.searchParams.set(
    "state",
    encodeOAuthState({ redirectUri, nonce: intent.id })
  );
  url.searchParams.set("responseType", "code");
  window.location.href = url.toString();
}
