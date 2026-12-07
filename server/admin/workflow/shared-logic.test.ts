// Author: Grok
import { describe, expect, it } from "vitest";
import {
  DEFAULT_STRIKE_POLICY,
  computeStrikes,
  type StrikeEvent,
} from "../../../shared/workflow/strikes";
import {
  matchWatchlist,
  normaliseTerm,
  validateWatchlistTerm,
  type WatchlistTerm,
} from "../../../shared/workflow/watchlist";
import { groupReportsByTarget } from "../../../shared/workflow/report-groups";
import { buildSafetyDigest } from "../../../shared/workflow/digest";
import {
  canSeePage,
  filterCommands,
  paletteCommands,
  parseJump,
  scoreCommand,
} from "../../../shared/workflow/commands";

const NOW = Date.parse("2026-12-07T12:00:00Z");
const DAY = 86_400_000;
const ago = (days: number) => new Date(NOW - days * DAY).toISOString();

describe("strikes", () => {
  it("weights suspensions above actioned reports and ignores dismissals", () => {
    const events: StrikeEvent[] = [
      { kind: "report_actioned", at: ago(2) },
      { kind: "report_dismissed", at: ago(3) },
      { kind: "report_open", at: ago(1) },
      { kind: "suspension", at: ago(10) },
    ];
    const summary = computeStrikes(events, NOW);
    expect(summary.strikes).toBe(4);
    expect(summary.advice).toBe("review");
    expect(summary.counts).toEqual({
      actionedReports: 1,
      dismissedReports: 1,
      openReports: 1,
      suspensions: 1,
    });
  });

  it("forgets events outside the window and reports when the oldest strike expires", () => {
    const summary = computeStrikes(
      [
        { kind: "report_actioned", at: ago(91) },
        { kind: "report_actioned", at: ago(60) },
      ],
      NOW
    );
    expect(summary.strikes).toBe(1);
    expect(summary.nextExpiryAt).toBe(
      ago(60 - DEFAULT_STRIKE_POLICY.windowDays)
    );
  });

  it("never counts an unreadable or future timestamp as recent", () => {
    const summary = computeStrikes(
      [
        { kind: "suspension", at: "garbage" },
        { kind: "suspension", at: ago(-30) },
      ],
      NOW
    );
    expect(summary.strikes).toBe(0);
    expect(summary.advice).toBe("none");
    expect(summary.nextExpiryAt).toBeNull();
  });

  it("steps through every advice level at its threshold", () => {
    const strikes = (n: number) =>
      computeStrikes(
        Array.from({ length: n }, () => ({
          kind: "report_actioned" as const,
          at: ago(1),
        })),
        NOW
      ).advice;
    expect([0, 1, 2, 3, 4, 5, 9].map(strikes)).toEqual([
      "none",
      "watch",
      "watch",
      "review",
      "review",
      "escalate",
      "escalate",
    ]);
  });
});

describe("watchlist", () => {
  const term = (t: string, wholeWord = true, active = true): WatchlistTerm => ({
    id: t,
    term: normaliseTerm(t),
    wholeWord,
    active,
  });

  it("normalises terms and validates them", () => {
    expect(normaliseTerm("  Foo   BAR ")).toBe("foo bar");
    const parsed = validateWatchlistTerm({
      term: "  Free  Money ",
      wholeWord: true,
      active: true,
    });
    expect(parsed.ok && parsed.value.term).toBe("free money");
    for (const bad of [
      { term: "a", wholeWord: true, active: true },
      { term: "x".repeat(65), wholeWord: true, active: true },
      { term: "ok term", wholeWord: "yes", active: true },
      { term: "two\nlines", wholeWord: true, active: true },
      { term: "ok term", wholeWord: true, active: true, regex: ".*" },
    ])
      expect(validateWatchlistTerm(bad).ok).toBe(false);
  });

  it("matches whole words only when asked, across Unicode", () => {
    expect(matchWatchlist("Buy cheap pills now", [term("pills")])).toHaveLength(
      1
    );
    expect(matchWatchlist("pillsbury dough", [term("pills")])).toHaveLength(0);
    expect(
      matchWatchlist("pillsbury dough", [term("pills", false)])
    ).toHaveLength(1);
    expect(matchWatchlist("a pills-based plan", [term("pills")])).toHaveLength(
      1
    );
    expect(matchWatchlist("café ÉCLAIR", [term("éclair")])).toHaveLength(1);
    expect(matchWatchlist("naïvete", [term("naïve")])).toHaveLength(0);
    expect(matchWatchlist("pillsbury pills", [term("pills")])).toHaveLength(1);
  });

  it("ignores inactive terms and blank text, and never treats a term as a pattern", () => {
    expect(matchWatchlist("pills", [term("pills", true, false)])).toHaveLength(
      0
    );
    expect(matchWatchlist("   ", [term("pills")])).toHaveLength(0);
    expect(matchWatchlist("aaaa", [term(".*", false)])).toHaveLength(0);
    expect(matchWatchlist("x .* y", [term(".*", false)])).toHaveLength(1);
    const long = "a".repeat(200_000);
    const started = performance.now();
    matchWatchlist(long, [term("(a+)+$", false), term("aaaaab", false)]);
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe("report grouping", () => {
  const r = (
    id: number,
    targetId: number,
    createdAt: string,
    reason = "Spam"
  ) => ({
    id,
    targetType: "post",
    targetId,
    createdAt,
    reason,
  });
  it("collapses duplicates, biggest and oldest first, with reason counts", () => {
    const groups = groupReportsByTarget([
      r(1, 10, ago(1)),
      r(2, 20, ago(9)),
      r(3, 10, ago(5), "Abuse"),
      r(4, 10, ago(2), "Spam"),
      r(5, 30, ago(20)),
    ]);
    expect(groups.map(g => [g.key, g.count])).toEqual([
      ["post:10", 3],
      ["post:30", 1],
      ["post:20", 1],
    ]);
    expect(groups[0]!.reasons).toEqual([
      { reason: "Spam", count: 2 },
      { reason: "Abuse", count: 1 },
    ]);
    expect(groups[0]!.oldestAt).toBe(ago(5));
    expect(groups[0]!.newestAt).toBe(ago(1));
  });
  it("keeps reports with unreadable dates without letting them set times", () => {
    const [group] = groupReportsByTarget([r(1, 1, "nope"), r(2, 1, ago(3))]);
    expect(group!.count).toBe(2);
    expect(group!.oldestAt).toBe(ago(3));
    expect(groupReportsByTarget([])).toEqual([]);
  });
  it("separates the same id on different target types", () => {
    const groups = groupReportsByTarget([
      { ...r(1, 5, ago(1)), targetType: "post" },
      { ...r(2, 5, ago(1)), targetType: "user" },
    ]);
    expect(groups).toHaveLength(2);
  });
});

describe("safety digest", () => {
  const facts = {
    generatedAt: "2026-12-07T12:00:00.000Z",
    openReports: 7,
    openReportsNeedingAttention: 2,
    attentionDays: 3,
    claimedCases: 4,
    assigneesWithCases: 2,
  };
  it("states counts and nothing identifying", () => {
    const text = buildSafetyDigest(facts);
    expect(text).toContain("Open platform safety reports: 7.");
    expect(text).toContain("2 open reports have waited 3 days or longer.");
    expect(text).toContain("Claimed review cases: 4 across 2 reviewers.");
    expect(text).not.toMatch(/@|operator|https?:/i);
  });
  it("words singular and clear states", () => {
    expect(
      buildSafetyDigest({
        ...facts,
        openReportsNeedingAttention: 1,
        assigneesWithCases: 1,
      })
    ).toMatch(/1 open report has waited.*1 reviewer\./s);
    expect(
      buildSafetyDigest({ ...facts, openReportsNeedingAttention: 0 })
    ).toContain("No open report has waited 3 days or longer.");
  });
});

describe("command palette", () => {
  it("shows only commands the role can use", () => {
    const ids = (role: Parameters<typeof paletteCommands>[0]) =>
      paletteCommands(role).map(c => c.id);
    expect(ids("analyst")).not.toContain("page:reports");
    expect(ids("analyst")).not.toContain("page:audit");
    expect(ids("moderator")).toContain("page:reports");
    expect(ids("moderator")).not.toContain("page:settings");
    expect(ids("owner")).toEqual(
      expect.arrayContaining(["page:team", "page:settings", "action:sign-out"])
    );
    expect(canSeePage("moderator", "audit")).toBe(false);
    expect(canSeePage("admin", "audit")).toBe(true);
  });
  it("ranks exact and prefix matches above fuzzy ones", () => {
    const commands = paletteCommands("owner");
    expect(filterCommands("audit", commands)[0]!.id).toBe("page:audit");
    expect(filterCommands("go to set", commands)[0]!.id).toBe("page:settings");
    expect(filterCommands("zzzzqq", commands)).toEqual([]);
    expect(filterCommands("", commands)).toHaveLength(commands.length);
    expect(
      scoreCommand(
        "sgnout",
        commands.find(c => c.id === "action:sign-out")!
      )
    ).toBeGreaterThan(0);
  });
  it("jumps only on a plain numeric id", () => {
    expect(parseJump("circle 42")).toEqual({ page: "circles", search: "42" });
    expect(parseJump("Go to user #7")).toEqual({ page: "users", search: "7" });
    expect(parseJump("post19")).toEqual({ page: "content", search: "19" });
    for (const bad of [
      "circle",
      "circle 0",
      "circle 42 and more",
      "team 5",
      "circle abc",
      "circle 12345678901",
      "../etc 1",
    ])
      expect(parseJump(bad)).toBeNull();
  });
});
