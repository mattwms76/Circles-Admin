// Author: Grok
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
});

describe("webhook delivery", () => {
  it("posts to the configured webhook URL when set", async () => {
    const original = process.env.CIRCLES_ADMIN_SENSITIVE_ACTION_WEBHOOK_URL;
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return new Response(null, { status: 200 });
    }) as typeof fetch;
    process.env.CIRCLES_ADMIN_SENSITIVE_ACTION_WEBHOOK_URL =
      "https://hooks.example.test/slack";
    try {
      maybeEmitSensitiveActionAlert(
        { type: "operator.revoke", id: "op-1", note: "offboarding" },
        baseContext,
        () => {}
      );
      await vi.waitFor(() => expect(calls).toHaveLength(1));
      expect(calls[0].url).toBe("https://hooks.example.test/slack");
      const payload = JSON.parse(String(calls[0].init.body));
      expect(payload.text).toContain("operator.revoke");
      expect(payload.text).not.toContain("analyst-two@example.test");
    } finally {
      globalThis.fetch = originalFetch;
      if (original === undefined)
        delete process.env.CIRCLES_ADMIN_SENSITIVE_ACTION_WEBHOOK_URL;
      else process.env.CIRCLES_ADMIN_SENSITIVE_ACTION_WEBHOOK_URL = original;
    }
  });

  it("does not deliver when the URL is unset or non-HTTPS", () => {
    const original = process.env.CIRCLES_ADMIN_SENSITIVE_ACTION_WEBHOOK_URL;
    delete process.env.CIRCLES_ADMIN_SENSITIVE_ACTION_WEBHOOK_URL;
    try {
      const emit = vi.fn();
      maybeEmitSensitiveActionAlert(
        { type: "operator.revoke", id: "op-1", note: "n" },
        baseContext,
        emit
      );
      expect(emit).toHaveBeenCalledTimes(1);
    } finally {
      if (original === undefined)
        delete process.env.CIRCLES_ADMIN_SENSITIVE_ACTION_WEBHOOK_URL;
      else process.env.CIRCLES_ADMIN_SENSITIVE_ACTION_WEBHOOK_URL = original;
    }
  });

  it("records a verified step-up in the alert context only when present", () => {
    const without = vi.fn();
    maybeEmitSensitiveActionAlert(
      { type: "operator.revoke", id: "op-1", note: "n" },
      baseContext,
      without
    );
    expect(JSON.parse(without.mock.calls[0][0]).stepUpVerified).toBeUndefined();

    const withStepUp = vi.fn();
    maybeEmitSensitiveActionAlert(
      { type: "operator.revoke", id: "op-1", note: "n" },
      { ...baseContext, stepUpVerified: true },
      withStepUp
    );
    expect(JSON.parse(withStepUp.mock.calls[0][0]).stepUpVerified).toBe(true);
  });
});
