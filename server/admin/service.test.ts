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
  vi.stubEnv("MANUS_PROJECT_ID", SNAPSHOT_APP_ID);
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
        executeAdminAction(pool, actor, action, requestId())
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

  it("allows branding-only settings updates after locking and normalizing the existing row", async () => {
    const { pool, client } = poolFor(sql => {
      if (sql.includes("FROM circles_admin.operators WHERE id"))
        return liveActor();
      if (sql.includes("FROM circles_admin.audit")) return [];
      if (sql.includes("SELECT value FROM circles_admin.settings"))
        return [{ value: settings }];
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
      requestId()
    );
    expect(result).toMatchObject({ enforcement: "not-applicable" });
    expect(
      client.calls.some(call =>
        call.sql.includes(
          "SELECT value FROM circles_admin.settings WHERE singleton = true FOR UPDATE"
        )
      )
    ).toBe(true);
    expect(
      client.calls.some(call =>
        call.sql.includes("INSERT INTO circles_admin.settings")
      )
    ).toBe(true);
  });

  describe("request-ID replay is bound to the original payload", () => {
    const brand = (appName: string) =>
      ({
        type: "settings.update",
        value: { ...settings, appName },
        note: "Update branding",
      }) as const;
    async function firstRun() {
      const first = poolFor(sql => {
        if (sql.includes("FROM circles_admin.operators WHERE id"))
          return liveActor();
        if (sql.includes("SELECT value FROM circles_admin.settings"))
          return [{ value: settings }];
        return [];
      });
      const id = requestId();
      await executeAdminAction(first.pool, actor, brand("One"), id);
      const insert = first.client.calls.find(call =>
        call.sql.includes("INSERT INTO circles_admin.audit")
      );
      const values = insert?.values ?? [];
      return {
        id,
        prior: {
          action: values[5],
          target_id: values[7],
          request_digest: values[9],
        },
      };
    }
    function replayPool(prior: Record<string, unknown>) {
      return poolFor(sql => {
        if (sql.includes("FROM circles_admin.operators WHERE id"))
          return liveActor();
        if (sql.includes("FROM circles_admin.audit")) return [prior];
        return [];
      });
    }

    it("stores a SHA-256 digest of the payload with the audit row", async () => {
      const { prior } = await firstRun();
      expect(prior.request_digest).toMatch(/^[a-f0-9]{64}$/);
    });

    it("returns the earlier result for an identical replay without writing", async () => {
      const { id, prior } = await firstRun();
      const { pool, client } = replayPool(prior);
      await expect(
        executeAdminAction(pool, actor, brand("One"), id)
      ).resolves.toMatchObject({ idempotent: true });
      expect(client.calls.some(call => call.sql.includes("INSERT INTO"))).toBe(
        false
      );
    });

    it("refuses the same request ID carrying a different payload", async () => {
      const { id, prior } = await firstRun();
      const { pool, client } = replayPool(prior);
      await expect(
        executeAdminAction(pool, actor, brand("Two"), id)
      ).rejects.toMatchObject({ status: 409 });
      expect(client.calls.some(call => call.sql.includes("INSERT INTO"))).toBe(
        false
      );
    });

    it("refuses the same request ID for a different action type", async () => {
      const { id, prior } = await firstRun();
      const { pool } = replayPool({ ...prior, action: "operator.save" });
      await expect(
        executeAdminAction(pool, actor, brand("One"), id)
      ).rejects.toMatchObject({ status: 409 });
    });

    it("compares legacy rows with no digest by action and target only", async () => {
      const { id, prior } = await firstRun();
      const { pool } = replayPool({ ...prior, request_digest: null });
      await expect(
        executeAdminAction(pool, actor, brand("Two"), id)
      ).resolves.toMatchObject({ idempotent: true });
    });
  });

  it("rejects feature and report-threshold changes even when legacy enforcement is true", async () => {
    for (const value of [
      { ...settings, maintenanceMode: true },
      { ...settings, reportThreshold: 4 },
    ]) {
      const { pool, client } = poolFor(sql => {
        if (sql.includes("FROM circles_admin.operators WHERE id"))
          return liveActor();
        if (sql.includes("FROM circles_admin.audit")) return [];
        if (sql.includes("SELECT value FROM circles_admin.settings"))
          return [{ value: settings }];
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
          requestId()
        )
      ).rejects.toMatchObject({ status: 409 });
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
      if (sql.includes('FROM circles_app.users WHERE "openId"')) return [];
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
        requestId()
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
      if (sql.includes('FROM circles_app.users WHERE "openId"'))
        return [{ id: "42" }];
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
      requestId()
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
        requestId()
      )
    ).rejects.toMatchObject({ status: 403 });
    expect(
      client.calls.some(call =>
        call.sql.includes("SELECT role, open_id FROM circles_admin.operators")
      )
    ).toBe(false);
    expect(
      client.calls.some(call =>
        call.sql.includes('FROM circles_app.users WHERE "openId"')
      )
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
        requestId()
      )
    ).rejects.toMatchObject({ status: 409 });
    expect(
      client.calls.some(call =>
        call.sql.includes('FROM circles_app.users WHERE "openId"')
      )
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
        return [{ value: settings }];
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
    expect(authority?.sql).toContain("FOR UPDATE OF o, s");
    expect(authority?.values).toEqual([
      actor.operatorId,
      actor.openId,
      actor.sessionFingerprint,
      SNAPSHOT_APP_ID,
    ]);
    expect(client.calls[0]?.sql).toBe("BEGIN ISOLATION LEVEL READ COMMITTED");
    expect(client.calls.at(-1)?.sql).toBe("COMMIT");
    expect(client.calls.some(call => call.sql.includes("circles_app"))).toBe(
      false
    );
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
    expect(client.calls.some(call => call.sql.includes("circles_app"))).toBe(
      false
    );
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
        return [{ value: settings }];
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
