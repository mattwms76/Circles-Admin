// Author: Grok
import { STEP_UP_MESSAGES } from "@shared/const";

const sessionExpiredListeners = new Set<() => void>();
let sessionEpoch = 0;

/** Capture before a request so an old account's 401 cannot expire a new one. */
export function adminSessionEpoch(): number {
  return sessionEpoch;
}

/** Connection/account transitions invalidate outstanding request authority. */
export function advanceAdminSessionEpoch(): void {
  sessionEpoch++;
}

export function adminRequestErrorMessage(
  payload: unknown,
  status: number
): string {
  if (payload && typeof payload === "object") {
    if ("error" in payload && payload.error) return String(payload.error);
    if ("message" in payload && payload.message) return String(payload.message);
  }
  return `Request failed (${status}).`;
}

export function isAdminSessionLoss(
  path: string,
  status: number,
  message: string
): boolean {
  // Sign-in failures and fresh-verification refusals are deliberately not
  // session loss. Keep these exceptions identical for every request helper.
  return (
    status === 401 &&
    !path.startsWith("/api/admin/supabase/") &&
    !(STEP_UP_MESSAGES as readonly string[]).includes(message)
  );
}

/** One signal clears account-scoped state and lets the shell reopen sign-in. */
export function onAdminSessionExpired(listener: () => void): () => void {
  sessionExpiredListeners.add(listener);
  return () => {
    sessionExpiredListeners.delete(listener);
  };
}

export function notifyAdminSessionLoss(
  path: string,
  status: number,
  message: string,
  requestEpoch: number
): void {
  if (
    requestEpoch !== sessionEpoch ||
    !isAdminSessionLoss(path, status, message)
  ) {
    return;
  }
  // Invalidate synchronously, before React applies the account reset. Other
  // responses from the same old session cannot restore state or notify twice.
  advanceAdminSessionEpoch();
  for (const listener of [...sessionExpiredListeners]) listener();
}
