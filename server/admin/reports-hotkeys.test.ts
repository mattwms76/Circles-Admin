// Author: Grok
import { describe, expect, it } from "vitest";
import {
  REPORT_HOTKEY_HELP,
  nextFocusedIndex,
  reportHotkeyFor,
} from "../../client/src/pages/admin/operations/reports-hotkeys";

function key(
  k: string,
  target: { tagName?: string; isContentEditable?: boolean } = {
    tagName: "DIV",
  },
  mods: { ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean } = {}
) {
  return reportHotkeyFor({ key: k, target: target as never, ...mods });
}

describe("reports queue hotkeys", () => {
  it("maps the documented keys", () => {
    expect(key("j")).toEqual({ kind: "focus", delta: 1 });
    expect(key("k")).toEqual({ kind: "focus", delta: -1 });
    expect(key("d")).toEqual({ kind: "decide", decision: "dismissed" });
    expect(key("r")).toEqual({ kind: "decide", decision: "resolved" });
    expect(key("?")).toEqual({ kind: "help" });
    expect(key("Escape")).toEqual({ kind: "escape" });
  });

  it("never fires while the operator is typing", () => {
    expect(key("d", { tagName: "INPUT" })).toBeNull();
    expect(key("j", { tagName: "TEXTAREA" })).toBeNull();
    expect(key("x", { tagName: "SELECT" })).toBeNull();
    expect(key("d", { tagName: "DIV", isContentEditable: true })).toBeNull();
  });

  it("ignores modified key presses", () => {
    expect(key("d", { tagName: "DIV" }, { ctrlKey: true })).toBeNull();
    expect(key("r", { tagName: "DIV" }, { metaKey: true })).toBeNull();
    expect(key("j", { tagName: "DIV" }, { altKey: true })).toBeNull();
  });

  it("does not bind an irreversible action", () => {
    // Content removal must stay a deliberate, mouse-and-dialog action.
    const bound = [
      "j",
      "k",
      "ArrowDown",
      "ArrowUp",
      "Enter",
      "o",
      "d",
      "r",
      "x",
      "?",
      "Escape",
    ]
      .map(k => key(k))
      .filter(Boolean);
    const decisions = bound
      .filter(intent => intent?.kind === "decide")
      .map(intent => (intent as { decision: string }).decision);
    expect(decisions).not.toContain("remove");
    expect(decisions.sort()).toEqual(["dismissed", "resolved"]);
  });

  it("keeps focus in range at both ends", () => {
    expect(nextFocusedIndex(-1, 1, 5)).toBe(0);
    expect(nextFocusedIndex(-1, -1, 5)).toBe(4);
    expect(nextFocusedIndex(0, -1, 5)).toBe(0);
    expect(nextFocusedIndex(4, 1, 5)).toBe(4);
    expect(nextFocusedIndex(2, 1, 5)).toBe(3);
    expect(nextFocusedIndex(0, 1, 0)).toBe(-1);
  });

  it("describes every binding in the help it renders", () => {
    const described = REPORT_HOTKEY_HELP.map(item => item.keys).join(" ");
    expect(described).toContain("j / k");
    expect(described).toContain("?");
    // No removal key is advertised.
    expect(described.toLowerCase()).not.toContain("delete");
  });
});
