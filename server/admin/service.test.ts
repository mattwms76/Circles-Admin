// Author: Grok
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlatformSettings } from "@shared/admin";
import { executeAdminAction, loadAdminSnapshot } from "./service";
import type {
  AdminIdentity,
  AdminTransactionClient,
  AdminTransactionalPool,
  QueryResult,
} from "./types";

const actor: AdminIdentity = {
  id: "17",
  operatorId: "52c7c3e4-1b50-4b15-9cc7-9d55b1db4b7b",
  name: "Admin",
  email: "admin@example.test",
  role: "admin",
  openId: "operator-open-id",
  isPlatformAdmin: true,
  sessionFingerprint: "a".repeat(64),
  expiresAt: new Date(Date.now() + 60_000),
};

const settings: PlatformSettings = {
  appName: "Circles",
  supportEmail: "support@example.test",
  description: "Configuration",
  registrationsOpen: true,
  circleCreationEnabled: true,
  liveStreamingEnabled: true,
  maintenanceMode: false,
  maxUploadMb: 20,
  reportThreshold: 3,
};

const SNAPSHOT_APP_ID = "circles-admin-snapshot-unit";

beforeEach(() => {
  vi.stubEnv("CIRCLES_ADMIN_APP_ID", SNAPSHOT_APP_ID);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

class MockClient implements AdminTransactionClient {
  calls: Array<{ sql: string; values: readonly unknown[] | undefined }> = [];
  released = false;
  constructor(
    private readonly responder: (sql: string) => Record<string, unknown>[]
  ) {}
  async query<Row extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    values?: readonly unknown[]
  ): Promise<QueryResult<Row>> {
    this.calls.push({ sql, values });
    return { rows: this.responder(sql) as Row[] };
  }
  release() {
    this.released = true;
  }
}

function poolFor(responder: (sql: string) => Record<string, unknown>[]): {
  pool: AdminTransactionalPool;
  client: MockClient;
  connectCalls: () => number;
} {
  const client = new MockClient(responder);
  let connections = 0;
  return {
    pool: {
      connect: async () => {
        connections += 1;
        return client;
      },
      query: client.query.bind(client),
    },
    client,
    connectCalls: () => connections,
  };
}

function liveActor(role = "admin"): Record<string, unknown>[] {
  return [{ id: actor.operatorId, name: "Admin", role }];
}

describe("admin action transactions", () => {
  it.each([
    { type: "user.status", id: "42", value: "suspended", note: "Policy" },
    { type: "user.verify", id: "42", value: true, note: "Policy" },
    { type: "circle.status", id: "9", value: "paused", note: "Policy" },
    { type: "post.status", id: "11", value: "removed", note: "Policy" },
    {
      type: "report.resolve",
      id: "11",
      value: "resolved",
      note: "Legacy overlay retirement",
    },
    { type: "stream.end", id: "7", note: "Policy" },
  ] as const)(
    "retires %s before connecting, auditing, or writing an overlay even when enforcement is true",
    async action => {
      const { pool, client, connectCalls } = poolFor(() => []);
      await expect(
        executeAdminAction(pool, actor, action, requestId(), true)
      ).rejects.toMatchObject({ status: 410 });
      expect(connectCalls()).toBe(0);
      expect(client.calls).toHaveLength(0);
      expect(
        client.calls.some(call =>
          call.sql.includes("INSERT INTO circles_admin.audit")
        )
      ).toBe(false);
      expect(
        client.calls.some(call =>
          call.sql.includes("INSERT INTO circles_admin.entity_state")
        )
      ).toBe(false);
      expect(client.released).toBe(false);
    }
  );

  it("allows branding-only settings updates after locking and comparing the valid raw row", async () => {
    const { pool, client } = poolFor(sql => {
      if (sql.includes("FROM circles_admin.operators WHERE id"))
        return liveActor();
      if (sql.includes("FROM circles_admin.audit")) return [];
      if (sql.includes("FROM circles_admin.settings"))
        return [
          {
            value: settings,
            max_upload_text: "20",
            report_threshold_text: "3",
          },
        ];
      return [];
    });
    const result = await executeAdminAction(
      pool,
      actor,
      {
        type: "settings.update",
        value: { ...settings, appName: "Rebranded Circles" },
        note: "Update branding",
      },
      requestId(),
      false
    );
    expect(result).toMatchObject({ enforcement: "not-applicable" });
    expect(
      client.calls.some(call =>
        call.sql.includes(
          "value->>'maxUploadMb' AS max_upload_text, value->>'reportThreshold' AS report_threshold_text FROM circles_admin.settings WHERE singleton = true LIMIT 1 FOR UPDATE"
        )
      )
    ).toBe(true);
    expect(
      client.calls.some(call =>
        call.sql.includes("INSERT INTO circles_admin.settings")
      )
    ).toBe(true);
  });

  it("requires independent rollout or fresh threshold authority despite legacy enforcement", async () => {
    for (const value of [
      { ...settings, maintenanceMode: true },
      { ...settings, reportThreshold: 4 },
    ]) {
      const { pool, client } = poolFor(sql => {
        if (sql.includes("FROM circles_admin.operators WHERE id"))
          return liveActor();
        if (sql.includes("FROM circles_admin.audit")) return [];
        if (sql.includes("FROM circles_admin.settings"))
          return [
            {
              value: settings,
              max_upload_text: "20",
              report_threshold_text: "3",
            },
          ];
        return [];
      });
      await expect(
        executeAdminAction(
          pool,
          actor,
          {
            type: "settings.update",
            value,
            note: "Attempt unsupported toggle",
          },
          requestId(),
          true
        )
      ).rejects.toMatchObject({
        status: value.reportThreshold === 4 ? 401 : 409,
      });
      expect(
        client.calls.some(call =>
          call.sql.includes("INSERT INTO circles_admin.settings")
        )
      ).toBe(false);
      expect(
        client.calls.some(call =>
          call.sql.includes("INSERT INTO circles_admin.audit")
        )
      ).toBe(false);
    }
  });

  it("refuses an unknown source identity without inserting a new linked operator", async () => {
    const { pool, client } = poolFor(sql => {
      if (sql.includes("FROM circles_admin.operators WHERE id"))
        return liveActor();
      if (sql.includes("FROM circles_admin.audit")) return [];
      if (sql.includes("source_user_id_for_open_id")) return [];
      return [];
    });
    await expect(
      executeAdminAction(
        pool,
        actor,
        {
          type: "operator.save",
          value: {
            name: "Unlinked",
            email: "unlinked@example.test",
            openId: "unlinked-source",
            role: "analyst",
          },
          note: "Check source link",
        },
        requestId(),
        false
      )
    ).rejects.toMatchObject({ status: 409 });
    expect(
      client.calls.some(call =>
        /(?:INSERT|UPDATE)\s+circles_admin\.operators/i.test(call.sql)
      )
    ).toBe(false);
  });

  it("allows an admin to create a lower-ranked unbound operator only for an exact source identity", async () => {
    const { pool, client } = poolFor(sql => {
      if (sql.includes("FROM circles_admin.operators WHERE id"))
        return liveActor();
      if (sql.includes("FROM circles_admin.audit")) return [];
      if (sql.includes("source_user_id_for_open_id")) return [{ id: "42" }];
      if (sql.includes("SELECT id FROM circles_admin.operators WHERE open_id"))
        return [];
      return [];
    });
    const result = await executeAdminAction(
      pool,
      actor,
      {
        type: "operator.save",
        value: {
          name: "Linked Moderator",
          email: "moderator@example.test",
          openId: "existing-source-open-id",
          role: "moderator",
        },
        note: "Provision reviewed source operator",
      },
      requestId(),
      false
    );
    expect(result).toMatchObject({
      action: "operator.save",
      enforcement: "not-applicable",
      idempotent: false,
    });
    const insert = client.calls.find(call =>
      call.sql.includes("INSERT INTO circles_admin.operators")
    );
    expect(insert?.values).toEqual(
      expect.arrayContaining([
        "Linked Moderator",
        "moderator@example.test",
        "existing-source-open-id",
        "moderator",
      ])
    );
    expect(client.calls.some(call => call.sql.includes("auth_subjects"))).toBe(
      false
    );
  });

  it("rejects operator self-edits before target or source identity SQL", async () => {
    const owner = { ...actor, role: "owner" as const };
    const { pool, client } = poolFor(sql =>
      sql.includes("FROM circles_admin.operators WHERE id")
        ? [{ id: owner.operatorId, name: "Owner", role: "owner" }]
        : []
    );
    await expect(
      executeAdminAction(
        pool,
        owner,
        {
          type: "operator.save",
          id: owner.operatorId,
          value: {
            name: "Changed Owner",
            email: "owner@example.test",
            openId: "operator-open-id",
            role: "owner",
          },
          note: "Attempt self change",
        },
        requestId(),
        false
      )
    ).rejects.toMatchObject({ status: 403 });
    expect(
      client.calls.some(call =>
        call.sql.includes("SELECT role, open_id FROM circles_admin.operators")
      )
    ).toBe(false);
    expect(
      client.calls.some(call => call.sql.includes("source_user_id_for_open_id"))
    ).toBe(false);
  });

  it("rejects an existing operator source identity switch before source lookup or update", async () => {
    const owner = { ...actor, role: "owner" as const };
    const otherOperatorId = "4d05f170-d8ed-4204-80b2-d444d8e1b935";
    const { pool, client } = poolFor(sql => {
      if (sql.includes("SELECT role, open_id FROM circles_admin.operators"))
        return [{ role: "analyst", open_id: "approved-source" }];
      if (sql.includes("FROM circles_admin.operators WHERE id"))
        return [{ id: owner.operatorId, name: "Owner", role: "owner" }];
      if (sql.includes("FROM circles_admin.audit")) return [];
      return [];
    });
    await expect(
      executeAdminAction(
        pool,
        owner,
        {
          type: "operator.save",
          id: otherOperatorId,
          value: {
            name: "Operator",
            email: "operator@example.test",
            openId: "switched-source",
            role: "analyst",
          },
          note: "Attempt identity switch",
        },
        requestId(),
        false
      )
    ).rejects.toMatchObject({ status: 409 });
    expect(
      client.calls.some(call => call.sql.includes("source_user_id_for_open_id"))
    ).toBe(false);
    expect(
      client.calls.some(call =>
        /UPDATE\s+circles_admin\.operators/i.test(call.sql)
      )
    ).toBe(false);
  });
});

describe("admin-local snapshot projection", () => {
  it("returns only bounded control-plane records, explicit source-private flags, and the authenticated operator UUID", async () => {
    const { pool, client } = poolFor(sql => {
      if (sql.includes("JOIN circles_admin.sessions s")) {
        return [
          {
            operator_id: actor.operatorId,
            name: "Admin",
            open_id: actor.openId,
            role: "admin",
          },
        ];
      }
      if (sql.includes("FROM circles_admin.operators")) {
        return [
          {
            id: actor.operatorId,
            name: "Admin",
            email: "admin@example.test",
            open_id: "operator-open-id",
            role: "admin",
            status: "active",
            last_active_at: "2026-10-24T10:00:00.000Z",
          },
        ];
      }
      if (sql.includes("FROM circles_admin.audit")) return [];
      if (sql.includes("FROM circles_admin.settings"))
        return [
          {
            value: settings,
            max_upload_text: "20",
            report_threshold_text: "3",
          },
        ];
      return [];
    });
    const snapshot = await loadAdminSnapshot(pool, actor);

    expect(snapshot).toMatchObject({
      actor: {
        id: actor.id,
        openId: actor.openId,
        operatorId: actor.operatorId,
      },
      users: [],
      circles: [],
      posts: [],
      reports: [],
      streams: [],
      analytics: [],
      totals: null,
      source: {
        status: "unavailable",
        projection: "private-projection",
        readReady: false,
        writesReady: false,
        workspacePath: "/data",
      },
      connection: {
        mode: "live",
        ready: true,
        writesReady: true,
      },
    });
    expect(snapshot.team).toHaveLength(1);
    const authority = client.calls.find(call =>
      call.sql.includes("JOIN circles_admin.sessions s")
    );
    expect(authority?.sql).toContain("s.app_id = $4");
    // Read projections take a shared lock: they must exclude a concurrent
    // revoke or role change, but not each other.
    expect(authority?.sql).toContain("FOR SHARE OF o, s");
    expect(authority?.sql).not.toContain("FOR UPDATE OF o, s");
    expect(authority?.values).toEqual([
      actor.operatorId,
      actor.openId,
      actor.sessionFingerprint,
      SNAPSHOT_APP_ID,
    ]);
    expect(client.calls[0]?.sql).toBe("BEGIN ISOLATION LEVEL READ COMMITTED");
    expect(client.calls.at(-1)?.sql).toBe("COMMIT");
    expect(
      client.calls.some(call => /(?:FROM|JOIN)\s+circles_app\./i.test(call.sql))
    ).toBe(false);
    expect(
      client.calls.some(
        call =>
          call.sql.includes("circles_admin.report_reviews") ||
          call.sql.includes("native_report_review_allowed")
      )
    ).toBe(false);
  });

  it("keeps local control-plane readiness distinct from source availability for a non-writing analyst", async () => {
    const analyst = {
      ...actor,
      id: "3",
      operatorId: "84c7c3e4-1b50-4b15-9cc7-9d55b1db4b7b",
      name: "Analyst",
      role: "analyst" as const,
      openId: "analyst-open-id",
      isPlatformAdmin: false,
    };
    const { pool, client } = poolFor(sql =>
      sql.includes("JOIN circles_admin.sessions s")
        ? [
            {
              operator_id: analyst.operatorId,
              name: analyst.name,
              open_id: analyst.openId,
              role: "analyst",
            },
          ]
        : []
    );
    const snapshot = await loadAdminSnapshot(pool, analyst);
    expect(snapshot.team).toEqual([]);
    expect(snapshot.audit).toEqual([]);
    expect(snapshot.connection).toMatchObject({
      ready: true,
      writesReady: false,
    });
    expect(snapshot.source).toMatchObject({
      status: "unavailable",
      readReady: false,
      writesReady: false,
    });
    expect(
      client.calls.some(call => /(?:FROM|JOIN)\s+circles_app\./i.test(call.sql))
    ).toBe(false);
  });

  it("returns moderator audit summaries with identity, target ID, and note redacted in SQL", async () => {
    const moderator = {
      ...actor,
      id: "8",
      name: "Moderator",
      role: "moderator" as const,
      openId: "moderator-open-id",
      isPlatformAdmin: false,
    };
    const { pool, client } = poolFor(sql => {
      if (sql.includes("JOIN circles_admin.sessions s")) {
        return [
          {
            operator_id: moderator.operatorId,
            name: moderator.name,
            open_id: moderator.openId,
            role: "moderator",
          },
        ];
      }
      if (sql.includes("FROM circles_admin.audit")) {
        return [
          {
            id: "00000000-0000-4000-8000-000000000001",
            actor_name: "",
            actor_role: "admin",
            action: "post.status",
            target_kind: "post",
            target_id: "",
            note: "Audit details are redacted",
            created_at: "2026-10-24T10:00:00.000Z",
          },
        ];
      }
      return [];
    });
    const snapshot = await loadAdminSnapshot(pool, moderator);
    expect(snapshot.audit).toMatchObject([
      {
        actor: "",
        action: "post.status",
        target: "post",
        targetId: "",
        note: "Audit details are redacted",
      },
    ]);
    const auditQuery = client.calls.find(call =>
      call.sql.includes("FROM circles_admin.audit")
    );
    expect(auditQuery?.sql).toContain("''::text AS actor_name");
    expect(auditQuery?.sql).toContain("''::text AS target_id");
    expect(auditQuery?.sql).toContain("'Audit details are redacted'::text");
  });

  it("rejects a revoked durable session before team, audit, or settings projection", async () => {
    const { pool, client } = poolFor(sql =>
      sql.includes("JOIN circles_admin.sessions s") ? [] : []
    );

    await expect(loadAdminSnapshot(pool, actor)).rejects.toMatchObject({
      status: 403,
    });

    expect(
      client.calls.some(call =>
        call.sql.includes("FROM circles_admin.operators ORDER BY")
      )
    ).toBe(false);
    expect(
      client.calls.some(call => call.sql.includes("FROM circles_admin.audit"))
    ).toBe(false);
    expect(
      client.calls.some(call =>
        call.sql.includes("FROM circles_admin.settings")
      )
    ).toBe(false);
    expect(client.calls.at(-1)?.sql).toBe("ROLLBACK");
  });

  it("projects only the fresh analyst role after an outer owner session is demoted", async () => {
    const staleOwner = { ...actor, role: "owner" as const };
    const { pool, client } = poolFor(sql => {
      if (sql.includes("JOIN circles_admin.sessions s")) {
        return [
          {
            operator_id: staleOwner.operatorId,
            name: "Current analyst",
            open_id: staleOwner.openId,
            role: "analyst",
          },
        ];
      }
      if (sql.includes("FROM circles_admin.settings"))
        return [
          {
            value: settings,
            max_upload_text: "20",
            report_threshold_text: "3",
          },
        ];
      return [];
    });

    const snapshot = await loadAdminSnapshot(pool, staleOwner);

    expect(snapshot.actor).toMatchObject({
      name: "Current analyst",
      role: "analyst",
      operatorId: staleOwner.operatorId,
    });
    expect(snapshot.team).toEqual([]);
    expect(snapshot.audit).toEqual([]);
    expect(snapshot.settings.supportEmail).toBe("");
    expect(snapshot.connection.writesReady).toBe(false);
    expect(
      client.calls.some(call =>
        call.sql.includes("FROM circles_admin.operators ORDER BY")
      )
    ).toBe(false);
    expect(
      client.calls.some(call => call.sql.includes("FROM circles_admin.audit"))
    ).toBe(false);
  });
});

function requestId(): string {
  return "7f5c944b-4681-4ec5-b6d2-2b30f5c7c260";
}

describe("sensitive administrative action alerting", () => {
  const revokeAction = {
    type: "operator.revoke" as const,
    id: "8f1d2b3c-1111-4222-8333-444455556666",
    note: "Offboarding",
  };

  it("alerts when an operator is revoked", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { pool } = poolFor(sql => {
      if (sql.includes("status = 'active'")) return liveActor("owner");
      if (sql.includes("role FROM circles_admin.operators WHERE id"))
        return [{ role: "moderator" }];
      if (sql.includes("BEGIN") || sql.includes("COMMIT")) return [];
      if (sql.includes("ROLLBACK")) return [];
      return [];
    });
    const result = await executeAdminAction(
      pool,
      { ...actor, role: "owner" },
      revokeAction,
      requestId(),
      false
    );
    expect(result.idempotent).toBe(false);
    const call = warn.mock.calls.find(args =>
      String(args[0]).includes("Circles admin sensitive action")
    );
    expect(call).toBeTruthy();
    const event = JSON.parse(String(call?.[1]));
    expect(event).toMatchObject({
      kind: "operator.revoke",
      actorOperatorId: actor.operatorId,
      targetOperatorId: revokeAction.id,
    });
    warn.mockRestore();
  });

  it("alerts with both roles when an operator role changes", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { pool } = poolFor(sql => {
      if (sql.includes("status = 'active'")) return liveActor("owner");
      if (sql.includes("role, open_id FROM circles_admin.operators"))
        return [{ role: "moderator", open_id: "operator-open-id" }];
      if (sql.includes("source_user_id_for_open_id")) return [{ id: "42" }];
      if (sql.includes("BEGIN") || sql.includes("COMMIT")) return [];
      if (sql.includes("ROLLBACK")) return [];
      return [];
    });
    await executeAdminAction(
      pool,
      { ...actor, role: "owner" },
      {
        type: "operator.save",
        id: revokeAction.id,
        value: {
          name: "Moderator",
          email: "moderator@example.test",
          openId: "operator-open-id",
          role: "analyst",
        },
        note: "Downgrade",
      },
      requestId(),
      false
    );
    const event = JSON.parse(
      String(
        warn.mock.calls.find(args =>
          String(args[0]).includes("Circles admin sensitive action")
        )?.[1]
      )
    );
    expect(event.kind).toBe("operator.role-change");
    warn.mockRestore();
  });

  it("does not alert for a rename without a role change", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { pool } = poolFor(sql => {
      if (sql.includes("status = 'active'")) return liveActor("owner");
      if (sql.includes("role, open_id FROM circles_admin.operators"))
        return [{ role: "moderator", open_id: "operator-open-id" }];
      if (sql.includes("source_user_id_for_open_id")) return [{ id: "42" }];
      if (sql.includes("BEGIN") || sql.includes("COMMIT")) return [];
      if (sql.includes("ROLLBACK")) return [];
      return [];
    });
    await executeAdminAction(
      pool,
      { ...actor, role: "owner" },
      {
        type: "operator.save",
        id: revokeAction.id,
        value: {
          name: "Renamed Moderator",
          email: "moderator@example.test",
          openId: "operator-open-id",
          role: "moderator",
        },
        note: "Rename",
      },
      requestId(),
      false
    );
    expect(
      warn.mock.calls.some(args =>
        String(args[0]).includes("Circles admin sensitive action")
      )
    ).toBe(false);
    warn.mockRestore();
  });

  it("does not alert when the transaction fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { pool } = poolFor(sql => {
      if (sql.includes("status = 'active'")) return liveActor("owner");
      if (sql.includes("role FROM circles_admin.operators WHERE id"))
        return [{ role: "moderator" }];
      if (sql.includes("BEGIN") || sql.includes("ROLLBACK")) return [];
      if (sql.includes("INSERT INTO circles_admin.audit"))
        throw Object.assign(new Error("connection terminated"), {
          code: "57P01",
        });
      return [];
    });
    await expect(
      executeAdminAction(
        pool,
        { ...actor, role: "owner" },
        revokeAction,
        requestId(),
        false
      )
    ).rejects.toMatchObject({ code: "57P01" });
    expect(
      warn.mock.calls.some(args =>
        String(args[0]).includes("Circles admin sensitive action")
      )
    ).toBe(false);
    warn.mockRestore();
  });
});

describe("admin action serialization retry and idempotent replay", () => {
  const action = {
    type: "settings.update" as const,
    value: { ...settings, appName: "Renamed" },
    note: "Rename",
  };

  it("retries a serialization failure instead of surfacing a 409", async () => {
    let attempts = 0;
    const { pool } = poolFor(sql => {
      if (sql.includes("BEGIN")) {
        attempts += 1;
        if (attempts === 1) {
          throw Object.assign(new Error("could not serialize"), {
            code: "40001",
          });
        }
        return [];
      }
      if (sql.includes("status = 'active'")) return liveActor("admin");
      if (sql.includes("FROM circles_admin.audit")) return [];
      if (sql.includes("FROM circles_admin.settings"))
        return [
          {
            value: settings,
            max_upload_text: "20",
            report_threshold_text: "3",
          },
        ];
      return [];
    });
    const result = await executeAdminAction(
      pool,
      actor,
      action,
      requestId(),
      true
    );
    expect(result.action).toBe("settings.update");
    expect(attempts).toBe(2);
  });

  it("returns the recorded result when a concurrent duplicate commits first", async () => {
    const first = poolFor(sql => {
      if (sql.includes("BEGIN")) return [];
      if (sql.includes("status = 'active'")) return liveActor("admin");
      if (sql.includes("FROM circles_admin.audit")) return [];
      if (sql.includes("FROM circles_admin.settings"))
        return [
          {
            value: settings,
            max_upload_text: "20",
            report_threshold_text: "3",
          },
        ];
      if (sql.includes("INSERT INTO circles_admin.audit")) {
        throw Object.assign(new Error("duplicate key"), {
          code: "23505",
          constraint: "audit_actor_operator_id_request_id_key",
        });
      }
      return [];
    });
    const recovery = poolFor(sql => {
      if (sql.includes("status = 'active'")) return liveActor("admin");
      if (sql.includes("FROM circles_admin.audit")) {
        return [
          {
            action: action.type,
            target_id: "settings",
            request_digest: createHash("sha256")
              .update(JSON.stringify(stableForTest(action)), "utf8")
              .digest("hex"),
          },
        ];
      }
      return [];
    });
    let connections = 0;
    // The initial lookup is empty. Only the separately acquired recovery client
    // sees the winner, after the first client's mutation and audit error.
    const replayPool: AdminTransactionalPool = {
      connect: async () =>
        connections++ === 0 ? first.client : recovery.client,
      query: first.pool.query.bind(first.pool),
    };

    const result = await executeAdminAction(
      replayPool,
      actor,
      action,
      requestId(),
      true
    );
    expect(result).toMatchObject({
      idempotent: true,
      action: "settings.update",
    });
    expect(connections).toBe(2);
    expect(
      first.client.calls.some(call =>
        call.sql.includes("INSERT INTO circles_admin.audit")
      )
    ).toBe(true);
    expect(first.client.calls.at(-1)?.sql).toBe("ROLLBACK");
    expect(first.client.calls.some(call => call.sql === "COMMIT")).toBe(false);
    expect(recovery.client.calls.at(-1)?.sql).toBe("COMMIT");
    expect(first.client.released && recovery.client.released).toBe(true);
  });
});

describe("admin action idempotent replay payload binding", () => {
  const firstAction = {
    type: "operator.save" as const,
    value: {
      name: "Renamed",
      email: "renamed@example.test",
      openId: "renamed-source",
      role: "moderator" as const,
    },
    note: "Role change",
  };
  const differentAction = {
    type: "operator.revoke" as const,
    id: "8f1d2b3c-1111-4222-8333-444455556666",
    note: "Offboarding",
  };

  it("returns the recorded result when the same action replays on the same request id", async () => {
    const recorded = {
      action: firstAction.type,
      target_id: "8f1d2b3c-1111-4222-8333-444455556666",
      request_digest: null as string | null,
    };
    // Compute the digest the same way the service does for the replaying action.
    const { createHash } = await import("node:crypto");
    const digestOf = (value: unknown) =>
      createHash("sha256")
        .update(JSON.stringify(stableForTest(value)), "utf8")
        .digest("hex");
    recorded.request_digest = digestOf(firstAction);

    const { pool, client } = poolFor(sql => {
      if (sql.includes("status = 'active'")) return liveActor("owner");
      if (sql.includes("FROM circles_admin.audit WHERE actor_operator_id"))
        return [recorded];
      if (sql.includes("BEGIN") || sql.includes("COMMIT")) return [];
      if (sql.includes("ROLLBACK")) return [];
      return [];
    });
    const result = await executeAdminAction(
      pool,
      { ...actor, role: "owner" },
      firstAction,
      requestId(),
      true
    );
    expect(result).toMatchObject({
      idempotent: true,
      action: firstAction.type,
    });
    expect(
      client.calls.some(call =>
        call.sql.includes("INSERT INTO circles_admin.audit")
      )
    ).toBe(false);
  });

  it("rejects a reused request id that carries a different action", async () => {
    const { createHash } = await import("node:crypto");
    const digestOf = (value: unknown) =>
      createHash("sha256")
        .update(JSON.stringify(stableForTest(value)), "utf8")
        .digest("hex");
    const recorded = {
      action: firstAction.type,
      target_id: "8f1d2b3c-1111-4222-8333-444455556666",
      request_digest: digestOf(firstAction),
    };

    const { pool } = poolFor(sql => {
      if (sql.includes("status = 'active'")) return liveActor("owner");
      if (sql.includes("FROM circles_admin.audit WHERE actor_operator_id"))
        return [recorded];
      if (sql.includes("BEGIN") || sql.includes("COMMIT")) return [];
      if (sql.includes("ROLLBACK")) return [];
      return [];
    });
    await expect(
      executeAdminAction(
        pool,
        { ...actor, role: "owner" },
        differentAction,
        requestId(),
        true
      )
    ).rejects.toMatchObject({ status: 409 });
  });
});

function stableForTest(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableForTest);
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.keys(value as Record<string, unknown>)
        .sort()
        .map(key => [
          key,
          stableForTest((value as Record<string, unknown>)[key]),
        ])
    );
  }
  return value;
}
