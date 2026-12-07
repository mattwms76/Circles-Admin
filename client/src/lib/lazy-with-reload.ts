// Author: Grok
import { lazy, type ComponentType } from "react";

const RELOAD_KEY = "circles-admin-chunk-reload";

/** True for the errors browsers raise when a code-split chunk cannot load. */
export function isChunkLoadError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /dynamically imported module|Importing a module script failed|error loading dynamically imported module|Loading chunk|ChunkLoadError/i.test(
    message
  );
}

/**
 * `React.lazy` that recovers from a stale deploy. When a chunk fails to load
 * (usually because a new release replaced the hashed file), the page reloads
 * once to pick up the new entry. A session flag stops reload loops; if the
 * reload does not help, the error propagates to the nearest boundary.
 */
export function lazyWithReload<T extends ComponentType<any>>(
  load: () => Promise<{ default: T }>
) {
  return lazy(async () => {
    try {
      const module = await load();
      safeSession()?.removeItem(RELOAD_KEY);
      return module;
    } catch (error) {
      const session = safeSession();
      if (isChunkLoadError(error) && session && !session.getItem(RELOAD_KEY)) {
        session.setItem(RELOAD_KEY, "1");
        window.location.reload();
        return new Promise<never>(() => {});
      }
      throw error;
    }
  });
}

function safeSession(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}
