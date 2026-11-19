import {
  SAVED_VIEW_LIMITS,
  validateSavedView,
  type SavedView,
  type SavedViewIdentity,
} from "@shared/enhancements/saved-views";

const STORAGE_PREFIX = "circles-admin:saved-views:v1";

export interface SavedViewsRead {
  views: SavedView[];
  /** A safe local-storage or malformed-preference notice suitable for the UI. */
  error: string | null;
}

export type SavedViewsWrite =
  | { ok: true; views: SavedView[] }
  | { ok: false; error: string };

export function createSavedViewId(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }
  return `sv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`;
}

/**
 * Keys are account/mode/role scoped, while the JSON value contains only SavedView
 * fields. The encoded key is a namespace, not an authority signal.
 */
export function savedViewsStorageKey(identity: SavedViewIdentity): string {
  return `${STORAGE_PREFIX}:${encodeURIComponent(identity.mode)}:${encodeURIComponent(
    identity.operatorId
  )}:${encodeURIComponent(identity.role)}`;
}

function localStorageFor(storage?: Storage | null): Storage | null {
  if (storage !== undefined) return storage;
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * Removes every saved-views key from this browser (all operators/roles/modes).
 * Called on logout so a shared computer keeps no named filters or search terms
 * from the previous operator. Never throws: logout must not depend on storage.
 */
export function clearAllSavedViews(storage?: Storage | null): void {
  const target = localStorageFor(storage);
  if (!target) return;
  try {
    const keys: string[] = [];
    for (let index = 0; index < target.length; index += 1) {
      const key = target.key(index);
      if (key !== null && key.startsWith(`${STORAGE_PREFIX}:`)) keys.push(key);
    }
    for (const key of keys) target.removeItem(key);
  } catch {
    /* Storage may be blocked; there is nothing further to clear. */
  }
}

function sanitizedViews(value: unknown): SavedViewsRead {
  if (!Array.isArray(value)) {
    return {
      views: [],
      error:
        "Saved views were ignored because local browser storage is malformed.",
    };
  }

  const views: SavedView[] = [];
  const ids = new Set<string>();
  let malformed = false;
  for (const item of value) {
    const parsed = validateSavedView(item);
    if (
      !parsed.ok ||
      ids.has(parsed.value.id) ||
      views.length >= SAVED_VIEW_LIMITS.maxViews
    ) {
      malformed = true;
      continue;
    }
    ids.add(parsed.value.id);
    // The value is rebuilt by validateSavedView, so fields such as rows or
    // notes cannot propagate into UI state or a subsequent storage write.
    views.push(parsed.value);
  }

  return {
    views,
    error: malformed
      ? "Some saved views were ignored because local browser storage contained invalid data."
      : null,
  };
}

/** Safely reads and strips unrecognized or malformed browser-local data. */
export function readSavedViews(
  identity: SavedViewIdentity,
  storage?: Storage | null
): SavedViewsRead {
  const target = localStorageFor(storage);
  if (!target) {
    return {
      views: [],
      error:
        "Saved views are unavailable because browser local storage cannot be accessed.",
    };
  }

  try {
    const raw = target.getItem(savedViewsStorageKey(identity));
    if (raw === null) return { views: [], error: null };
    try {
      return sanitizedViews(JSON.parse(raw) as unknown);
    } catch {
      return {
        views: [],
        error:
          "Saved views were ignored because local browser storage is malformed.",
      };
    }
  } catch {
    return {
      views: [],
      error:
        "Saved views are unavailable because browser local storage could not be read.",
    };
  }
}

/**
 * Persists only a freshly validated, bounded list. Storage/quota failures remain
 * explicit to callers; they never imply a saved view was written.
 */
export function writeSavedViews(
  identity: SavedViewIdentity,
  views: readonly unknown[],
  storage?: Storage | null
): SavedViewsWrite {
  const target = localStorageFor(storage);
  if (!target) {
    return {
      ok: false,
      error:
        "Saved views are unavailable because browser local storage cannot be accessed.",
    };
  }

  const clean = sanitizedViews(views);
  if (clean.error || clean.views.length !== views.length) {
    return {
      ok: false,
      error:
        "Saved views could not be updated because the local preference data is invalid.",
    };
  }

  try {
    const key = savedViewsStorageKey(identity);
    if (clean.views.length === 0) target.removeItem(key);
    else target.setItem(key, JSON.stringify(clean.views));
    return { ok: true, views: clean.views };
  } catch {
    return {
      ok: false,
      error:
        "Saved views could not be stored locally. Browser storage may be full or unavailable.",
    };
  }
}
