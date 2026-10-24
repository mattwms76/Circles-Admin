import { describe, expect, it } from "vitest";
import type { PlatformSettings } from "@shared/admin";
import {
  executeAdminAction,
  AdminServiceError,
  loadAdminSnapshot,
} from "./service";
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
} {
  const client = new MockClient(responder);
  return {
    pool: { connect: async () => client, query: client.query.bind(client) },
    client,
  };
}

function liveActor(role = "admin"): Record<string, unknown>[] {
  return [{ id: actor.operatorId, name: "Admin", role }];
}

describe("admin action transactions", () => {
  it("rejects new live writes before explicit mobile integration activation", async () => {
    const { pool, client } = poolFor(sql =>
      sql.includes("FROM circles_admin.operators WHERE id") ? liveActor() : []
    );
    await expect(
      executeAdminAction(
        pool,
        actor,
        {
          type: "user.status",
          id: "42",
          value: "suspended",
          note: "Policy review",
        },
        requestId(),
        false
      )
    ).rejects.toThrow("Live writes are disabled");
    expect(
      client.calls.some(call =>
        call.sql.includes("INSERT INTO circles_admin.entity_state")
      )
    ).toBe(false);
    expect(client.calls.some(call => call.sql === "ROLLBACK")).toBe(true);
  });

  it.each([{ platform_role: "admin" }, { is_operator: true }])(
    "protects privileged target accounts server-side: %j",
    async flags => {
      const { pool, client } = poolFor(sql => {
        if (sql.includes("FROM circles_admin.operators WHERE id"))
          return liveActor();
        if (sql.includes("FROM circles_app.users"))
          return [{ id: "42", open_id: "other", ...flags }];
        return [];
      });
      await expect(
        executeAdminAction(
          pool,
          actor,
          {
            type: "user.status",
            id: "42",
            value: "suspended",
            note: "Policy review",
          },
          requestId(),
          true
        )
      ).rejects.toThrow("protected");
      expect(
        client.calls.some(call =>
          call.sql.includes("INSERT INTO circles_admin.entity_state")
        )
      ).toBe(false);
    }
  );

  it("rechecks a live admin role, serializes the desired-state target, and parameterizes state writes", async () => {
    const { pool, client } = poolFor(sql => {
      if (sql.includes("FROM circles_admin.operators WHERE id"))
        return liveActor();
      if (sql.includes("FROM circles_admin.audit")) return [];
      if (sql.includes("FROM circles_app.users"))
        return [{ id: "42", open_id: "other" }];
      return [];
    });
    const result = await executeAdminAction(
      pool,
      actor,
      { type: "user.status", id: "42", value: "suspended", note: "Abuse" },
      requestId(),
      true
    );
    expect(result).toMatchObject({
      idempotent: false,
      enforcement: "awaiting-mobile-adapter",
      targetId: "42",
    });
    expect(
      client.calls.some(
        call =>
          call.sql.includes("INSERT INTO circles_admin.entity_state") &&
          call.sql.includes("$1") &&
          call.values?.includes("42")
      )
    ).toBe(true);
    expect(client.calls.some(call => call.sql.includes("COMMIT"))).toBe(true);
    expect(client.released).toBe(true);
  });

  it("fails a mutation after a live role downgrade without touching platform target SQL", async () => {
    const { pool, client } = poolFor(sql =>
      sql.includes("FROM circles_admin.operators WHERE id")
        ? liveActor("analyst")
        : []
    );
    await expect(
      executeAdminAction(
        pool,
        actor,
        { type: "post.status", id: "9", value: "removed", note: "Review" },
        requestId(),
        false
      )
    ).rejects.toBeInstanceOf(AdminServiceError);
    expect(
      client.calls.some(call => call.sql.includes("FROM circles_app.posts"))
    ).toBe(false);
    expect(client.calls.some(call => call.sql === "ROLLBACK")).toBe(true);
  });

  it("rejects legacy stream ending before connecting, auditing, or writing an overlay", async () => {
    const { pool, client } = poolFor(() => []);
    await expect(
      executeAdminAction(
        pool,
        actor,
        { type: "stream.end", id: "7", note: "Stop" },
        requestId(),
        false
      )
    ).rejects.toMatchObject({ status: 410 });
    expect(client.calls).toHaveLength(0);
    expect(client.released).toBe(false);
  });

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
      requestId(),
      false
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
          requestId(),
          true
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
            openId: owner.openId,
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
        requestId(),
        false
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

describe("snapshot source projections", () => {
  it("keeps moderator and analyst user/team arrays empty and makes analyst stream host SQL join-free", async () => {
    const analyst = {
      id: "3",
      name: "Analyst",
      role: "analyst" as const,
      openId: "analyst-open-id",
      isPlatformAdmin: false,
    };
    const { pool, client } = poolFor(sql => {
      if (sql.includes("FROM circles_app.streams s")) {
        return [
          {
            id: "1",
            title: "Public stream",
            host: "",
            circle: "Public circle",
            image: "",
            status: "live",
            started_at: "2026-10-24T10:00:00.000Z",
            viewers: 1,
            live_now: true,
          },
        ];
      }
      return [];
    });
    const snapshot = await loadAdminSnapshot(pool, analyst);
    expect(snapshot.users).toEqual([]);
    expect(snapshot.team).toEqual([]);
    expect(snapshot.streams).toMatchObject([
      { host: "", status: "live", liveNow: true },
    ]);
    const streamQuery = client.calls.find(call =>
      call.sql.includes("FROM circles_app.streams s")
    );
    expect(streamQuery?.sql).toContain('s."readyAt" IS NOT NULL');
    expect(streamQuery?.sql).toContain('host_lease."hostId" = s."hostId"');
    expect(streamQuery?.sql).toContain('host_lease."streamId" = s.id');
    expect(streamQuery?.sql).toContain("interval '45 seconds'");
    expect(streamQuery?.sql).not.toContain("circles_app.users host");
    expect(streamQuery?.sql).not.toContain("circles_app.profiles profile");
    expect(
      client.calls.some(call => call.sql.includes("SELECT u.id::text"))
    ).toBe(false);
  });

  it("counts only non-pending memberships in the owner/admin source projections", async () => {
    const { pool, client } = poolFor(() => []);
    await loadAdminSnapshot(pool, {
      id: actor.id,
      name: actor.name,
      role: actor.role,
      openId: actor.openId,
      isPlatformAdmin: true,
    });
    const usersQuery = client.calls.find(call =>
      call.sql.includes("FROM circles_app.users u")
    );
    const circlesQuery = client.calls.find(call =>
      call.sql.includes("FROM circles_app.circles c")
    );
    expect(usersQuery?.sql).toContain("m.role <> 'pending'");
    expect(circlesQuery?.sql).toContain("m.role <> 'pending'");
  });

  it("returns moderator audit summaries with identity, target ID, and note redacted in SQL", async () => {
    const moderator = {
      id: "8",
      name: "Moderator",
      role: "moderator" as const,
      openId: "moderator-open-id",
      isPlatformAdmin: false,
    };
    const { pool, client } = poolFor(sql => {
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
});

function requestId(): string {
  return "7f5c944b-4681-4ec5-b6d2-2b30f5c7c260";
}
