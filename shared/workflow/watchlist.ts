// Author: Grok
import { UUID, cleanText, isRecord, onlyKeys, type Validated } from "./text";

export const WATCHLIST_LIMITS = {
  minTerm: 2,
  maxTerm: 64,
  maxTerms: 200,
} as const;

export interface WatchlistTerm {
  id: string;
  term: string;
  wholeWord: boolean;
  active: boolean;
}

export interface WatchlistTermInput {
  id?: string;
  term: string;
  wholeWord: boolean;
  active: boolean;
}

/** Comparison form: Unicode-normalised, lower-cased, single-spaced. */
export function normaliseTerm(value: string): string {
  return value.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

export function validateWatchlistTerm(
  raw: unknown
): Validated<WatchlistTermInput> {
  if (!isRecord(raw) || !onlyKeys(raw, ["id", "term", "wholeWord", "active"]))
    return { ok: false, error: "Invalid watchlist request" };
  if (
    raw.id !== undefined &&
    (typeof raw.id !== "string" || !UUID.test(raw.id))
  )
    return { ok: false, error: "Watchlist term id is invalid" };
  const cleaned = cleanText(
    raw.term,
    WATCHLIST_LIMITS.minTerm,
    WATCHLIST_LIMITS.maxTerm
  );
  const term = cleaned === null ? null : normaliseTerm(cleaned);
  if (
    term === null ||
    term.length < WATCHLIST_LIMITS.minTerm ||
    term.length > WATCHLIST_LIMITS.maxTerm
  )
    return {
      ok: false,
      error: `A term must be ${WATCHLIST_LIMITS.minTerm} to ${WATCHLIST_LIMITS.maxTerm} characters on one line`,
    };
  if (typeof raw.wholeWord !== "boolean" || typeof raw.active !== "boolean")
    return { ok: false, error: "Watchlist flags are invalid" };
  return {
    ok: true,
    value: {
      ...(raw.id === undefined ? {} : { id: raw.id.toLowerCase() }),
      term,
      wholeWord: raw.wholeWord,
      active: raw.active,
    },
  };
}

const WORD_CHARACTER = /[\p{L}\p{N}_]/u;

/**
 * Literal matching only. Terms are never compiled into patterns, so an operator
 * cannot create a term that is slow or surprising to evaluate. Whole-word terms
 * match only when both neighbours are not letters or digits.
 */
export function matchWatchlist(
  text: string,
  terms: readonly WatchlistTerm[]
): WatchlistTerm[] {
  const haystack = normaliseTerm(text);
  if (!haystack) return [];
  const hits: WatchlistTerm[] = [];
  for (const entry of terms) {
    if (!entry.active || !entry.term) continue;
    let from = 0;
    let matched = false;
    while (!matched) {
      const index = haystack.indexOf(entry.term, from);
      if (index === -1) break;
      if (!entry.wholeWord) {
        matched = true;
        break;
      }
      const before = Array.from(haystack.slice(0, index)).at(-1);
      const after = Array.from(haystack.slice(index + entry.term.length))[0];
      const clearBefore = before === undefined || !WORD_CHARACTER.test(before);
      const clearAfter = after === undefined || !WORD_CHARACTER.test(after);
      if (clearBefore && clearAfter) matched = true;
      else from = index + 1;
    }
    if (matched) hits.push(entry);
  }
  return hits;
}
