import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  POSTURE_ALERT_THRESHOLD,
  evaluatePostureAlerts,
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
    expect(emit).toHaveBeenCalledTimes(2);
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
