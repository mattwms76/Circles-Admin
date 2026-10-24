import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import DataWorkspace from "../../client/src/pages/admin/DataWorkspace";
import Operations from "../../client/src/pages/admin/Operations";
import { createDemo } from "../../client/src/admin/demo";
import { MOBILE_SCHEMA } from "../../shared/parity";

describe("schema-aligned data workspace", () => {
  it("renders all 27 real table names and captured constraints/indexes without source rows", () => {
    const html = renderToStaticMarkup(createElement(DataWorkspace, { data: createDemo(), search: "" }));
    for (const table of MOBILE_SCHEMA.tables) expect(html).toContain(table.table_name);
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
    data.connection = { mode: "live", ready: true, writesReady: true, message: "Test source" };
    const html = renderToStaticMarkup(createElement(Operations, { page: "users", data, search: "", onAction: async () => {} }));
    const suspendButtons = html.match(/<button[^>]*>[^<]*Suspend selected/g) ?? [];
    expect(suspendButtons.every(button => button.includes("disabled"))).toBe(true);
    expect(html).toContain("Users");
  });
});
