// Author: Grok
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  POSTURE_ALERT_THRESHOLD,
  buildPostureDigest,
  evaluatePostureAlerts,
  webhookUrlFor,
  resetPostureAlertState,
} from "./posture-alerts";
import type { PostureState, SystemPosture } from "../../shared/posture";

function posture(
  state: Partial<Record<keyof Omit<SystemPosture, "checkedAt">, PostureState>>
): SystemPosture {
  const base = (name: string): { state: PostureState; detail: string } => ({
    state: state[name as keyof typeof state] ?? "ok",
    detail: `${name} detail`,
  });
  return {
    database: base("database"),
    schemaDrift: base("schemaDrift"),
    sessions: base("sessions"),
    backup: base("backup"),
    checkedAt: new Date().toISOString(),
  };
}

beforeEach(() => {
  resetPostureAlertState();
  vi.stubEnv("CIRCLES_ADMIN_POSTURE_WEBHOOK_URL", "");
  vi.stubEnv("CIRCLES_ADMIN_SENSITIVE_ACTION_WEBHOOK_URL", "");
});
afterEach(() => vi.unstubAllEnvs());

describe("posture alerting", () => {
  it("does not alert on a single reading of a problem", () => {
    const lines: string[] = [];
    const first = evaluatePostureAlerts(posture({ database: "warn" }), {
      emit: line => lines.push(line),
    });
    expect(first).toHaveLength(0);
    expect(lines).toHaveLength(0);
  });

  it("alerts once a problem is confirmed by consecutive readings", () => {
    const lines: string[] = [];
    const emit = (line: string) => lines.push(line);
    evaluatePostureAlerts(posture({ backup: "warn" }), { emit });
    const second = evaluatePostureAlerts(posture({ backup: "warn" }), { emit });
    expect(second).toHaveLength(1);
    expect(second[0]?.alert).toBe("circles-admin-posture-backup");
    expect(second[0]?.consecutive).toBe(POSTURE_ALERT_THRESHOLD);
    expect(lines).toHaveLength(1);
  });

  it("does not repeat the alert while the problem persists", () => {
    const emit = vi.fn();
    for (let i = 0; i < 5; i++)
      evaluatePostureAlerts(posture({ sessions: "warn" }), { emit });
    expect(emit).toHaveBeenCalledTimes(1);
  });

  it("re-arms after recovery and alerts again on a new incident", () => {
    const emit = vi.fn();
    evaluatePostureAlerts(posture({ database: "warn" }), { emit });
    evaluatePostureAlerts(posture({ database: "warn" }), { emit });
    evaluatePostureAlerts(posture({ database: "ok" }), { emit });
    evaluatePostureAlerts(posture({ database: "warn" }), { emit });
    evaluatePostureAlerts(posture({ database: "warn" }), { emit });
    const statuses = emit.mock.calls.map(
      ([line]) => JSON.parse(line as string).status
    );
    // Fire, announce the recovery, then fire again for the new incident.
    expect(statuses).toEqual(["firing", "resolved", "firing"]);
  });

  it("routes critical signals to the critical channel when one is set", () => {
    vi.stubEnv(
      "CIRCLES_ADMIN_POSTURE_WEBHOOK_URL",
      "https://general.example.test/h"
    );
    vi.stubEnv(
      "CIRCLES_ADMIN_POSTURE_CRITICAL_WEBHOOK_URL",
      "https://critical.example.test/h"
    );
    try {
      expect(webhookUrlFor("critical")).toBe("https://critical.example.test/h");
      expect(webhookUrlFor("warning")).toBe("https://general.example.test/h");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("falls back to the general route for critical signals when none is set", () => {
    vi.stubEnv(
      "CIRCLES_ADMIN_POSTURE_WEBHOOK_URL",
      "https://general.example.test/h"
    );
    vi.stubEnv("CIRCLES_ADMIN_POSTURE_CRITICAL_WEBHOOK_URL", "");
    try {
      expect(webhookUrlFor("critical")).toBe("https://general.example.test/h");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("tags severity, and sends the recovery to the same route as the alert", async () => {
    vi.stubEnv(
      "CIRCLES_ADMIN_POSTURE_WEBHOOK_URL",
      "https://general.example.test/h"
    );
    vi.stubEnv(
      "CIRCLES_ADMIN_POSTURE_CRITICAL_WEBHOOK_URL",
      "https://critical.example.test/h"
    );
    const fetchMock = vi.fn(
      async (_url: string, _init?: RequestInit) => new Response("ok")
    );
    vi.stubGlobal("fetch", fetchMock);
    try {
      const emit = vi.fn();
      evaluatePostureAlerts(posture({ database: "warn", sessions: "warn" }), {
        emit,
      });
      evaluatePostureAlerts(posture({ database: "warn", sessions: "warn" }), {
        emit,
      });
      evaluatePostureAlerts(posture({ database: "ok", sessions: "ok" }), {
        emit,
      });
      const fired = emit.mock.calls.map(([line]) => JSON.parse(line as string));
      expect(fired.find(a => a.signal === "database").severity).toBe(
        "critical"
      );
      expect(fired.find(a => a.signal === "sessions").severity).toBe("warning");
      const urls = fetchMock.mock.calls.map(call => call[0]);
      expect(urls).toContain("https://critical.example.test/h");
      expect(urls).toContain("https://general.example.test/h");
      const resolvedText = fetchMock.mock.calls
        .map(
          ([, init]) =>
            JSON.parse((init as RequestInit).body as string).text as string
        )
        .find(text => text.includes("recovered"));
      expect(resolvedText).toMatch(/^\[Resolved\]/);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("builds a digest that names every signal and flags the ones needing attention", () => {
    const text = buildPostureDigest(
      posture({ database: "warn", backup: "unknown" })
    );
    expect(text).toContain("Some signals need attention.");
    expect(text).toContain("- database: NEEDS ATTENTION.");
    expect(text).toContain("- backup: COULD NOT BE READ.");
    expect(text).toContain("- sessions: OK.");
  });

  it("never treats unknown as confirmation", () => {
    const emit = vi.fn();
    for (let i = 0; i < 5; i++)
      evaluatePostureAlerts(posture({ backup: "unknown" }), { emit });
    expect(emit).not.toHaveBeenCalled();
  });

  it("carries no identity or host detail in the payload", () => {
    const lines: string[] = [];
    evaluatePostureAlerts(posture({ database: "warn" }), {
      emit: l => lines.push(l),
    });
    evaluatePostureAlerts(posture({ database: "warn" }), {
      emit: l => lines.push(l),
    });
    const payload = JSON.parse(lines[0]!);
    expect(payload.alert).toBe("circles-admin-posture-database");
    expect(payload.signal).toBe("database");
    expect(JSON.stringify(payload)).not.toContain("@");
    expect(JSON.stringify(payload)).not.toContain("password");
  });
});
