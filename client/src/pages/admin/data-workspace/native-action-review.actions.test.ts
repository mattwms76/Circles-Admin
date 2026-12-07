// Author: Grok
import { describe, expect, it } from "vitest";
import type { MobileTable, NativeAction } from "@shared/parity";
import {
  boundedReviewText,
  moderationConsequence,
  nativeActionReview,
  nativeFinalLabel,
  sourceRemovalMode,
} from "./native-action-review";

const actor = {
  id: "synthetic-actor",
  name: "Synthetic reviewer",
  role: "admin" as const,
};

describe("native bounded review presentation contract", () => {
  it("bounds Unicode source text without splitting code points, and discloses truncation", () => {
    const result = boundedReviewText("🌿".repeat(2001));
    expect(result).toBe(`${"🌿".repeat(2000)}… [truncated; 2001 code points]`);
    expect(boundedReviewText("")).toBe("(blank)");
  });

  it("bounds rules to ten and their source text to 300 code points, excludes unrelated private fields", () => {
    const action: NativeAction = {
      type: "circle.home",
      circleId: "7",
      value: {
        welcomeMessage: "New welcome",
        rules: ["Café 🌿", "Exact Unicode"],
      },
      note: "Synthetic reason",
    };
    const summary = nativeActionReview({
      action,
      table: "circles",
      scope: "7",
      actor,
      row: {
        id: 7,
        name: "Circle",
        welcomeMessage: "Old welcome",
        rules: Array.from({ length: 11 }, () => "🌿".repeat(301)),
        userOpenId: "PRIVATE-EXCLUDED",
        avatar: "PRIVATE-EXCLUDED",
        media: "PRIVATE-EXCLUDED",
      },
    });
    const rules = summary.changes.find(change => change.label === "Rules")!;
    expect(rules.before).toContain("Additional source rules not displayed");
    expect(rules.before).toContain("truncated; 301 code points");
    expect(rules.after).toBe("1. Café 🌿\n2. Exact Unicode");
    expect(JSON.stringify(summary)).not.toContain("PRIVATE-EXCLUDED");
    expect(summary.changes.map(change => change.label)).toEqual([
      "Welcome text",
      "Rules",
    ]);
  });

  it.each([undefined, null, "legacy", "DELETE"])(
    "does not infer installed removal behavior from %s",
    removalMode => {
      expect(sourceRemovalMode({ removalMode })).toBe("unknown");
      expect(
        moderationConsequence(true, sourceRemovalMode({ removalMode }))
      ).toContain("does not specify the removal mode");
    }
  );
  it("reports only explicit source hold/delete contracts and never removes for keep", () => {
    expect(sourceRemovalMode({ removalMode: "hold" })).toBe("hold");
    expect(sourceRemovalMode({ removalMode: "delete" })).toBe("delete");
    expect(moderationConsequence(false, "delete")).toContain(
      "No removal is requested"
    );
    expect(moderationConsequence(true, "hold")).toContain(
      "unless an appeal is pending"
    );
    expect(moderationConsequence(true, "delete")).toContain(
      "no restore action"
    );
  });

  const cases: Array<{
    action: NativeAction;
    table: MobileTable;
    row: Record<string, unknown>;
    expected: string;
  }> = [
    {
      action: {
        type: "membership.approve",
        circleId: "7",
        userId: "42",
        note: "Reason",
      },
      table: "memberships",
      row: { id: 913, userId: 42, circleId: 7, role: "pending" },
      expected: "member (approved)",
    },
    {
      action: {
        type: "membership.remove",
        circleId: "7",
        userId: "42",
        note: "Reason",
      },
      table: "memberships",
      row: { id: 913, userId: 42, circleId: 7, role: "member" },
      expected: "Membership removed",
    },
    {
      action: { type: "stream.forceEnd", id: "52", note: "Reason" },
      table: "streams",
      row: { id: 52, circleId: 7, status: "live" },
      expected: "ended",
    },
    {
      action: { type: "user.unsuspend", userId: "42", note: "Reason" },
      table: "users",
      row: { id: 42, userId: 42, suspended: true },
      expected: "Not suspended",
    },
    {
      action: { type: "post.takedown", id: "52", note: "Reason" },
      table: "posts",
      row: { id: 52, circleId: 7, takenDown: false },
      expected: "Taken down",
    },
    {
      action: { type: "post.restore", id: "52", note: "Reason" },
      table: "posts",
      row: { id: 52, circleId: 7, takenDown: true },
      expected: "Takedown lifted",
    },
  ];
  it.each(cases)(
    "identifies exact payload targets and final operation for $action.type",
    ({ action, table, row, expected }) => {
      const summary = nativeActionReview({
        action,
        table,
        row,
        scope: "",
        actor,
      });
      expect(summary.changes[0].after).toBe(expected);
      expect(nativeFinalLabel(action)).not.toMatch(/Apply source action/);
      if (action.type.startsWith("membership.")) {
        expect(summary.targets).toContainEqual({
          label: "Membership user target",
          value: "User #42",
        });
        expect(summary.targets).toContainEqual({
          label: "Membership record ID",
          value: "913",
        });
        expect(summary.targets).toContainEqual({
          label: "Circle ID",
          value: "7",
        });
      } else {
        expect(summary.targets[0].value).toContain(
          "userId" in action ? action.userId : "id" in action ? action.id : ""
        );
      }
    }
  );

  it("does not change submitted DTOs or use summaries as authority", () => {
    const action: NativeAction = {
      type: "circle.pin",
      circleId: "7",
      value: "00123",
      note: "Audit reason",
    };
    const original = JSON.stringify(action);
    const summary = nativeActionReview({
      action,
      row: { id: 7, pinnedPostId: 80 },
      table: "circles",
      scope: "7",
      actor,
    });
    expect(summary.changes[0].after).toBe("00123");
    expect(JSON.stringify(action)).toBe(original);
    expect(summary.consequence).toContain("backend independently rechecks");
  });
});
