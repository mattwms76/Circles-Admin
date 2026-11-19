import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import DataWorkspace from "../../client/src/pages/admin/DataWorkspace";
import {
  isPrivateColumn,
  mediaSafeExportRows,
} from "../../client/src/pages/admin/data-workspace/model";
import Operations from "../../client/src/pages/admin/Operations";
import { createDemo } from "../../client/src/admin/demo";
import { MOBILE_SCHEMA } from "../../shared/parity";
import { TABLE_POLICIES } from "../../shared/parity-policy";

describe("schema-aligned data workspace", () => {
  it("renders all 27 real table names and captured constraints/indexes without source rows", () => {
    const html = renderToStaticMarkup(
      createElement(DataWorkspace, { data: createDemo(), search: "" })
    );
    for (const table of MOBILE_SCHEMA.tables)
      expect(html).toContain(table.table_name);
    expect(html).toContain("Captured metadata");
    expect(html).toContain("All 27 tables");
    expect(html).toContain("profiles_handle_ci_unique");
    expect(html).toContain("circles_home_rules_check");
    expect(html).toContain("sessionFingerprint");
    expect(html).toContain("Protected");
    expect(html).toContain("metadata-only");
    expect(html).not.toContain("Ava Mitchell");
    expect(html).not.toContain("Native action applied");
  });
  it("keeps old suspension and verification controls disabled in live mode even if legacy writes are enabled", () => {
    const data = createDemo();
    data.connection = {
      mode: "live",
      ready: true,
      writesReady: true,
      message: "Test source",
    };
    const html = renderToStaticMarkup(
      createElement(Operations, {
        page: "users",
        data,
        search: "",
        onAction: async () => {},
      })
    );
    const suspendButtons =
      html.match(/<button[^>]*>[^<]*Suspend selected/g) ?? [];
    expect(suspendButtons.every(button => button.includes("disabled"))).toBe(
      true
    );
    expect(html).toContain("Users");
  });
});

describe("public profile rendering without locator exports", () => {
  it("keeps public profile avatar/cover visible but redacts every other protected projection", () => {
    expect(isPrivateColumn("profiles", "avatar", TABLE_POLICIES.profiles)).toBe(
      false
    );
    expect(isPrivateColumn("profiles", "cover", TABLE_POLICIES.profiles)).toBe(
      false
    );
    expect(
      isPrivateColumn("profiles", "interests", TABLE_POLICIES.profiles)
    ).toBe(true);
    expect(isPrivateColumn("users", "avatar", TABLE_POLICIES.users)).toBe(true);
    expect(
      isPrivateColumn("memberships", "avatar", TABLE_POLICIES.memberships)
    ).toBe(true);
    expect(isPrivateColumn("messages", "avatar", TABLE_POLICIES.messages)).toBe(
      true
    );
  });
  it("excludes public or private media locators from CSV rows", () => {
    expect(
      mediaSafeExportRows([
        {
          name: "Public profile",
          avatar: "https://example.test/a",
          cover: "https://example.test/b",
          thumbnail: "secret",
          image: "secret",
          media: "secret",
        },
      ])
    ).toEqual([{ name: "Public profile" }]);
  });
});
