// Author: Grok
/**
 * Single-key shortcuts for the reports queue.
 *
 * Deliberately an action bar, not a command palette: the pain in triage is
 * context switching per row, and one keystroke on the focused row removes that
 * without a new surface to learn.
 *
 * Constraints this module exists to keep:
 *   - It never fires while the operator is typing (focus inside an input,
 *     textarea or select).
 *   - It never traps focus: every key is optional and Escape always clears.
 *   - It never invents an action. Each shortcut delegates to the same handler
 *     the visible button uses, so there is one code path and one permission
 *     check, and a key press cannot do something a click could not.
 *   - Irreversible actions are not bound at all.
 */
export type ReportHotkey =
  | { kind: "focus"; delta: 1 | -1 }
  | { kind: "open" }
  | { kind: "decide"; decision: "dismissed" | "resolved" }
  | { kind: "select" }
  | { kind: "help" }
  | { kind: "escape" };

/** Keys we bind. Anything else is left to the browser. */
const KEY_MAP: Record<string, ReportHotkey> = {
  j: { kind: "focus", delta: 1 },
  ArrowDown: { kind: "focus", delta: 1 },
  k: { kind: "focus", delta: -1 },
  ArrowUp: { kind: "focus", delta: -1 },
  Enter: { kind: "open" },
  o: { kind: "open" },
  d: { kind: "decide", decision: "dismissed" },
  r: { kind: "decide", decision: "resolved" },
  x: { kind: "select" },
  "?": { kind: "help" },
  Escape: { kind: "escape" },
};

/**
 * Resolves a keyboard event to an intent, or null when the event belongs to
 * something else (typing, a modifier combination, an unbound key).
 */
export function reportHotkeyFor(event: {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  target?: EventTarget | null;
}): ReportHotkey | null {
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  // Typing must never trigger a moderation decision.
  const tag = (event.target as { tagName?: unknown } | null)?.tagName;
  if (typeof tag === "string" && ["INPUT", "TEXTAREA", "SELECT"].includes(tag))
    return null;
  if (
    (event.target as { isContentEditable?: unknown } | null)?.isContentEditable
  )
    return null;
  return KEY_MAP[event.key] ?? null;
}

/** Moves the focused row within bounds; never returns an out-of-range index. */
export function nextFocusedIndex(
  current: number,
  delta: 1 | -1,
  length: number
): number {
  if (length === 0) return -1;
  if (current < 0) return delta === 1 ? 0 : length - 1;
  const next = current + delta;
  if (next < 0) return 0;
  if (next >= length) return length - 1;
  return next;
}

/** The keyboard help the bar renders, kept next to the bindings it describes. */
export const REPORT_HOTKEY_HELP: { keys: string; action: string }[] = [
  { keys: "j / k", action: "Move down / up" },
  { keys: "Enter", action: "Open the report" },
  { keys: "d", action: "Dismiss" },
  { keys: "r", action: "Resolve" },
  { keys: "x", action: "Select for bulk" },
  { keys: "Esc", action: "Clear focus" },
  { keys: "?", action: "Show or hide this bar" },
];
