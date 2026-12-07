// Author: Grok
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { loadSystemPosture } from "./posture";

vi.mock("node:fs/promises", () => ({ readFile: vi.fn() }));
import type { AdminIdentity } from "./types";

const actor: AdminIdentity = {
  id: "17",
  operatorId: "52c7c3e4-1b50-4b15-9cc7-9d55b1db4b7b",
  name: "Admin",
  email: "admin@example.test",
  role: "owner",
  openId: "operator-open-id",
  isPlatformAdmin: true,
  sessionFingerprint: "a".repeat(64),
  expiresAt: new Date(Date.now() + 60_000),
};

function fakePool(options: {
  probeFails?: boolean;
  sessions?: { active: number; pending_purge: number };
  waiting?: number;
}) {
  return {
    totalCount: 3,
    waitingCount: options.waiting ?? 0,
    query: async (sql: string) => {
      if (sql.includes("SELECT 1")) {
        if (options.probeFails)
          throw new Error("connect ECONNREFUSED 10.0.0.1");
        return { rows: [{}] };
      }
      if (sql.includes("circles_admin.sessions")) {
        return { rows: [options.sessions ?? { active: 2, pending_purge: 0 }] };
      }
      return { rows: [] };
    },
  } as never;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("system posture", () => {
  it("reports a saturated pool as a warning rather than healthy", async () => {
    const posture = await loadSystemPosture(fakePool({ waiting: 4 }), actor);
    expect(posture.database.state).toBe("warn");
    expect(posture.database.detail).toContain(
      "waiting for a database connection"
    );
  });

  it("never leaks the driver message when the probe fails", async () => {
    const posture = await loadSystemPosture(
      fakePool({ probeFails: true }),
      actor
    );
    expect(posture.database.state).toBe("warn");
    expect(posture.database.detail).not.toContain("10.0.0.1");
    expect(posture.database.detail).not.toContain("ECONNREFUSED");
  });

  it("says unknown, with a reason, when backups are not wired up", async () => {
    vi.stubEnv("CIRCLES_BACKUP_HEALTH_FILE", "");
    const posture = await loadSystemPosture(fakePool({}), actor);
    expect(posture.backup.state).toBe("unknown");
    expect(posture.backup.detail).toContain("CIRCLES_BACKUP_HEALTH_FILE");
  });

  it("flags a stale backup and accepts a recent one", async () => {
    vi.mocked(readFile).mockResolvedValue(
      JSON.stringify({
        lastSuccessAt: new Date(Date.now() - 72 * 3_600_000).toISOString(),
      }) as never
    );
    vi.stubEnv("CIRCLES_BACKUP_HEALTH_FILE", "/tmp/health.json");
    const stale = await loadSystemPosture(fakePool({}), actor);
    expect(stale.backup.state).toBe("warn");

    vi.mocked(readFile).mockResolvedValue(
      JSON.stringify({ lastSuccessAt: new Date().toISOString() }) as never
    );
    const fresh = await loadSystemPosture(fakePool({}), actor);
    expect(fresh.backup.state).toBe("ok");
  });

  it("flags a session-purge backlog", async () => {
    const posture = await loadSystemPosture(
      fakePool({ sessions: { active: 5, pending_purge: 5000 } }),
      actor
    );
    expect(posture.sessions.state).toBe("warn");
    expect(posture.sessions.pendingPurge).toBe(5000);
  });
});
