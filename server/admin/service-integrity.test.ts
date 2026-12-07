// Author: Grok
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminAction, PlatformSettings } from "@shared/admin";
import { executeAdminAction } from "./service";
import type {
  AdminIdentity,
  AdminTransactionalPool,
  AdminTransactionClient,
  QueryResult,
} from "./types";

type Row = Record<string, unknown>;
const actor: AdminIdentity = {
  id: "17",
  operatorId: "52c7c3e4-1b50-4b15-9cc7-9d55b1db4b7b",
  name: "Synthetic admin",
  email: "admin@example.test",
  role: "admin",
  openId: "synthetic-open-id",
  isPlatformAdmin: false,
  sessionFingerprint: "a".repeat(64),
  expiresAt: new Date(Date.now() + 60_000),
};
const requestId = "7f5c944b-4681-4ec5-b6d2-2b30f5c7c260";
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
const action: AdminAction = {
  type: "settings.update",
  value: { ...settings, appName: "New name" },
  note: "Rename",
};

// Independent canonical digest oracle, rather than mocking a production helper.
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, entry]) => [key, canonical(entry)])
    );
  }
  return value;
}
function digest(value: unknown) {
  return createHash("sha256")
    .update(JSON.stringify(canonical(value)), "utf8")
    .digest("hex");
}

class Client implements AdminTransactionClient {
  readonly calls: Array<{ sql: string; values?: readonly unknown[] }> = [];
  released = false;
  constructor(private readonly responder: (sql: string) => Row[]) {}
  async query<R extends Row = Row>(
    sql: string,
    values?: readonly unknown[]
  ): Promise<QueryResult<R>> {
    this.calls.push({ sql, values });
    return { rows: this.responder(sql) as R[] };
  }
  release() {
    this.released = true;
  }
}

function recoveryFixture(
  options: {
    recorded?: Row | null;
    constraint?: string | null;
    recoveryRole?: string | null;
    singleClient?: boolean;
    requestedAction?: AdminAction;
    recoverySerialization?: "once" | "always";
  } = {}
) {
  const requestedAction = options.requestedAction ?? action;
  const recorded =
    options.recorded === undefined
      ? {
          action: requestedAction.type,
          target_id: "settings",
          request_digest: digest(requestedAction),
        }
      : options.recorded;
  let connections = 0;
  let failed = false;
  let serializationFailures = 0;
  const maybeFailRecovery = () => {
    if (
      options.recoverySerialization &&
      (options.recoverySerialization === "always" ||
        serializationFailures === 0)
    ) {
      serializationFailures += 1;
      throw Object.assign(
        new Error("synthetic recovery serialization failure"),
        { code: "40001" }
      );
    }
  };
  const first = new Client(sql => {
    if (sql.includes("status = 'active'")) {
      if (options.singleClient && failed) maybeFailRecovery();
      const role =
        options.singleClient && failed ? options.recoveryRole : "admin";
      return role === null
        ? []
        : [{ id: actor.operatorId, name: actor.name, role: role ?? "admin" }];
    }
    if (sql.includes("FROM circles_admin.audit")) {
      return options.singleClient && failed && recorded ? [recorded] : [];
    }
    if (sql.includes("FROM circles_admin.settings"))
      return [
        { value: settings, max_upload_text: "20", report_threshold_text: "3" },
      ];
    if (sql.includes("source_user_id_for_open_id")) return [{ id: 42 }];
    if (sql.includes("INSERT INTO circles_admin.audit")) {
      failed = true;
      throw Object.assign(new Error("synthetic duplicate"), {
        code: "23505",
        ...(options.constraint === null
          ? {}
          : {
              constraint:
                options.constraint ?? "audit_actor_operator_id_request_id_key",
            }),
      });
    }
    return [];
  });
  const recovery = new Client(sql => {
    if (sql.includes("status = 'active'")) {
      maybeFailRecovery();
      return options.recoveryRole === null
        ? []
        : [
            {
              id: actor.operatorId,
              name: actor.name,
              role: options.recoveryRole ?? "admin",
            },
          ];
    }
    if (sql.includes("FROM circles_admin.audit"))
      return recorded ? [recorded] : [];
    return [];
  });
  const pool: AdminTransactionalPool = {
    connect: async () => {
      connections += 1;
      return connections === 1 || options.singleClient ? first : recovery;
    },
    query: async () => {
      throw new Error("must use transaction clients");
    },
  };
  return { pool, first, recovery, connections: () => connections };
}

beforeEach(() => {
  vi.stubEnv("CIRCLES_ADMIN_APP_ID", "integrity-synthetic-app");
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("Network is forbidden in integrity tests");
    })
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("local action duplicate recovery integrity", () => {
  it.each(["once", "always"] as const)(
    "bounds retries when recovery authorization serializes (%s)",
    async recoverySerialization => {
      const fixture = recoveryFixture({
        singleClient: true,
        recoverySerialization,
      });
      const result = executeAdminAction(
        fixture.pool,
        actor,
        action,
        requestId,
        false
      );
      if (recoverySerialization === "once") {
        await expect(result).resolves.toMatchObject({ idempotent: true });
        expect(fixture.connections()).toBe(3);
        expect(fixture.first.calls.at(-1)?.sql).toBe("COMMIT");
      } else {
        await expect(result).rejects.toMatchObject({ status: 409 });
        expect(fixture.connections()).toBe(4);
        expect(fixture.first.calls.at(-1)?.sql).toBe("ROLLBACK");
      }
      expect(
        fixture.first.calls.filter(call =>
          call.sql.includes("INSERT INTO circles_admin.settings")
        )
      ).toHaveLength(1);
      expect(
        fixture.first.calls.filter(call => call.sql === "ROLLBACK").length
      ).toBeGreaterThanOrEqual(2);
      expect(fixture.first.released).toBe(true);
    }
  );

  it("rejects a different operator.save payload after rolling back a staged provisioning insert", async () => {
    const provision: AdminAction = {
      type: "operator.save",
      value: {
        name: "Requested operator",
        email: "requested@example.test",
        openId: "requested-source-id",
        role: "moderator",
      },
      note: "Reviewed provisioning",
    };
    const winner: AdminAction = {
      ...provision,
      value: { ...provision.value, openId: "different-source-id" },
    };
    const fixture = recoveryFixture({
      requestedAction: provision,
      recorded: {
        action: provision.type,
        target_id: "8f1d2b3c-1111-4222-8333-444455556666",
        request_digest: digest(winner),
      },
    });
    await expect(
      executeAdminAction(fixture.pool, actor, provision, requestId, false)
    ).rejects.toMatchObject({ status: 409 });
    expect(
      fixture.first.calls.some(call =>
        call.sql.includes("INSERT INTO circles_admin.operators")
      )
    ).toBe(true);
    expect(fixture.first.calls.at(-1)?.sql).toBe("ROLLBACK");
    expect(fixture.recovery.calls.at(-1)?.sql).toBe("ROLLBACK");
    expect(fixture.first.calls.some(call => call.sql === "COMMIT")).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    "uses a fresh authorized recovery transaction with matching canonical digest (same client: %s)",
    async singleClient => {
      const reorderedAction: AdminAction = {
        note: action.note,
        value: Object.fromEntries(
          Object.entries(settings)
            .reverse()
            .map(([key, value]) => [
              key,
              key === "appName" ? "New name" : value,
            ])
        ) as unknown as PlatformSettings,
        type: "settings.update",
      };
      const fixture = recoveryFixture({ singleClient });
      await expect(
        executeAdminAction(
          fixture.pool,
          actor,
          reorderedAction,
          requestId,
          false
        )
      ).resolves.toEqual({
        action: "settings.update",
        targetId: "settings",
        idempotent: true,
        enforcement: "not-applicable",
      });
      expect(fixture.connections()).toBe(2);
      const firstAudit = fixture.first.calls.findIndex(call =>
        call.sql.includes("INSERT INTO circles_admin.audit")
      );
      expect(firstAudit).toBeGreaterThan(0);
      expect(fixture.first.calls[firstAudit + 1]?.sql).toBe("ROLLBACK");
      const recovered = singleClient ? fixture.first : fixture.recovery;
      expect(recovered.calls.at(-1)?.sql).toBe("COMMIT");
      expect(
        recovered.calls.filter(call => call.sql.startsWith("BEGIN"))
      ).toHaveLength(singleClient ? 2 : 1);
      expect(
        recovered.calls.filter(call => call.sql.includes("status = 'active'"))
      ).toHaveLength(singleClient ? 2 : 1);
      expect(fixture.first.released && recovered.released).toBe(true);
      expect(fetch).not.toHaveBeenCalled();
    }
  );

  it.each([
    { ...action, note: "Different note" },
    { ...action, value: { ...settings, appName: "Different name" } },
    {
      type: "operator.revoke",
      id: "8f1d2b3c-1111-4222-8333-444455556666",
      note: "Different type",
    },
  ])(
    "rejects mismatched recovery digest/type after rolling back the losing mutation: %j",
    async changed => {
      const fixture = recoveryFixture({
        recorded: {
          action: changed.type,
          target_id: "settings",
          request_digest: digest(changed),
        },
      });
      await expect(
        executeAdminAction(fixture.pool, actor, action, requestId, false)
      ).rejects.toMatchObject({ status: 409 });
      expect(
        fixture.first.calls.some(call =>
          call.sql.includes("INSERT INTO circles_admin.settings")
        )
      ).toBe(true);
      expect(fixture.first.calls.at(-1)?.sql).toBe("ROLLBACK");
      expect(fixture.first.calls.some(call => call.sql === "COMMIT")).toBe(
        false
      );
      expect(fixture.recovery.calls.at(-1)?.sql).toBe("ROLLBACK");
      expect(
        fixture.recovery.calls.some(call =>
          /^(?:INSERT|UPDATE|DELETE)/.test(call.sql)
        )
      ).toBe(false);
      expect(fixture.first.released && fixture.recovery.released).toBe(true);
    }
  );

  it.each([null, undefined, "not-the-payload-digest"])(
    "fails closed when the winner has an unusable digest: %s",
    async request_digest => {
      const fixture = recoveryFixture({
        recorded: {
          action: action.type,
          target_id: "settings",
          request_digest,
        },
      });
      await expect(
        executeAdminAction(fixture.pool, actor, action, requestId, false)
      ).rejects.toMatchObject({ status: 409 });
      expect(fixture.recovery.calls.at(-1)?.sql).toBe("ROLLBACK");
    }
  );

  it.each(["operators_open_id_key", "audit_pkey", null])(
    "does not treat unrelated or unidentified unique constraint %s as replay",
    async constraint => {
      const fixture = recoveryFixture({ constraint });
      await expect(
        executeAdminAction(fixture.pool, actor, action, requestId, false)
      ).rejects.toMatchObject({ status: 409 });
      expect(fixture.connections()).toBe(1);
      expect(fixture.first.calls.at(-1)?.sql).toBe("ROLLBACK");
      expect(fixture.recovery.calls).toEqual([]);
    }
  );

  it.each([null, "analyst"])(
    "revalidates lost durable/role authority (%s) before recovery reads",
    async recoveryRole => {
      const fixture = recoveryFixture({ recoveryRole });
      await expect(
        executeAdminAction(fixture.pool, actor, action, requestId, false)
      ).rejects.toMatchObject({ status: recoveryRole === null ? 401 : 403 });
      expect(
        fixture.recovery.calls.some(call =>
          call.sql.includes("FROM circles_admin.audit")
        )
      ).toBe(false);
      expect(fixture.recovery.calls.at(-1)?.sql).toBe("ROLLBACK");
      const authority = fixture.recovery.calls.find(call =>
        call.sql.includes("status = 'active'")
      );
      expect(authority?.values).toEqual([
        actor.operatorId,
        actor.openId,
        actor.sessionFingerprint,
        "integrity-synthetic-app",
      ]);
      expect(fixture.recovery.released).toBe(true);
    }
  );

  it("returns conflict rather than false success when recovery finds no recorded outcome", async () => {
    const fixture = recoveryFixture({ recorded: null });
    await expect(
      executeAdminAction(fixture.pool, actor, action, requestId, false)
    ).rejects.toMatchObject({ status: 409 });
    expect(fixture.first.calls.at(-1)?.sql).toBe("ROLLBACK");
    expect(fixture.recovery.calls.at(-1)?.sql).toBe("COMMIT");
    expect(fixture.recovery.released).toBe(true);
  });
});
