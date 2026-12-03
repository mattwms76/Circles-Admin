import { useSyncExternalStore } from "react";
import { setStepUpToken } from "./step-up";

/**
 * Re-verification for native source operations.
 *
 * A native request that the server refuses for a missing or stale provider
 * token is not thrown away. The caller hands over a retry closure and waits;
 * the shared re-verification dialog calls `completeNativeStepUp` with a fresh
 * token, which runs the same request again and settles the caller's promise.
 * Dismissing the dialog rejects the promise, so nothing is sent and nothing is
 * changed.
 *
 * Kept in a module-level store rather than in a hook: the dialog lives in the
 * app shell and the request lives in the data workspace, and neither owns the
 * other. The token is held in memory only, exactly as the action flow does.
 */
type Waiter<T> = {
  retry: (token: string) => Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: Error) => void;
};

let waiter: Waiter<unknown> | null = null;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of [...listeners]) listener();
}

export function awaitNativeStepUp<T>(
  retry: (token: string) => Promise<T>
): Promise<T> {
  // A newer refusal replaces an older one; the older caller is told it was superseded.
  if (waiter) {
    waiter.reject(
      new Error(
        "Re-verification was replaced by a newer request. Nothing was changed."
      )
    );
  }
  return new Promise<T>((resolve, reject) => {
    waiter = { retry, resolve, reject } as Waiter<unknown>;
    notify();
  });
}

export async function completeNativeStepUp(token: string): Promise<void> {
  const current = waiter;
  if (!current) return;
  waiter = null;
  notify();
  setStepUpToken(token);
  try {
    current.resolve(await current.retry(token));
  } catch (error) {
    current.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

export function cancelNativeStepUp(): void {
  const current = waiter;
  if (!current) return;
  waiter = null;
  current.reject(
    new Error("Re-verification was cancelled. Nothing was changed.")
  );
  notify();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** True while a native operation is waiting for fresh re-verification. */
export function useNativeStepUpPending(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => waiter !== null,
    () => false
  );
}
