// Author: Grok
import { useSyncExternalStore } from "react";
import { setStepUpToken } from "./step-up";

/**
 * Re-verification for native source operations.
 *
 * A native request that the server refuses for a missing or stale provider
 * token can wait for the shared dialog to retry it in the same owned context.
 * Dismissing the dialog rejects that pending retry. An optional owner signal
 * also revokes the waiter, including during completion; cancellation does not
 * roll back a request the server has already accepted.
 *
 * Kept in a module-level store because the dialog lives in the app shell and
 * the request lives in the data workspace. The token is held in memory only.
 */
type Waiter<T> = {
  retry: (token: string) => Promise<T>;
  signal?: AbortSignal;
  settled: boolean;
  resolve: (value: T) => void;
  reject: (reason: Error) => void;
};

let waiter: Waiter<unknown> | null = null;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of [...listeners]) listener();
}

function abortedStepUp() {
  const error = new Error(
    "Re-verification is no longer current. Cancellation does not undo an already accepted source action."
  );
  error.name = "AbortError";
  return error;
}

export function awaitNativeStepUp<T>(
  retry: (token: string) => Promise<T>,
  signal?: AbortSignal
): Promise<T> {
  // A stale refusal must not replace a different, still-current owner's waiter.
  if (signal?.aborted) return Promise.reject(abortedStepUp());

  return new Promise<T>((resolve, reject) => {
    const current: Waiter<unknown> = {
      retry,
      signal,
      settled: false,
      resolve: value => settle(() => resolve(value as T)),
      reject: reason => settle(() => reject(reason)),
    };
    const onAbort = () => settle(() => reject(abortedStepUp()), true);
    const settle = (finish: () => void, deferNotification = false) => {
      if (current.settled) return;
      current.settled = true;
      signal?.removeEventListener("abort", onAbort);
      finish();
      // A cancelled/replaced/completing owner cannot clear a newer waiter.
      if (waiter === current) {
        waiter = null;
        // Identity fencing may abort during a hook render. Revoke/reject now,
        // but do not synchronously update the shell's React subscription there.
        if (deferNotification) queueMicrotask(notify);
        else notify();
      }
    };

    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) {
      onAbort();
      return;
    }
    const previous = waiter;
    waiter = current;
    previous?.reject(
      new Error(
        "Re-verification was replaced by a newer request. Nothing was changed."
      )
    );
    notify();
  });
}

export async function completeNativeStepUp(token: string): Promise<void> {
  const current = waiter;
  if (!current) return;
  waiter = null;
  notify();
  try {
    // Store listeners can synchronously invalidate the owner when the dialog
    // closes, so check again after notification and before token storage.
    if (current.settled || current.signal?.aborted) {
      current.reject(abortedStepUp());
      return;
    }
    setStepUpToken(token);
    if (current.settled || current.signal?.aborted) {
      current.reject(abortedStepUp());
      return;
    }
    current.resolve(await current.retry(token));
  } catch (error) {
    current.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

export function cancelNativeStepUp(): void {
  const current = waiter;
  if (!current) return;
  current.reject(
    new Error("Re-verification was cancelled. Nothing was changed.")
  );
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
