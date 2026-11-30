import { describe, expect, it, vi } from "vitest";
import {
  STEP_UP_WINDOW_SECONDS,
  STEP_UP_WINDOW_USES,
  actionMayUseStepUpWindow,
  consumeStepUpWindow,
  grantStepUpWindow,
} from "./step-up";

const OPERATOR = "11111111-1111-4111-8111-111111111111";
const FINGERPRINT = "a".repeat(64);

function fakeDb(
  rowsFor: (sql: string) => Array<Record<string, unknown>> = () => []
) {
  const calls: { sql: string; values: unknown[] }[] = [];
  return {
    calls,
    db: {
      query: vi.fn(async (sql: string, values: unknown[] = []) => {
        calls.push({ sql, values });
        return { rows: rowsFor(sql) };
      }),
    },
  };
}

describe("which actions a window may cover", () => {
  it("covers the two configuration actions only", () => {
    expect(actionMayUseStepUpWindow("operator.save")).toBe(true);
    expect(actionMayUseStepUpWindow("settings.update")).toBe(true);
  });

  it("never covers operator removal, which always needs a fresh token", () => {
    expect(actionMayUseStepUpWindow("operator.revoke")).toBe(false);
  });

  it("refuses anything else, including a missing type", () => {
    expect(actionMayUseStepUpWindow("report.status")).toBe(false);
    expect(actionMayUseStepUpWindow(undefined)).toBe(false);
  });
});

describe("opening a window", () => {
  it("replaces any earlier window for the same operator and session", async () => {
    const { db, calls } = fakeDb();
    await grantStepUpWindow(db, OPERATOR, FINGERPRINT);
    expect(calls[0]!.sql).toContain(
      "DELETE FROM circles_admin.step_up_windows"
    );
    expect(calls[0]!.values).toEqual([OPERATOR, FINGERPRINT]);
    expect(calls[1]!.sql).toContain(
      "INSERT INTO circles_admin.step_up_windows"
    );
    expect(calls[1]!.values).toEqual([
      OPERATOR,
      FINGERPRINT,
      STEP_UP_WINDOW_SECONDS,
      STEP_UP_WINDOW_USES,
    ]);
  });

  it("is short and small by design", () => {
    expect(STEP_UP_WINDOW_SECONDS).toBeLessThanOrEqual(300);
    expect(STEP_UP_WINDOW_USES).toBeLessThanOrEqual(3);
  });
});

describe("spending a window", () => {
  it("is scoped to the operator and session, and only live rows", async () => {
    const { db, calls } = fakeDb(() => [{ id: "x" }]);
    expect(await consumeStepUpWindow(db, OPERATOR, FINGERPRINT)).toBe(true);
    const sql = calls[0]!.sql;
    expect(sql).toContain("operator_id = $1::uuid");
    expect(sql).toContain("session_fingerprint = $2");
    expect(sql).toContain("expires_at > now()");
    expect(sql).toContain("uses_remaining > 0");
    // Atomic under concurrency: the last use cannot be spent twice.
    expect(sql).toContain("FOR UPDATE SKIP LOCKED");
    expect(calls[0]!.values).toEqual([OPERATOR, FINGERPRINT]);
  });

  it("reports no window when nothing live matched", async () => {
    const { db } = fakeDb(() => []);
    expect(await consumeStepUpWindow(db, OPERATOR, FINGERPRINT)).toBe(false);
  });

  it("never selects or stores a provider token", async () => {
    const { db, calls } = fakeDb(() => [{ id: "x" }]);
    await consumeStepUpWindow(db, OPERATOR, FINGERPRINT);
    await grantStepUpWindow(db, OPERATOR, FINGERPRINT);
    for (const call of calls) {
      expect(call.sql).not.toMatch(/token|access|bearer/i);
    }
  });
});
