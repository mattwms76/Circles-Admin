// Author: Grok
import { describe, expect, it } from "vitest";
import { cleanText } from "../../../shared/workflow/text";
import {
  NOTE_LIMITS,
  validateNoteInput,
  validateNoteSubject,
} from "../../../shared/workflow/notes";
import {
  REASON_LIMITS,
  templatesFor,
  validateReasonTemplate,
} from "../../../shared/workflow/reasons";
import {
  announcementState,
  validateAnnouncement,
} from "../../../shared/workflow/announcements";
import {
  DEFAULT_PREFERENCES,
  landingPageFor,
  onboardingStepsFor,
  readPreferences,
  validatePreferencePatch,
} from "../../../shared/workflow/preferences";
import {
  validateAppealReview,
  appealReviewState,
  canReviewAppeal,
} from "../../../shared/workflow/appeals";

describe("shared text cleaning", () => {
  it("counts code points, trims, and refuses control characters", () => {
    expect(cleanText("  hi  ", 1, 5)).toBe("hi");
    expect(cleanText("😀😀", 1, 2)).toBe("😀😀");
    expect(cleanText("😀😀😀", 1, 2)).toBeNull();
    expect(cleanText("a\u0000b", 1, 9)).toBeNull();
    expect(cleanText("a\u202Eb", 1, 9)).toBeNull();
    expect(cleanText("a\u2066b", 1, 9)).toBeNull();
    expect(cleanText("one\ntwo", 1, 20)).toBeNull();
    expect(cleanText("one\ntwo", 1, 20, true)).toBe("one\ntwo");
    expect(cleanText("   ", 1, 5)).toBeNull();
    expect(cleanText(7, 1, 5)).toBeNull();
  });
});

describe("operator notes", () => {
  it("accepts only a known subject, a numeric id and bounded plain text", () => {
    expect(
      validateNoteInput({
        subjectKind: "user",
        subjectId: "42",
        body: " hello ",
      })
    ).toEqual({
      ok: true,
      value: { subjectKind: "user", subjectId: "42", body: "hello" },
    });
    for (const bad of [
      null,
      [],
      { subjectKind: "user", subjectId: "42" },
      { subjectKind: "operator", subjectId: "42", body: "x" },
      { subjectKind: "user", subjectId: "0", body: "x" },
      { subjectKind: "user", subjectId: "42; DROP", body: "x" },
      { subjectKind: "user", subjectId: "42", body: "x", authorId: "me" },
      {
        subjectKind: "user",
        subjectId: "42",
        body: "x".repeat(NOTE_LIMITS.maxBody + 1),
      },
      { subjectKind: "user", subjectId: "42", body: "   " },
    ])
      expect(validateNoteInput(bad).ok).toBe(false);
    expect(validateNoteSubject("report", "12345678901").ok).toBe(false);
  });
});

describe("reason templates", () => {
  const base = {
    kind: "removal",
    title: "Spam",
    body: "Promotional spam.",
    active: true,
  };
  it("validates and normalises", () => {
    expect(validateReasonTemplate(base)).toMatchObject({ ok: true });
    const id = "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA";
    const withId = validateReasonTemplate({ ...base, id });
    expect(withId.ok && withId.value.id).toBe(id.toLowerCase());
    for (const bad of [
      { ...base, kind: "ban" },
      { ...base, title: "" },
      { ...base, title: "a\nb" },
      { ...base, body: "x".repeat(REASON_LIMITS.maxBody + 1) },
      { ...base, active: "yes" },
      { ...base, id: "nope" },
      { ...base, extra: 1 },
    ])
      expect(validateReasonTemplate(bad).ok).toBe(false);
  });
  it("offers only active templates of the requested kind, sorted by title", () => {
    const list = [
      { id: "1", kind: "removal", title: "Zeta", body: "z", active: true },
      { id: "2", kind: "removal", title: "Alpha", body: "a", active: true },
      { id: "3", kind: "removal", title: "Off", body: "o", active: false },
      { id: "4", kind: "dismissal", title: "Other", body: "d", active: true },
    ] as const;
    expect(templatesFor(list, "removal").map(t => t.title)).toEqual([
      "Alpha",
      "Zeta",
    ]);
  });
});

describe("announcements", () => {
  const ok = {
    title: "Maintenance",
    body: "Brief downtime.",
    severity: "warning",
    startsAt: "2026-12-10T10:00:00Z",
    endsAt: "2026-12-10T12:00:00Z",
  };
  it("accepts a bounded window and normalises instants", () => {
    const parsed = validateAnnouncement(ok);
    expect(parsed.ok && parsed.value.startsAt).toBe("2026-12-10T10:00:00.000Z");
  });
  it("rejects reversed, overlong, malformed or unknown input", () => {
    for (const bad of [
      { ...ok, endsAt: ok.startsAt },
      { ...ok, endsAt: "2027-06-01T00:00:00Z" },
      { ...ok, startsAt: "tomorrow" },
      { ...ok, severity: "fatal" },
      { ...ok, title: "" },
      { ...ok, link: "https://x" },
    ])
      expect(validateAnnouncement(bad).ok).toBe(false);
  });
  it("reports scheduled, active, ended and withdrawn", () => {
    const a = { startsAt: ok.startsAt, endsAt: ok.endsAt, withdrawnAt: null };
    const t = (s: string) => Date.parse(s);
    expect(announcementState(a, t("2026-12-10T09:59:59Z"))).toBe("scheduled");
    expect(announcementState(a, t("2026-12-10T10:00:00Z"))).toBe("active");
    expect(announcementState(a, t("2026-12-10T12:00:00Z"))).toBe("ended");
    expect(
      announcementState(
        { ...a, withdrawnAt: "2026-12-10T10:30:00Z" },
        t("2026-12-10T11:00:00Z")
      )
    ).toBe("withdrawn");
  });
});

describe("operator preferences", () => {
  it("validates a partial patch and refuses anything else", () => {
    expect(validatePreferencePatch({ density: "compact" })).toEqual({
      ok: true,
      value: { density: "compact" },
    });
    for (const bad of [
      {},
      null,
      { density: "tiny" },
      { defaultQueue: "all" },
      { landingPage: "team" },
      { onboardingDone: ["nope"] },
      { onboardingDone: ["overview", "overview"] },
      { onboardingDismissed: "yes" },
      { role: "owner" },
    ])
      expect(validatePreferencePatch(bad).ok).toBe(false);
  });
  it("falls back to defaults for unreadable stored data", () => {
    expect(readPreferences(null)).toEqual(DEFAULT_PREFERENCES);
    expect(readPreferences({ density: "wrong" })).toEqual(DEFAULT_PREFERENCES);
    expect(readPreferences({ density: "compact" }).density).toBe("compact");
  });
  it("never lands an operator on a page their role cannot open", () => {
    const prefs = { ...DEFAULT_PREFERENCES, landingPage: "audit" as const };
    expect(landingPageFor(prefs, "moderator")).toBe("overview");
    expect(landingPageFor(prefs, "admin")).toBe("audit");
    expect(
      landingPageFor({ ...prefs, landingPage: "reports" }, "analyst")
    ).toBe("overview");
  });
  it("tailors onboarding to the role", () => {
    const keys = (role: Parameters<typeof onboardingStepsFor>[0]) =>
      onboardingStepsFor(role).map(step => step.key);
    expect(keys("analyst")).not.toContain("reports");
    expect(keys("analyst")).not.toContain("settings");
    expect(keys("moderator")).toContain("reports");
    expect(keys("moderator")).not.toContain("audit");
    expect(keys("owner")).toEqual(
      expect.arrayContaining(["audit", "settings", "reports"])
    );
  });
});

describe("appeal reviews", () => {
  const review = (
    reviewerOperatorId: string,
    stance: "restore" | "keep" | "need_info"
  ) => ({
    reviewerOperatorId,
    stance,
  });
  it("needs two different operators to agree", () => {
    expect(appealReviewState([])).toBe("unreviewed");
    expect(appealReviewState([review("a", "need_info")])).toBe("needs_info");
    expect(appealReviewState([review("a", "restore")])).toBe("awaiting_second");
    expect(
      appealReviewState([review("a", "restore"), review("b", "restore")])
    ).toBe("confirmed_restore");
    expect(appealReviewState([review("a", "keep"), review("b", "keep")])).toBe(
      "confirmed_keep"
    );
    expect(
      appealReviewState([review("a", "restore"), review("b", "keep")])
    ).toBe("disputed");
  });
  it("never lets one operator confirm themselves", () => {
    expect(
      appealReviewState([review("a", "restore"), review("a", "restore")])
    ).toBe("awaiting_second");
    expect(canReviewAppeal("a", [review("a", "restore")])).toBe(false);
    expect(canReviewAppeal("b", [review("a", "restore")])).toBe(true);
  });
  it("treats a split decision with a majority as still disputed until it is clear", () => {
    expect(
      appealReviewState([
        review("a", "restore"),
        review("b", "restore"),
        review("c", "keep"),
      ])
    ).toBe("confirmed_restore");
    expect(
      appealReviewState([
        review("a", "restore"),
        review("b", "keep"),
        review("c", "need_info"),
      ])
    ).toBe("disputed");
  });
  it("validates the request", () => {
    expect(
      validateAppealReview({
        postId: "9",
        stance: "restore",
        note: "Looks fine.",
      }).ok
    ).toBe(true);
    for (const bad of [
      { postId: "x", stance: "restore", note: "n" },
      { postId: "9", stance: "ban", note: "n" },
      { postId: "9", stance: "keep", note: "" },
      { postId: "9", stance: "keep", note: "n", reviewer: "me" },
    ])
      expect(validateAppealReview(bad).ok).toBe(false);
  });
});
