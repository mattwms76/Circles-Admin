// Author: Grok
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminAction, PlatformSettings } from "@shared/admin";
import {
  actionFingerprint,
  executeAdminAction,
  loadAdminSnapshot,
} from "./service";
import { readFeatureSettingsReadiness } from "./feature-settings-readiness";
import { inspectSourceParityStatus } from "./parity-service";
import { runtimeBoundaryIssues } from "./runtime-boundary";
import type {
  AdminIdentity,
  AdminTransactionClient,
  AdminTransactionalPool,
  QueryResult,
} from "./types";

vi.mock("./feature-settings-readiness", async importOriginal => ({
  ...(await importOriginal<typeof import("./feature-settings-readiness")>()),
  readFeatureSettingsReadiness: vi.fn(),
}));
vi.mock("./parity-service", () => ({ inspectSourceParityStatus: vi.fn() }));
vi.mock("./runtime-boundary", () => ({ runtimeBoundaryIssues: vi.fn() }));
const contract = "circles-feature-settings-v2-admission" as const;
const actor: AdminIdentity = {
  id: "17",
  operatorId: "52c7c3e4-1b50-4b15-9cc7-9d55b1db4b7b",
  name: "Synthetic",
  email: "admin@example.test",
  role: "admin",
  openId: "synthetic-operator",
  isPlatformAdmin: false,
  sessionFingerprint: "a".repeat(64),
  expiresAt: new Date(Date.now() + 60_000),
};
const settings: PlatformSettings = {
  appName: "Circles",
  supportEmail: "support@example.test",
  description: "Synthetic",
  registrationsOpen: true,
  circleCreationEnabled: true,
  liveStreamingEnabled: true,
  maintenanceMode: false,
  maxUploadMb: 20,
  reportThreshold: 3,
};
const id = "7f5c944b-4681-4ec5-b6d2-2b30f5c7c260";
const action = (value: PlatformSettings): AdminAction => ({
  type: "settings.update",
  value,
  note: "Synthetic review",
});
type Row = Record<string, unknown>;
class Client implements AdminTransactionClient {
  calls: { sql: string; values?: readonly unknown[] }[] = [];
  released = false;
  currentRole: string | null = "admin";
  prior: Row[] = [];
  failAudit = false;
  constructor(
    readonly raw: unknown,
    readonly maxText: unknown
  ) {}
  async query<R extends Row = Row>(
    sql: string,
    values?: readonly unknown[]
  ): Promise<QueryResult<R>> {
    this.calls.push({ sql, values });
    let result: Row[] = [];
    if (
      sql.includes("FROM circles_admin.operators WHERE id") ||
      sql.includes("JOIN circles_admin.sessions s")
    )
      result =
        this.currentRole === null
          ? []
          : [
              {
                id: actor.operatorId,
                operator_id: actor.operatorId,
                open_id: actor.openId,
                name: actor.name,
                role: this.currentRole,
              },
            ];
    if (sql.includes("FROM circles_admin.audit")) result = this.prior;
    if (sql.includes("FROM circles_admin.settings"))
      result = [
        {
          value: this.raw,
          max_upload_text: this.maxText,
          report_threshold_text:
            this.raw &&
            typeof this.raw === "object" &&
            "reportThreshold" in this.raw
              ? String(this.raw.reportThreshold)
              : null,
        },
      ];
    if (sql.includes("INSERT INTO circles_admin.audit") && this.failAudit)
      throw new Error("synthetic audit failure");
    return { rows: result as R[] };
  }
  release() {
    this.released = true;
  }
}
function fixture(raw: unknown = settings, ...maxText: unknown[]) {
  const client = new Client(raw, maxText.length ? maxText[0] : "20");
  const pool: AdminTransactionalPool = {
    connect: async () => client,
    query: client.query.bind(client),
  };
  return { client, pool };
}
function writes(client: Client) {
  return client.calls.filter(
    c =>
      c.sql.includes("INSERT INTO circles_admin.settings") ||
      c.sql.includes("INSERT INTO circles_admin.audit")
  );
}
const feature = vi.mocked(readFeatureSettingsReadiness);
const source = vi.mocked(inspectSourceParityStatus);
const boundary = vi.mocked(runtimeBoundaryIssues);
beforeEach(() => {
  vi.stubEnv("CIRCLES_ADMIN_APP_ID", "feature-settings-synthetic-app");
  feature.mockReset().mockResolvedValue({
    ready: false,
    contract,
    issues: ["Synthetic not accepted"],
  });
  source
    .mockReset()
    .mockResolvedValue({ ready: true } as Awaited<
      ReturnType<typeof inspectSourceParityStatus>
    >);
  boundary.mockReset().mockResolvedValue([]);
});
afterEach(() => vi.unstubAllEnvs());

describe("feature settings locked service seam (mock transactions, not actual SQL)", () => {
  it("allows valid branding-only unchanged raw five values without rollout/source probes", async () => {
    const { client, pool } = fixture();
    await expect(
      executeAdminAction(
        pool,
        actor,
        action({ ...settings, appName: "Brand" }),
        id
      )
    ).resolves.toMatchObject({ idempotent: false });
    expect(feature).not.toHaveBeenCalled();
    expect(source).not.toHaveBeenCalled();
    expect(boundary).not.toHaveBeenCalled();
    expect(writes(client)).toHaveLength(2);
    expect(
      client.calls.some(
        c => c.sql.includes("max_upload_text") && c.sql.includes("FOR UPDATE")
      )
    ).toBe(true);
  });
  it.each([
    [null, null],
    [[], null],
    [{}, null],
    [{ ...settings, maintenanceMode: "false" }, "20"],
    [{ ...settings, registrationsOpen: undefined }, "20"],
    [{ ...settings, maxUploadMb: "20" }, "20"],
    [settings, "20.0"],
    [settings, "2e1"],
    [settings, undefined],
  ])(
    "does not bypass readiness for missing/malformed/raw decimal repairs %j",
    async (raw, maxText) => {
      const { client, pool } = fixture(raw, maxText);
      await expect(
        executeAdminAction(
          pool,
          actor,
          action({ ...settings, appName: "Brand" }),
          id,
          true,
          { stepUpVerified: true }
        )
      ).rejects.toMatchObject({ status: 409 });
      expect(feature).toHaveBeenCalledOnce();
      expect(writes(client)).toEqual([]);
      expect(client.calls.at(-1)?.sql).toBe("ROLLBACK");
    }
  );
  it.each([
    { registrationsOpen: false },
    { circleCreationEnabled: false },
    { liveStreamingEnabled: false },
    { maintenanceMode: true },
    { maxUploadMb: 1 },
  ])(
    "gates every actual feature change %j despite the legacy opt-in",
    async change => {
      const { client, pool } = fixture();
      await expect(
        executeAdminAction(
          pool,
          actor,
          action({ ...settings, ...change }),
          id,
          true,
          { stepUpVerified: true }
        )
      ).rejects.toMatchObject({ status: 409 });
      expect(feature).toHaveBeenCalledWith(
        client,
        expect.objectContaining({ acceptance: null, expected: null })
      );
      expect(writes(client)).toEqual([]);
    }
  );
  it("keeps the independent unavailable threshold gate and never asks G06 to enable it", async () => {
    const { pool } = fixture();
    feature.mockResolvedValue({ ready: true, contract, issues: [] });
    await expect(
      executeAdminAction(
        pool,
        actor,
        action({ ...settings, reportThreshold: 4 }),
        id,
        false,
        { stepUpVerified: true }
      )
    ).rejects.toMatchObject({
      status: 409,
      message:
        "Report threshold updates are unavailable under the approved contract",
    });
    expect(feature).not.toHaveBeenCalled();
  });
  it.each([0, 21, 1.5, NaN, Infinity])(
    "rejects direct-service noninteger/out-of-cap upload %s",
    async maxUploadMb => {
      const { client, pool } = fixture();
      await expect(
        executeAdminAction(
          pool,
          actor,
          action({ ...settings, maxUploadMb }),
          id,
          false,
          { stepUpVerified: true }
        )
      ).rejects.toMatchObject({ status: 400 });
      expect(writes(client)).toEqual([]);
      expect(feature).not.toHaveBeenCalled();
    }
  );
  it("requires trusted existing step-up/window evidence after a ready G06 check", async () => {
    feature.mockResolvedValue({ ready: true, contract, issues: [] });
    const { client, pool } = fixture();
    await expect(
      executeAdminAction(
        pool,
        actor,
        action({ ...settings, maintenanceMode: true }),
        id,
        true
      )
    ).rejects.toMatchObject({ status: 401 });
    expect(writes(client)).toEqual([]);
    expect(source).not.toHaveBeenCalled();
  });
  it.each([{ stepUpVerified: true as const }, { stepUpWindow: true as const }])(
    "uses fresh same-client checks while locked with %j",
    async options => {
      feature.mockResolvedValue({ ready: true, contract, issues: [] });
      const { client, pool } = fixture();
      feature.mockImplementation(async checked => {
        expect(checked).toBe(client);
        expect(client.calls.at(-1)?.sql).toContain("FOR UPDATE");
        expect(client.calls[0]?.sql).toBe(
          "BEGIN ISOLATION LEVEL READ COMMITTED"
        );
        return { ready: true, contract, issues: [] };
      });
      await executeAdminAction(
        pool,
        actor,
        action({ ...settings, maxUploadMb: 1 }),
        id,
        false,
        options
      );
      expect(source).toHaveBeenCalledWith(client, actor);
      expect(boundary).toHaveBeenCalledWith(client);
      expect(writes(client)).toHaveLength(2);
      expect(client.calls.at(-1)?.sql).toBe("COMMIT");
      expect(
        client.calls.filter(c =>
          c.sql.includes("FROM circles_admin.operators WHERE id")
        )
      ).toHaveLength(2);
    }
  );
  it.each(["source", "boundary"])(
    "fails closed for fresh %s drift without exposing metadata",
    async drift => {
      feature.mockResolvedValue({ ready: true, contract, issues: [] });
      if (drift === "source")
        source.mockResolvedValue({
          ready: false,
          issues: ["private source hash"],
        } as Awaited<ReturnType<typeof inspectSourceParityStatus>>);
      else boundary.mockResolvedValue(["private runtime hash"]);
      const { client, pool } = fixture();
      await expect(
        executeAdminAction(
          pool,
          actor,
          action({ ...settings, maxUploadMb: 1 }),
          id,
          false,
          { stepUpVerified: true }
        )
      ).rejects.toMatchObject({
        status: 409,
        message:
          "Feature setting updates are unavailable until external integration is verified",
      });
      expect(writes(client)).toEqual([]);
    }
  );
  it("does not cache successful readiness between changed mutations", async () => {
    feature
      .mockResolvedValueOnce({ ready: true, contract, issues: [] })
      .mockResolvedValueOnce({ ready: false, contract, issues: ["drift"] });
    const one = fixture();
    const two = fixture();
    await executeAdminAction(
      one.pool,
      actor,
      action({ ...settings, maxUploadMb: 1 }),
      id,
      false,
      { stepUpVerified: true }
    );
    await expect(
      executeAdminAction(
        two.pool,
        actor,
        action({ ...settings, maxUploadMb: 2 }),
        id,
        false,
        { stepUpVerified: true }
      )
    ).rejects.toMatchObject({ status: 409 });
    expect(feature).toHaveBeenCalledTimes(2);
    expect(writes(two.client)).toEqual([]);
  });
  it("rechecks current authority at the locked feature seam", async () => {
    const { client, pool } = fixture();
    feature.mockImplementation(async () => {
      client.currentRole = "analyst";
      return { ready: true, contract, issues: [] };
    });
    await expect(
      executeAdminAction(
        pool,
        actor,
        action({ ...settings, maxUploadMb: 1 }),
        id,
        false,
        { stepUpVerified: true }
      )
    ).rejects.toMatchObject({ status: 403 });
    expect(writes(client)).toEqual([]);
    expect(source).not.toHaveBeenCalled();
  });
  it("rolls back a staged setting when its immutable audit insert fails", async () => {
    feature.mockResolvedValue({ ready: true, contract, issues: [] });
    const { client, pool } = fixture();
    client.failAudit = true;
    await expect(
      executeAdminAction(
        pool,
        actor,
        action({ ...settings, maxUploadMb: 1 }),
        id,
        false,
        { stepUpVerified: true }
      )
    ).rejects.toThrow("synthetic audit failure");
    expect(writes(client)).toHaveLength(2);
    expect(client.calls.at(-1)?.sql).toBe("ROLLBACK");
    expect(client.calls.some(c => c.sql === "COMMIT")).toBe(false);
  });
  it("acknowledges an exact prior receipt without repeating feature/source checks or writes", async () => {
    const requested = action({ ...settings, maxUploadMb: 1 });
    const { client, pool } = fixture();
    client.prior = [
      {
        action: requested.type,
        target_id: "settings",
        request_digest: actionFingerprint(requested),
      },
    ];
    await expect(
      executeAdminAction(pool, actor, requested, id)
    ).resolves.toMatchObject({ idempotent: true });
    expect(feature).not.toHaveBeenCalled();
    expect(writes(client)).toEqual([]);
    client.prior[0].request_digest = "different";
    await expect(
      executeAdminAction(pool, actor, requested, id)
    ).rejects.toMatchObject({ status: 409 });
  });
  it("projects only safe readiness and fails closed after authorized snapshot read", async () => {
    feature.mockResolvedValue({
      ready: false,
      contract,
      issues: ["private receipt deployment hash"],
    });
    const { client, pool } = fixture();
    const snapshot = await loadAdminSnapshot(pool, actor);
    expect(snapshot.featureSettings).toEqual({ ready: false, contract });
    expect(JSON.stringify(snapshot)).not.toContain(
      "private receipt deployment hash"
    );
    expect(feature).toHaveBeenCalledWith(client, expect.any(Object));
    client.currentRole = null;
    feature.mockClear();
    await expect(loadAdminSnapshot(pool, actor)).rejects.toMatchObject({
      status: 403,
    });
    expect(feature).not.toHaveBeenCalled();
  });
});
