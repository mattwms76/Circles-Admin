// Author: Grok
import * as React from "react";
import { useEffect, useId, useRef, useState } from "react";
import { ArrowUpRight, Search } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

export type SearchResult = {
  label: string;
  sub: string;
  route: string;
  term: string;
};

/** Matches the existing compact navigation and shell breakpoint. */
export const MOBILE_SEARCH_MEDIA_QUERY = "(max-width: 760px)";

function useMobileSearch() {
  const read = () =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia(MOBILE_SEARCH_MEDIA_QUERY).matches
      : false;
  const [mobile, setMobile] = useState(read);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const media = window.matchMedia(MOBILE_SEARCH_MEDIA_QUERY);
    const update = () => setMobile(media.matches);
    update();
    media.addEventListener?.("change", update);
    return () => media.removeEventListener?.("change", update);
  }, []);

  return mobile;
}

export function GlobalSearch({
  query,
  setQuery,
  results,
  onSelect,
  live = false,
}: {
  live?: boolean;
  query: string;
  setQuery: (query: string) => void;
  results: SearchResult[];
  onSelect: (result: SearchResult) => void;
}) {
  const mobile = useMobileSearch();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const searchRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const id = useId();
  const resultsId = `${id}-results`;
  const descriptionId = `${id}-description`;
  const showResults = open && Boolean(query.trim());
  const activeResult = showResults && results[activeIndex];
  const description = live
    ? "Find a workspace section. Search inside that section for authorized source records."
    : "Find sample users, circles or reports in this demo workspace only.";

  useEffect(() => setActiveIndex(-1), [query, results]);

  // This is the only global-search shortcut listener. Never steal focus from
  // navigation, confirmation, or another modal, including on compact screens.
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229 ||
        !(event.metaKey || event.ctrlKey) ||
        event.key.toLowerCase() !== "k"
      )
        return;
      const dialog = document.querySelector(
        "[role='dialog'], [role='alertdialog']"
      );
      if (dialog && dialog !== searchRef.current?.closest("[role='dialog']"))
        return;
      event.preventDefault();
      if (mobile && !dialog) setDialogOpen(true);
      else inputRef.current?.focus();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [mobile]);

  // A responsive switch must not leave a closed mobile modal queued to reopen.
  useEffect(() => {
    setDialogOpen(false);
    setOpen(false);
    setActiveIndex(-1);
  }, [mobile]);

  const changeDialogOpen = (next: boolean) => {
    setDialogOpen(next);
    if (!next) {
      setOpen(false);
      setActiveIndex(-1);
    }
  };

  const select = (result: SearchResult) => {
    // The result button disappears when the popup closes. Keep a connected
    // opener for the discard dialog so cancellation restores useful focus.
    inputRef.current?.focus();
    // Focusing the input calls onFocus, so close after the focus handoff rather
    // than letting that handler reopen the popup while navigation is pending.
    onSelect(result);
    changeDialogOpen(false);
  };

  // Only one instance of the input/results exists: inline on desktop, inside
  // the modal on mobile. Both use the same shell-owned query and result model.
  const search = (
    <div
      className="global-search"
      ref={searchRef}
      onBlur={event => {
        const next = event.relatedTarget as Node | null;
        if (!next || !searchRef.current?.contains(next)) {
          setOpen(false);
          setActiveIndex(-1);
        }
      }}
    >
      <Search size={16} aria-hidden="true" />
      <input
        ref={inputRef}
        data-global-search-input
        value={query}
        onChange={event => setQuery(event.target.value)}
        onFocus={() => setOpen(true)}
        onKeyDown={event => {
          // IME owns its navigation/commit keys, including Escape cancellation.
          if (
            event.nativeEvent.isComposing ||
            event.nativeEvent.keyCode === 229
          )
            return;
          if (event.key === "Escape") {
            // Radix owns modal dismissal (and its IME guard); desktop Escape
            // only dismisses suggestions without moving keyboard focus.
            if (!mobile) {
              event.preventDefault();
              setOpen(false);
              setActiveIndex(-1);
            }
            return;
          }
          if (!query.trim() || !results.length) return;
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setOpen(true);
            setActiveIndex(index => (index + 1) % results.length);
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            setOpen(true);
            setActiveIndex(index =>
              index <= 0 ? results.length - 1 : index - 1
            );
          } else if (event.key === "Enter" && activeResult) {
            event.preventDefault();
            select(activeResult);
          }
        }}
        placeholder={
          live ? "Find a workspace section…" : "Find users, circles or reports…"
        }
        role="combobox"
        aria-label="Search your workspace"
        aria-describedby={descriptionId}
        aria-autocomplete="list"
        aria-controls={showResults ? resultsId : undefined}
        aria-expanded={showResults}
        aria-activedescendant={
          activeResult ? `${id}-option-${activeIndex}` : undefined
        }
      />
      {!mobile && (
        <kbd>
          {/Mac|iPhone|iPad/.test(
            typeof navigator === "undefined" ? "" : navigator.platform
          )
            ? "⌘ K"
            : "Ctrl K"}
        </kbd>
      )}
      {showResults && (
        <div
          className="search-results"
          id={resultsId}
          role="listbox"
          aria-label={live ? "Workspace sections" : "Demo record results"}
        >
          <div className="eyebrow">
            {live ? "WORKSPACE SECTIONS" : "DEMO RECORD RESULTS"}
          </div>
          {results.length ? (
            results.map((result, index) => (
              <button
                type="button"
                id={`${id}-option-${index}`}
                role="option"
                aria-selected={activeIndex === index}
                key={`${result.route}-${index}`}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => select(result)}
              >
                <Search size={15} aria-hidden="true" />
                <span>
                  <strong>{result.label}</strong>
                  <small>{result.sub}</small>
                </span>
                <ArrowUpRight size={14} aria-hidden="true" />
              </button>
            ))
          ) : (
            <p role="status">
              {live
                ? "No section matches. Use the search inside a section for authorized source records."
                : "No matches in demo users, circles or reports. Try a name or report number."}
            </p>
          )}
        </div>
      )}
    </div>
  );

  if (!mobile)
    return (
      <>
        {search}
        <span id={descriptionId} className="sr-only">
          {description}
        </span>
      </>
    );

  return (
    <Dialog open={dialogOpen} onOpenChange={changeDialogOpen}>
      <DialogTrigger asChild>
        <button
          ref={triggerRef}
          type="button"
          className="mobile-search-trigger"
          aria-label="Open workspace search"
          aria-keyshortcuts="Control+k Meta+k"
        >
          <Search size={18} aria-hidden="true" />
          <span>Search</span>
        </button>
      </DialogTrigger>
      <DialogContent
        className="global-search-dialog"
        aria-modal="true"
        onOpenAutoFocus={event => {
          event.preventDefault();
          inputRef.current?.focus();
        }}
        onCloseAutoFocus={event => {
          event.preventDefault();
          // Shortcut-opened dialogs restore to the same visible search entry;
          // on resize the desktop input replaces that entry, not a hidden one.
          if (triggerRef.current?.isConnected) triggerRef.current.focus();
          else if (inputRef.current?.isConnected) inputRef.current.focus();
          else document.getElementById("main-content")?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>Search your workspace</DialogTitle>
          <DialogDescription id={descriptionId}>
            {description}
          </DialogDescription>
        </DialogHeader>
        {search}
      </DialogContent>
    </Dialog>
  );
}
