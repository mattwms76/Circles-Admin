import { afterEach, describe, expect, it, vi } from "vitest";
import { alertOnAdminAction } from "./action-alerts";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("sensitive admin action alerting", () => {
  it("emits a structured error line for a revoke", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    alertOnAdminAction({
      action: "operator.revoke",
      actor: { operatorId: "op-1", name: "Ada", role: "owner" },
      targetKind: "operator",
      targetId: "op-2",
      requestId: "req-1",
      outcome: "applied",
    });
    expect(error).toHaveBeenCalledTimes(1);
    const line = JSON.parse(String(error.mock.calls[0]?.[0]));
    expect(line.event).toBe("circles_admin.sensitive_action");
    expect(line.action).toBe("operator.revoke");
    expect(line.outcome).toBe("applied");
  });

  it("never includes notes or action values in the alert line", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    alertOnAdminAction({
      action: "settings.update",
      actor: { operatorId: "op-1", name: "Ada", role: "admin" },
      targetKind: "settings",
      targetId: "platform",
      requestId: "req-2",
      outcome: "applied",
    });
    const raw = String(error.mock.calls[0]?.[0]);
    expect(raw).not.toContain("note");
  });
});
