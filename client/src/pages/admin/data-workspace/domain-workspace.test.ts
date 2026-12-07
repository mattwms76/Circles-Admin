// Author: Grok
import { describe, expect, it } from "vitest";
import type { DataPage } from "@shared/parity";
import { TABLE_POLICIES } from "@shared/parity-policy";
import {
  DOMAIN_WORKSPACES,
  domainColumns,
  domainRecordIdentity,
  exactScopeId,
  scopeFromNavigation,
  scopeNavigation,
  scopePageMatches,
  sourceActionRow,
  sourceActionDisabledReason,
  workspacePagination,
} from "./domain-workspace";

function page(overrides: Partial<DataPage> = {}): DataPage {
  return {
    table: "users",
    fields: ["id", "name"],
    rows: [{ id: 1, name: "Synthetic person" }],
    total: null,
    offset: 0,
    limit: 1,
    scope: "",
    notice: "Synthetic response",
    ...overrides,
  };
}

describe("domain presentation contracts", () => {
  it("gives all five routes their own language and intersects columns with safe fields", () => {
    for (const table of [
      "users",
      "circles",
      "posts",
      "moderationCases",
      "streams",
    ] as const) {
      const definition = DOMAIN_WORKSPACES[table]!;
      expect(definition.searchLabel).not.toContain("Server-side query");
      expect(domainColumns(definition, ["id"])).toEqual([]);
      expect(
        domainColumns(definition, TABLE_POLICIES[table].fields).every(field =>
          TABLE_POLICIES[table].fields.includes(field)
        )
      ).toBe(true);
    }
    expect(DOMAIN_WORKSPACES.moderationCases?.placeholder).toBe(
      "open, kept, or removed"
    );
    expect(DOMAIN_WORKSPACES.circles?.columns).not.toContain("status");
    expect(DOMAIN_WORKSPACES.users?.columns).not.toContain("verified");
  });

  it("uses permitted context with the exact record ID, never a joined/demo identity", () => {
    expect(
      domainRecordIdentity("users", {
        id: 9,
        name: "Account name",
        profileName: "Profile name",
        handle: "profile",
      })
    ).toEqual({ id: "9", label: "Profile name" });
    expect(
      domainRecordIdentity("posts", {
        id: 8,
        text: "Permitted post text",
        author: "Not a source projection",
      })
    ).toEqual({ id: "8", label: "Permitted post text" });
    expect(
      domainRecordIdentity("moderationCases", {
        id: 7,
        subject: "Not permitted",
      })
    ).toEqual({ id: "7", label: "case 7" });
    expect(domainRecordIdentity("profiles", { userId: 42, id: 99 }).id).toBe(
      "42"
    );
  });

  it("accepts only exact positive source IDs and treats navigation as an access hint", () => {
    for (const input of [
      "0",
      "-1",
      "1.2",
      "1e2",
      "001",
      "uuid",
      "2147483648",
      "<script>",
    ])
      expect(exactScopeId(input)).toBe("");
    expect(exactScopeId(" 2147483647 ")).toBe("2147483647");
    expect(scopeFromNavigation("?scope=12&record=private")).toBe("12");
    expect(scopeFromNavigation("?scope=foreign")).toBe("");
    expect(scopeNavigation("/reports", "12")).toBe("/reports?scope=12");
    expect(scopeNavigation("/reports", "foreign")).toBe("/reports");
  });

  it("explains pending, console-role, readiness and exact-circle prerequisites separately", () => {
    const context = {
      action: "circle.home" as const,
      table: "circles" as const,
      row: { id: 12, welcomeMessage: "Hello", rules: [] },
      scope: "12",
      role: "moderator" as const,
      writesReady: true,
      pending: false,
    };
    expect(sourceActionDisabledReason(context)).toBeNull();
    expect(sourceActionDisabledReason({ ...context, pending: true })).toContain(
      "pending"
    );
    expect(
      sourceActionDisabledReason({ ...context, role: "analyst" })
    ).toContain("console role");
    expect(
      sourceActionDisabledReason({ ...context, writesReady: false })
    ).toContain("write connection");
    expect(sourceActionDisabledReason({ ...context, scope: "" })).toContain(
      "exact authorized circle read"
    );
    expect(
      sourceActionDisabledReason({ ...context, row: { id: 12 } })
    ).toContain("does not grant circle authority");
    expect(
      sourceActionDisabledReason({
        ...context,
        action: "moderation.resolve",
        table: "moderationCases",
        row: { circleId: 13, status: "open" },
      })
    ).toContain("unavailable for this scope");
  });

  it("does not invent supported suspension or takedown state from null responses", () => {
    const context = {
      role: "owner" as const,
      writesReady: true,
      pending: false,
      scope: "",
    };
    expect(
      sourceActionDisabledReason({
        ...context,
        action: "user.suspend",
        table: "users",
        row: { id: 9, suspended: null },
      })
    ).toContain("returned source suspension state");
    expect(
      sourceActionDisabledReason({
        ...context,
        action: "post.restore",
        table: "posts",
        row: { id: 9, takenDown: null },
      })
    ).toContain("returned source takedown state");
    expect(
      sourceActionDisabledReason({
        ...context,
        action: "stream.forceEnd",
        table: "streams",
        row: { id: 9, status: "ended" },
      })
    ).toContain("current source state");
  });
});

describe("source continuation and bounded offset fallback", () => {
  it("continues an unknown total when a valid opaque cursor exists", () => {
    expect(
      workspacePagination(page({ nextCursor: "signed-cursor" }))
    ).toMatchObject({
      hasNext: true,
      cursor: "signed-cursor",
      hasPrevious: false,
    });
    expect(
      workspacePagination(page({ nextCursor: "signed-cursor" }), 25).hasPrevious
    ).toBe(true);
  });

  it("honors an exhausted cursor even with a stale known total", () => {
    for (const nextCursor of [null, "", "   "])
      expect(
        workspacePagination(page({ nextCursor, total: 100 })).hasNext
      ).toBe(false);
  });

  it("uses known totals for offset-only responses and stops at the boundary", () => {
    expect(workspacePagination(page({ total: 2 })).hasNext).toBe(true);
    expect(workspacePagination(page({ total: 1 })).hasNext).toBe(false);
    expect(workspacePagination(page({ total: 2, offset: 1 }))).toMatchObject({
      hasNext: false,
      hasPrevious: true,
    });
  });

  it("uses full pages as an unknown-total offset continuation hint and stops on short/empty pages", () => {
    expect(workspacePagination(page())).toMatchObject({
      hasNext: true,
      cursor: undefined,
    });
    expect(workspacePagination(page({ limit: 2 })).hasNext).toBe(false);
    expect(
      workspacePagination(
        page({ rows: [], nextCursor: "invalid-on-empty", total: 100 })
      ).hasNext
    ).toBe(false);
    expect(workspacePagination(null)).toMatchObject({
      hasNext: false,
      hasPrevious: false,
    });
  });
});

describe("exact source response containment", () => {
  it("rejects a wrong parent, absent parent and mismatched scope without projecting rows", () => {
    const selected = page({
      table: "moderationCases",
      scope: "12",
      rows: [{ id: 30, circleId: 12, status: "open" }],
    });
    expect(scopePageMatches(selected, "moderationCases", "12")).toBe(true);
    expect(
      scopePageMatches(
        { ...selected, rows: [{ id: 30, circleId: 13 }] },
        "moderationCases",
        "12"
      )
    ).toBe(false);
    expect(
      scopePageMatches(
        { ...selected, rows: [{ id: 30 }] },
        "moderationCases",
        "12"
      )
    ).toBe(false);
    expect(
      scopePageMatches({ ...selected, scope: "13" }, "moderationCases", "12")
    ).toBe(false);
    expect(scopePageMatches(selected, "reports", "12")).toBe(false);
    expect(
      scopePageMatches({ ...selected, rows: [] }, "moderationCases", "12")
    ).toBe(true);
    expect(scopePageMatches(page({ scope: "global" }), "users", "")).toBe(true);
    expect(scopePageMatches(page({ scope: "12" }), "users", "")).toBe(false);
  });

  it("preserves the explicit moderation removal mode without passing extra private/editor fields", () => {
    const projected = { id: 30, circleId: 12, status: "open" };
    expect(
      sourceActionRow("moderationCases", projected, {
        ...projected,
        removalMode: "hold",
        privateMessage: "Never copy",
        reporterId: 99,
      })
    ).toEqual({ ...projected, removalMode: "hold" });
    expect(
      sourceActionRow("moderationCases", projected, { removalMode: "invented" })
    ).toEqual(projected);
    expect(
      sourceActionRow(
        "circles",
        { id: 12, name: "Public circle" },
        { welcomeMessage: "Not in allowed fields", rules: [], pinnedPostId: 99 }
      )
    ).toEqual({ id: 12, name: "Public circle" });
  });
});
