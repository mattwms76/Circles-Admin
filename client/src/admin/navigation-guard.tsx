// Author: Grok
import * as React from "react";
import { Router } from "wouter";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

type NavigationOptions = { replace?: boolean; state?: unknown };
type AcceptedLocation = { pathname: string; search: string };
type Guard = {
  location: AcceptedLocation;
  register: (key: symbol, dirty: boolean) => void;
  request: (
    to: string,
    options?: NavigationOptions,
    onCommit?: () => void
  ) => void;
};
const GuardContext = React.createContext<Guard | null>(null);
const HISTORY_INDEX = "__circlesNavigationIndex";
function currentLocation(): AcceptedLocation {
  return { pathname: window.location.pathname, search: window.location.search };
}
function indexOf(state: unknown): number | null {
  if (!state || typeof state !== "object") return null;
  const index = (state as Record<string, unknown>)[HISTORY_INDEX];
  return typeof index === "number" && Number.isSafeInteger(index)
    ? index
    : null;
}
function indexedState(state: unknown, index: number) {
  // History state is application-owned; preserve existing object fields.
  return {
    ...(state && typeof state === "object" ? state : {}),
    [HISTORY_INDEX]: index,
  };
}
function useGuard() {
  const guard = React.useContext(GuardContext);
  if (!guard)
    throw new Error("NavigationGuard is required for SPA navigation.");
  return guard;
}
function useGuardedLocation(): [
  string,
  (to: string, options?: NavigationOptions) => void,
] {
  const guard = useGuard();
  return [guard.location.pathname, guard.request];
}
function useGuardedSearch() {
  return useGuard().location.search;
}

/** Only commit destination-specific state (for example a record filter) after approval. */
export function useGuardedNavigation() {
  const guard = useGuard();
  return React.useCallback(
    (to: string, onCommit?: () => void) =>
      guard.request(to, undefined, onCommit),
    [guard.request]
  );
}

/** Register draft ownership, not a click listener tied to the draft's lifetime. */
export function useNavigationBlocker(dirty: boolean) {
  const guard = React.useContext(GuardContext);
  const key = React.useRef(Symbol("settings-draft"));
  const register = guard?.register;
  React.useLayoutEffect(() => {
    register?.(key.current, dirty);
    return () => register?.(key.current, false);
  }, [register, dirty]);
}

/**
 * The router renders only accepted locations. A popstate can change the browser
 * URL before React hears about it, but it can never unmount a blocked draft.
 * App-owned entries carry an index so cancelled Back/Forward restores the same
 * history entry without pushing duplicates. Pre-shell entries have no index;
 * those are restored in place, retaining the exact pending URL/state for approval.
 */
export function NavigationGuard({
  children,
  onAccept,
}: {
  children: React.ReactNode;
  onAccept?: (location: AcceptedLocation) => void;
}) {
  const [location, setLocation] = React.useState(currentLocation);
  const onAcceptRef = React.useRef(onAccept);
  React.useLayoutEffect(() => {
    onAcceptRef.current = onAccept;
  }, [onAccept]);
  const blockers = React.useRef(new Set<symbol>());
  const [pending, setPending] = React.useState<null | (() => void)>(null);
  const pendingRef = React.useRef<null | (() => void)>(null);
  const navigateRef = React.useRef<Guard["request"]>(() => {});
  const register = React.useCallback((key: symbol, dirty: boolean) => {
    if (dirty) blockers.current.add(key);
    else blockers.current.delete(key);
    // Account changes or successful saves can remove the draft while the
    // dialog is open. Never apply the old owner's destination-specific state.
    if (!blockers.current.size && pendingRef.current) {
      pendingRef.current = null;
      setPending(null);
    }
  }, []);
  const hold = React.useCallback((commit: () => void) => {
    // Do not replace the intended destination while a decision is pending.
    if (pendingRef.current) return;
    pendingRef.current = commit;
    setPending(() => commit);
  }, []);

  React.useLayoutEffect(() => {
    const push = window.history.pushState;
    const replace = window.history.replaceState;
    let approvedUrl = window.location.href;
    let approvedIndex = indexOf(window.history.state) ?? 0;
    let restoring: { index: number; afterRestore?: () => void } | null = null;
    const accept = () => {
      approvedUrl = window.location.href;
      approvedIndex = indexOf(window.history.state) ?? approvedIndex;
      const accepted = currentLocation();
      setLocation(accepted);
      onAcceptRef.current?.(accepted);
    };
    replace.call(
      window.history,
      indexedState(window.history.state, approvedIndex),
      "",
      approvedUrl
    );
    const request = (
      to: string,
      options: NavigationOptions = {},
      onCommit?: () => void
    ) => {
      const destination = new URL(to, approvedUrl);
      if (destination.origin !== window.location.origin) return;
      const approved = new URL(approvedUrl);
      const changesPage =
        destination.pathname !== approved.pathname ||
        destination.search !== approved.search;
      const commit = () => {
        const nextIndex = options.replace ? approvedIndex : approvedIndex + 1;
        (options.replace ? replace : push).call(
          window.history,
          indexedState(options.state, nextIndex),
          "",
          destination.href
        );
        accept();
        // Explicit search/notification state overrides the accepted URL's
        // default filter in this same commit; no later effect can erase it.
        onCommit?.();
      };
      if (blockers.current.size && changesPage) hold(commit);
      else commit();
    };
    navigateRef.current = request;
    window.history.pushState = (state, unused, url) => {
      if (url == null) return push.call(window.history, state, unused, url);
      request(String(url), { state });
    };
    window.history.replaceState = (state, unused, url) => {
      if (url == null) return replace.call(window.history, state, unused, url);
      request(String(url), { state, replace: true });
    };
    const pop = () => {
      const targetIndex = indexOf(window.history.state);
      if (restoring && targetIndex === restoring.index) {
        const afterRestore = restoring.afterRestore;
        restoring = null;
        afterRestore?.();
        return;
      }
      const approved = new URL(approvedUrl);
      const samePage =
        window.location.pathname === approved.pathname &&
        window.location.search === approved.search;
      if (!blockers.current.size || samePage) {
        accept();
        return;
      }
      const targetUrl = window.location.href;
      const targetState = window.history.state;
      if (targetIndex !== null && targetIndex !== approvedIndex) {
        const delta = targetIndex - approvedIndex;
        restoring = { index: approvedIndex };
        window.history.go(-delta);
        hold(() => {
          const leave = () => {
            // Approval grants navigation only; it does not change any write authority.
            blockers.current.clear();
            window.history.go(delta);
          };
          if (restoring) restoring.afterRestore = leave;
          else leave();
        });
      } else {
        replace.call(
          window.history,
          indexedState(targetState, approvedIndex),
          "",
          approvedUrl
        );
        hold(() => {
          replace.call(
            window.history,
            indexedState(targetState, approvedIndex),
            "",
            targetUrl
          );
          accept();
        });
      }
    };
    const anchor = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const link =
        event.target instanceof Element
          ? event.target.closest<HTMLAnchorElement>("a[href]")
          : null;
      if (
        !link ||
        link.hasAttribute("data-guarded-link") ||
        link.hasAttribute("download") ||
        (link.target && link.target !== "_self")
      )
        return;
      const rawHref = link.getAttribute("href")!;
      const destination = new URL(rawHref, approvedUrl);
      if (
        rawHref.startsWith("#") ||
        destination.origin !== window.location.origin
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      request(destination.href);
    };
    const unload = (event: BeforeUnloadEvent) => {
      if (!blockers.current.size) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("popstate", pop);
    window.addEventListener("hashchange", pop);
    document.addEventListener("click", anchor, true);
    window.addEventListener("beforeunload", unload);
    return () => {
      window.history.pushState = push;
      window.history.replaceState = replace;
      window.removeEventListener("popstate", pop);
      window.removeEventListener("hashchange", pop);
      document.removeEventListener("click", anchor, true);
      window.removeEventListener("beforeunload", unload);
    };
  }, [hold]);
  const request = React.useCallback<Guard["request"]>(
    (...args) => navigateRef.current(...args),
    []
  );
  const value = React.useMemo(
    () => ({ location, register, request }),
    [location, register, request]
  );
  const cancel = () => {
    pendingRef.current = null;
    setPending(null);
  };
  return (
    <GuardContext.Provider value={value}>
      <Router hook={useGuardedLocation} searchHook={useGuardedSearch}>
        {children}
      </Router>
      <Dialog
        open={pending !== null}
        onOpenChange={open => {
          if (!open) cancel();
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Discard unsaved settings?</DialogTitle>
            <DialogDescription>
              Your changes to these settings have not been saved. Leaving now
              discards them.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <button
              className="btn btn-secondary"
              type="button"
              onClick={cancel}
            >
              Keep editing
            </button>
            <button
              className="btn btn-primary"
              type="button"
              onClick={() => {
                const commit = pendingRef.current;
                cancel();
                commit?.();
              }}
            >
              Discard and leave
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </GuardContext.Provider>
  );
}
