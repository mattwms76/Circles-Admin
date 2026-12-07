// Author: Grok
import { describe, expect, it } from "vitest";
import { emitAuditExportAlert, emitBudgetRejectionAlert } from "./audit-alerts";

describe("admin pressure alerts", () => {
  it("names the route and role when a write budget is exhausted", () => {
    const lines: string[] = [];
    emitBudgetRejectionAlert(
      {
        route: "/api/admin/saved-views",
        actorOperatorId: "op-1",
        actorRole: "moderator",
      },
      line => lines.push(line)
    );
    const alert = JSON.parse(lines[0]);
    expect(alert.alert).toBe("circles-admin-budget-rejected");
    expect(alert.route).toBe("/api/admin/saved-views");
    expect(alert.actorRole).toBe("moderator");
  });

  it("records each audit export with its row cap, and nothing from the request body", () => {
    const lines: string[] = [];
    emitAuditExportAlert(
      { actorOperatorId: "op-2", actorRole: "owner", rowCap: 200 },
      line => lines.push(line)
    );
    const alert = JSON.parse(lines[0]);
    expect(alert.alert).toBe("circles-admin-audit-export");
    expect(alert.rowCap).toBe(200);
    expect(lines[0]).not.toMatch(/cursor|action|note/);
  });

  it("keeps an unknown row cap as null rather than guessing", () => {
    const lines: string[] = [];
    emitAuditExportAlert(
      { actorOperatorId: "op-2", actorRole: "admin", rowCap: null },
      line => lines.push(line)
    );
    expect(JSON.parse(lines[0]).rowCap).toBeNull();
  });
});
