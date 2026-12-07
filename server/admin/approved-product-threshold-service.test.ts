// Author: Grok
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlatformSettings } from "@shared/admin";
import type {
  AdminIdentity,
  AdminTransactionClient,
  AdminTransactionalPool,
  QueryResult,
} from "./types";

const probes = vi.hoisted(() => ({
  threshold: vi.fn(),
  authority: vi.fn(),
  source: vi.fn(),
  boundary: vi.fn(),
  feature: vi.fn(),
}));
vi.mock("./report-review-threshold", async original => ({
  ...(await original<typeof import("./report-review-threshold")>()),
  readReportReviewThresholdReadiness: probes.threshold,
}));
vi.mock("./parity-capabilities", () => ({
  reportThresholdAuthorityCapabilityIssues: probes.authority,
}));
vi.mock("./parity-service", () => ({
  inspectSourceParityStatus: probes.source,
}));
vi.mock("./runtime-boundary", () => ({
  runtimeBoundaryIssues: probes.boundary,
}));
vi.mock("./feature-settings-readiness", async original => ({
  ...(await original<typeof import("./feature-settings-readiness")>()),
  readFeatureSettingsReadiness: probes.feature,
}));
import {
  actionFingerprint,
  executeAdminAction,
  loadAdminSnapshot,
} from "./service";

const actor: AdminIdentity = {
  id: "17",
  operatorId: "52c7c3e4-1b50-4b15-9cc7-9d55b1db4b7b",
  name: "Synthetic",
  email: "fixture@example.invalid",
  role: "admin",
  openId: "fixture-source",
  isPlatformAdmin: false,
  sessionFingerprint: "a".repeat(64),
  expiresAt: new Date(Date.now() + 60_000),
};
const seed: PlatformSettings = {
  appName: "Circles",
  supportEmail: "fixture@example.invalid",
  description: "Synthetic",
  registrationsOpen: true,
  circleCreationEnabled: true,
  liveStreamingEnabled: true,
  maintenanceMode: false,
  maxUploadMb: 20,
  reportThreshold: 3,
};
const id = "7f5c944b-4681-4ec5-b6d2-2b30f5c7c260";
const action = (reportThreshold = 4) => ({
  type: "settings.update" as const,
  value: { ...seed, reportThreshold },
  note: "Human review threshold",
});
type Row = Record<string, unknown>;
class Client implements AdminTransactionClient {
  calls: { sql: string; values?: readonly unknown[] }[] = [];
  prior: Row[] = [];
  raw: unknown = seed;
  thresholdText: unknown = "3";
  role: string = "admin";
  failAuthority = false;
  failAudit = false;
  released = false;
  async query<R extends Row = Row>(
    sql: string,
    values?: readonly unknown[]
  ): Promise<QueryResult<R>> {
    this.calls.push({ sql, values });
    let rows: Row[] = [];
    if (
      sql.includes("FROM circles_admin.operators WHERE id") ||
      sql.includes("JOIN circles_admin.sessions s")
    )
      rows = [
        {
          id: actor.operatorId,
          operator_id: actor.operatorId,
          open_id: actor.openId,
          name: actor.name,
          role: this.role,
        },
      ];
    if (sql.includes("FROM circles_admin.audit")) rows = this.prior;
    if (sql.includes("FROM circles_admin.settings"))
      rows = [
        {
          value: this.raw,
          max_upload_text: "20",
          report_threshold_text: this.thresholdText,
        },
      ];
    if (
      sql.includes("native_assert_report_threshold_authority") &&
      this.failAuthority
    )
      throw Object.assign(new Error("NATIVE_FORBIDDEN private source detail"), {
        code: "P0001",
      });
    if (sql.includes("INSERT INTO circles_admin.audit") && this.failAudit)
      throw new Error("synthetic audit failure");
    return { rows: rows as R[] };
  }
  release() {
    this.released = true;
  }
}
function fixture() {
  const client = new Client();
  const pool: AdminTransactionalPool = {
    connect: async () => client,
    query: client.query.bind(client),
  };
  return { client, pool };
}
const writes = (client: Client) =>
  client.calls.filter(c =>
    /INSERT INTO circles_admin\.(?:settings|audit)/.test(c.sql)
  );
beforeEach(() => {
  vi.stubEnv("CIRCLES_ADMIN_APP_ID", "threshold-fixture-app");
  for (const mock of Object.values(probes)) mock.mockReset();
  probes.threshold.mockResolvedValue({
    ready: true,
    contract: "circles-report-review-threshold-v1",
    threshold: 3,
    issues: [],
  });
  probes.authority.mockResolvedValue([]);
  probes.source.mockResolvedValue({ ready: true });
  probes.boundary.mockResolvedValue([]);
  probes.feature.mockResolvedValue({
    ready: false,
    contract: "circles-feature-settings-v2-admission",
    issues: ["No synthetic rollout receipt"],
  });
});
afterEach(() => vi.unstubAllEnvs());

describe("approved threshold central seam (synthetic metadata/transactions, not actual SQL)", () => {
  it.each([{ stepUpVerified: true as const }, { stepUpWindow: true as const }])(
    "updates threshold only with independent fresh source authority using %j",
    async options => {
      const { client, pool } = fixture();
      expect(
        await executeAdminAction(pool, actor, action(), id, false, options)
      ).toMatchObject({ idempotent: false });
      expect(probes.feature).not.toHaveBeenCalled();
      expect(probes.threshold).toHaveBeenCalledWith(client);
      expect(probes.authority).toHaveBeenCalledWith(client);
      expect(probes.source).toHaveBeenCalledWith(client, actor);
      const authority = client.calls.find(c =>
        c.sql.includes("native_assert_report_threshold_authority")
      );
      expect(authority?.values).toEqual([
        actor.operatorId,
        actor.openId,
        actor.sessionFingerprint,
        "threshold-fixture-app",
      ]);
      expect(
        client.calls.findIndex(c => c.sql.includes("FOR UPDATE"))
      ).toBeLessThan(client.calls.indexOf(authority!));
      const audit = client.calls.find(c =>
        c.sql.includes("INSERT INTO circles_admin.audit")
      );
      expect(JSON.parse(String(audit?.values?.[10]))).toEqual({
        reportThresholdChanged: true,
      });
      expect(writes(client)).toHaveLength(2);
      expect(client.calls.at(-1)?.sql).toBe("COMMIT");
      expect(client.released).toBe(true);
      expect(
        client.calls.some(c => /(?:DELETE|UPDATE)\s+circles_app\./.test(c.sql))
      ).toBe(false);
    }
  );
  it("does not turn legacy enforcement or client platform-admin booleans into threshold authority", async () => {
    const { client, pool } = fixture();
    await expect(
      executeAdminAction(
        pool,
        { ...actor, isPlatformAdmin: true },
        action(),
        id,
        true
      )
    ).rejects.toMatchObject({ status: 401 });
    expect(writes(client)).toEqual([]);
    expect(probes.threshold).not.toHaveBeenCalled();
  });
  it.each([0, 101, 1.5, NaN, Infinity])(
    "refuses invalid direct-service threshold %s before capability and writes",
    async value => {
      const { client, pool } = fixture();
      await expect(
        executeAdminAction(pool, actor, action(value), id, false, {
          stepUpVerified: true,
        })
      ).rejects.toMatchObject({ status: 400 });
      expect(probes.threshold).not.toHaveBeenCalled();
      expect(writes(client)).toEqual([]);
    }
  );
  it.each(["reader", "authority", "source", "runtime"])(
    "fails closed on fresh %s drift with safe error",
    async drift => {
      if (drift === "reader")
        probes.threshold.mockResolvedValue({
          ready: false,
          threshold: null,
          contract: "circles-report-review-threshold-v1",
          issues: ["private metadata"],
        });
      if (drift === "authority")
        probes.authority.mockResolvedValue(["private body"]);
      if (drift === "source") probes.source.mockResolvedValue({ ready: false });
      if (drift === "runtime")
        probes.boundary.mockResolvedValue(["private grant"]);
      const { client, pool } = fixture();
      await expect(
        executeAdminAction(pool, actor, action(), id, false, {
          stepUpVerified: true,
        })
      ).rejects.toMatchObject({ status: 409 });
      expect(writes(client)).toEqual([]);
      expect(client.calls.at(-1)?.sql).toBe("ROLLBACK");
    }
  );
  it("maps locked source demotion refusal to safe403 without a staged change", async () => {
    const { client, pool } = fixture();
    client.failAuthority = true;
    await expect(
      executeAdminAction(pool, actor, action(), id, false, {
        stepUpVerified: true,
      })
    ).rejects.toMatchObject({
      status: 403,
      message:
        "Current source-platform authority is required for report thresholds",
    });
    expect(writes(client)).toEqual([]);
  });
  it("refuses a fresh demoted operator before threshold probes", async () => {
    const { client, pool } = fixture();
    client.role = "analyst";
    await expect(
      executeAdminAction(pool, actor, action(), id, false, {
        stepUpVerified: true,
      })
    ).rejects.toMatchObject({ status: 403 });
    expect(probes.threshold).not.toHaveBeenCalled();
    expect(writes(client)).toEqual([]);
  });
  it.each(["3.0", null, undefined])(
    "treats raw threshold text %s repair as a gated change, never branding",
    async text => {
      const { client, pool } = fixture();
      client.thresholdText = text;
      await expect(
        executeAdminAction(pool, actor, action(3), id)
      ).rejects.toMatchObject({ status: 401 });
      expect(writes(client)).toEqual([]);
    }
  );
  it("leaves branding and its replay independent of the optional threshold contract", async () => {
    const { client, pool } = fixture();
    const branding = { ...action(3), value: { ...seed, appName: "Brand" } };
    await executeAdminAction(pool, actor, branding, id);
    expect(probes.threshold).not.toHaveBeenCalled();
    expect(
      JSON.parse(
        String(
          client.calls.find(c =>
            c.sql.includes("INSERT INTO circles_admin.audit")
          )?.values?.[10]
        )
      )
    ).toEqual({});
    client.prior = [
      {
        action: branding.type,
        target_id: "settings",
        request_digest: actionFingerprint(branding),
      },
    ];
    expect(await executeAdminAction(pool, actor, branding, id)).toMatchObject({
      idempotent: true,
    });
    expect(probes.source).not.toHaveBeenCalled();
  });
  it("requires fresh authority for marked receipt replay without reapplying the old threshold", async () => {
    const { client, pool } = fixture();
    client.prior = [
      {
        action: "settings.update",
        target_id: "settings",
        request_digest: actionFingerprint(action()),
        threshold_changed: true,
      },
    ];
    expect(
      await executeAdminAction(pool, actor, action(), id, false, {
        stepUpVerified: true,
      })
    ).toMatchObject({ idempotent: true });
    expect(writes(client)).toEqual([]);
    expect(
      client.calls.some(c =>
        c.sql.includes("native_assert_report_threshold_authority")
      )
    ).toBe(true);
    client.failAuthority = true;
    await expect(
      executeAdminAction(pool, actor, action(), id, false, {
        stepUpVerified: true,
      })
    ).rejects.toMatchObject({ status: 403 });
    expect(writes(client)).toEqual([]);
  });
  it("detects receipt payload collision before source-authority work", async () => {
    const { client, pool } = fixture();
    client.prior = [
      {
        action: "settings.update",
        target_id: "settings",
        request_digest: "different",
        threshold_changed: true,
      },
    ];
    await expect(
      executeAdminAction(pool, actor, action(), id, false, {
        stepUpVerified: true,
      })
    ).rejects.toMatchObject({ status: 409 });
    expect(probes.threshold).not.toHaveBeenCalled();
    expect(writes(client)).toEqual([]);
  });
  it("rolls back staged settings when the immutable audit fails", async () => {
    const { client, pool } = fixture();
    client.failAudit = true;
    await expect(
      executeAdminAction(pool, actor, action(), id, false, {
        stepUpVerified: true,
      })
    ).rejects.toThrow("synthetic audit failure");
    expect(writes(client)).toHaveLength(2);
    expect(client.calls.at(-1)?.sql).toBe("ROLLBACK");
    expect(client.calls.some(c => c.sql === "COMMIT")).toBe(false);
  });
  it("keeps G06 required when the same request changes a feature flag", async () => {
    const { client, pool } = fixture();
    const request = {
      ...action(),
      value: { ...action().value, maintenanceMode: true },
    };
    await expect(
      executeAdminAction(pool, actor, request, id, false, {
        stepUpVerified: true,
      })
    ).rejects.toMatchObject({ status: 409 });
    expect(probes.feature).toHaveBeenCalledOnce();
    expect(probes.threshold).not.toHaveBeenCalled();
    expect(writes(client)).toEqual([]);
  });
  it("advertises only safe threshold readiness after fresh whole-source checks", async () => {
    const { pool } = fixture();
    probes.source.mockResolvedValue({
      ready: false,
      issues: ["private source metadata"],
    });
    const snapshot = await loadAdminSnapshot(pool, actor);
    expect(snapshot.reportThresholdReadiness).toEqual({
      ready: false,
      contract: "circles-report-review-threshold-v1",
    });
    expect(JSON.stringify(snapshot)).not.toContain("private source metadata");
  });
});
