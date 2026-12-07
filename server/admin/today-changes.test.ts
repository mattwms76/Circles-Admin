// Author: Grok
import { describe, expect, it } from "vitest";
import type { AuditEntry } from "../../shared/admin";
import {
  changesToday,
  summariseChanges,
  utcDayStart,
} from "../../client/src/pages/admin/operations/today-changes";

const now = Date.parse("2026-12-01T15:00:00.000Z");

function entry(
  id: string,
  actor: string,
  action: string,
  createdAt: string
): AuditEntry {
  return {
    id,
    actor,
    actorRole: "moderator",
    action,
    target: "report",
    targetId: "7",
    note: "n",
    createdAt,
    targetExists: true,
  } as AuditEntry;
}

describe("what did I change today", () => {
  const audit = [
    entry("1", "Ana", "report.resolve", "2026-12-01T09:00:00.000Z"),
    entry("2", "Ben", "user.status", "2026-12-01T10:00:00.000Z"),
    entry("3", "Ana", "report.resolve", "2026-11-30T23:59:00.000Z"),
    entry("4", "Ana", "user.status", "2026-12-02T00:00:00.000Z"),
  ];

  it("includes only entries from the current UTC day", () => {
    expect(changesToday(audit, now).map(c => c.id)).toEqual(["2", "1"]);
  });

  it("narrows to the viewing operator when a name is given", () => {
    expect(changesToday(audit, now, "Ana").map(c => c.id)).toEqual(["1"]);
  });

  it("starts the day at UTC midnight, not the local zone", () => {
    expect(utcDayStart(now)).toBe(Date.parse("2026-12-01T00:00:00.000Z"));
  });

  it("summarises by action, most frequent first", () => {
    const changes = changesToday(
      [
        entry("a", "Ana", "report.resolve", "2026-12-01T01:00:00.000Z"),
        entry("b", "Ana", "report.resolve", "2026-12-01T02:00:00.000Z"),
        entry("c", "Ana", "user.status", "2026-12-01T03:00:00.000Z"),
      ],
      now
    );
    expect(summariseChanges(changes)).toBe(
      "3 recorded today (UTC): 2 report.resolve, 1 user.status."
    );
  });

  it("says plainly when nothing changed, rather than showing an empty panel", () => {
    expect(summariseChanges([])).toBe("No changes recorded today (UTC).");
  });

  it("never invents entries the audit does not contain", () => {
    expect(changesToday([], now)).toEqual([]);
  });
});
