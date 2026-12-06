import * as React from "react";
import { useEffect, useId, useRef, useState } from "react";
import { ArrowUpRight, Search } from "lucide-react";

export type SearchResult = {
  label: string;
  sub: string;
  route: string;
  term: string;
};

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
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const searchRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const id = useId();
  const resultsId = `${id}-results`;
  const showResults = open && Boolean(query.trim());

  useEffect(() => setActiveIndex(-1), [query]);

  const select = (result: SearchResult) => {
    // The result button disappears when the popup closes. Keep a connected
    // opener for the discard dialog so cancellation restores useful focus.
    inputRef.current?.focus();
    // Focusing the input calls onFocus, so close after the focus handoff rather
    // than letting that handler reopen the popup while navigation is pending.
    setOpen(false);
    setActiveIndex(-1);
    onSelect(result);
  };

  return (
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
            event.preventDefault();
            setOpen(false);
            setActiveIndex(-1);
            return;
          }
          if (!results.length) return;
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
          } else if (event.key === "Enter" && activeIndex >= 0) {
            event.preventDefault();
            select(results[activeIndex]);
          }
        }}
        placeholder={
          live ? "Find a workspace section…" : "Find users, circles or reports…"
        }
        role="combobox"
        aria-label="Search your workspace"
        aria-autocomplete="list"
        aria-controls={resultsId}
        aria-expanded={showResults}
        aria-activedescendant={
          activeIndex >= 0 ? `${id}-option-${activeIndex}` : undefined
        }
      />
      <kbd>
        {/Mac|iPhone|iPad/.test(
          typeof navigator === "undefined" ? "" : navigator.platform
        )
          ? "⌘ K"
          : "Ctrl K"}
      </kbd>
      {showResults && (
        <div className="search-results" id={resultsId} role="listbox">
          <div className="eyebrow">WORKSPACE RESULTS</div>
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
                : "No matches in users, circles or reports. Try a name or report number."}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
