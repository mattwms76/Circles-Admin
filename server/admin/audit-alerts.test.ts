import { describe, expect, it, vi } from "vitest";
import { maybeEmitSensitiveActionAlert } from "./audit-alerts";

const baseContext = {
  targetKind: "operator",
  targetId: "op-1",
  actorOperatorId: "actor-1",
  actorRole: "owner",
  requestId: "req-1",
};

describe("sensitive admin action alerting", () => {
  it("alerts on operator revocation", () => {
    const emit = vi.fn();
    maybeEmitSensitiveActionAlert(
      { type: "operator.revoke", id: "op-1", note: "offboarding" },
      baseContext,
      emit
    );
    expect(emit).toHaveBeenCalledTimes(1);
    const alert = JSON.parse(emit.mock.calls[0][0]);
    expect(alert).toMatchObject({
      alert: "circles-admin-sensitive-action",
      action: "operator.revoke",
      targetId: "op-1",
      actorRole: "owner",
      requestId: "req-1",
    });
    expect(typeof alert.at).toBe("string");
  });

  it("alerts on operator provisioning or role change", () => {
    const emit = vi.fn();
    maybeEmitSensitiveActionAlert(
      {
        type: "operator.save",
        id: "op-1",
        value: {
          name: "Analyst Two",
          email: "analyst-two@example.test",
          openId: "open-id-2",
          role: "moderator",
        },
        note: "promotion",
      },
      baseContext,
      emit
    );
    expect(emit).toHaveBeenCalledTimes(1);
    expect(JSON.parse(emit.mock.calls[0][0]).action).toBe("operator.save");
  });

  it("alerts on platform settings changes", () => {
    const emit = vi.fn();
    maybeEmitSensitiveActionAlert(
      {
        type: "settings.update",
        value: { reportThreshold: 5 } as never,
        note: "threshold",
      },
      baseContext,
      emit
    );
    expect(emit).toHaveBeenCalledTimes(1);
    expect(JSON.parse(emit.mock.calls[0][0]).action).toBe("settings.update");
  });

  it("stays silent for routine moderation actions", () => {
    const emit = vi.fn();
    for (const action of [
      { type: "user.status", id: "u-1", value: "suspended", note: "n" },
      { type: "user.verify", id: "u-1", value: true, note: "n" },
      { type: "post.status", id: "p-1", value: "removed", note: "n" },
      { type: "report.resolve", id: "r-1", note: "n" },
      { type: "stream.end", id: "s-1", note: "n" },
    ] as never[]) {
      maybeEmitSensitiveActionAlert(action, baseContext, emit);
    }
    expect(emit).not.toHaveBeenCalled();
  });

  it("records a verified step-up in the alert context only when present", () => {
    const without = vi.fn();
    maybeEmitSensitiveActionAlert(
      { type: "operator.revoke", id: "op-1", note: "offboarding" },
      baseContext,
      without
    );
    expect(JSON.parse(without.mock.calls[0][0]).stepUpVerified).toBeUndefined();

    const withStepUp = vi.fn();
    maybeEmitSensitiveActionAlert(
      { type: "operator.revoke", id: "op-1", note: "offboarding" },
      { ...baseContext, stepUpVerified: true },
      withStepUp
    );
    expect(JSON.parse(withStepUp.mock.calls[0][0]).stepUpVerified).toBe(true);
  });
});
