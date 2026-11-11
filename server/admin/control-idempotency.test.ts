import { describe, expect, it } from "vitest";
import type { AdminAction, PlatformSettings } from "@shared/admin";
import { SETTINGS_FIELDS } from "@shared/settings-concurrency";
import { controlPlaneRequestBinding } from "./control-request-digest";
import { executeAdminAction } from "./service";
import { parseActionRequest } from "./validation";
import type {
  AdminIdentity,
  AdminTransactionalPool,
  AdminTransactionClient,
  QueryResult,
} from "./types";

const actor: AdminIdentity = {
  id: "1",
  operatorId: "52c7c3e4-1b50-4b15-9cc7-9d55b1db4b7b",
  name: "Owner",
  email: "owner@example.test",
  role: "owner",
  openId: "owner-source",
  isPlatformAdmin: true,
  sessionFingerprint: "a".repeat(64),
  expiresAt: new Date(Date.now() + 60000),
};
const targetId = "4d05f170-d8ed-4204-80b2-d444d8e1b935";
const otherId = "5d05f170-d8ed-4204-80b2-d444d8e1b935";
const requestId = "7f5c944b-4681-4ec5-b6d2-2b30f5c7c260";
const save: Extract<AdminAction, { type: "operator.save" }> = {
  type: "operator.save",
  id: targetId,
  value: {
    name: "Operator",
    email: "operator@example.test",
    openId: "operator-source",
    role: "analyst",
  },
  note: "Reviewed operator",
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
const settingsAction: AdminAction = {
  type: "settings.update",
  value: { ...settings, appName: "New Circles" },
  expectedSettings: { ...settings },
  note: "Reviewed branding",
};

type Call = { sql: string; values: readonly unknown[] };
function harness(initial: Record<string, unknown>[] = []) {
  const audit = [...initial];
  const calls: Call[] = [];
  let releases = 0;
  const client: AdminTransactionClient = {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(
      sql: string,
      values: readonly unknown[] = []
    ): Promise<QueryResult<Row>> {
      calls.push({ sql, values });
      let result: Record<string, unknown>[] = [];
      if (sql.includes("FROM circles_admin.audit")) {
        result = audit.filter(
          row =>
            row.actor_operator_id === values[0] && row.request_id === values[1]
        );
      } else if (
        sql.includes("SELECT role, open_id FROM circles_admin.operators")
      ) {
        result = [{ role: "analyst", open_id: "operator-source" }];
      } else if (sql.includes("SELECT role FROM circles_admin.operators")) {
        result = [{ role: "analyst" }];
      } else if (sql.includes("FROM circles_admin.operators WHERE id")) {
        result = [{ id: actor.operatorId, name: actor.name, role: "owner" }];
      } else if (sql.includes('FROM circles_app.users WHERE "openId"')) {
        result = [{ id: "42" }];
      } else if (sql.includes("SELECT value FROM circles_admin.settings")) {
        result = [{ value: settings }];
      } else if (sql.includes("INSERT INTO circles_admin.audit")) {
        const [
          id,
          actor_operator_id,
          actor_name,
          actor_role,
          request_id,
          action,
          target_kind,
          target_id,
          note,
          request_digest,
          request_metadata,
        ] = values;
        audit.push({
          id,
          actor_operator_id,
          actor_name,
          actor_role,
          request_id,
          action,
          target_kind,
          target_id,
          note,
          request_digest,
          request_metadata:
            request_metadata === undefined
              ? {}
              : JSON.parse(String(request_metadata)),
        });
      }
      return { rows: result as Row[] };
    },
    release() {
      releases += 1;
    },
  };
  const pool: AdminTransactionalPool = {
    connect: async () => client,
    query: client.query.bind(client),
  };
  return { pool, audit, calls, releases: () => releases };
}
function prior(
  action: AdminAction,
  digest: unknown = controlPlaneRequestBinding(action).digest
) {
  return {
    actor_operator_id: actor.operatorId,
    request_id: requestId,
    action: action.type,
    target_kind: action.type === "settings.update" ? "settings" : "operator",
    target_id: "id" in action ? action.id : "platform",
    request_digest: digest,
  };
}
function expectNoMutation(calls: Call[]) {
  expect(
    calls.some(call =>
      /(?:INSERT|UPDATE|DELETE|TRUNCATE)\s+(?:INTO\s+)?circles_admin\./i.test(
        call.sql
      )
    )
  ).toBe(false);
}

describe("control-plane request binding", () => {
  it("canonicalizes admitted semantic retries across wire order, trim, email case and UUID case", async () => {
    const first = parseActionRequest(save, requestId).action;
    const retry = parseActionRequest(
      {
        note: ` ${save.note} `,
        value: {
          role: "analyst",
          openId: " operator-source ",
          email: " OPERATOR@example.test ",
          name: " Operator ",
        },
        id: targetId.toUpperCase(),
        type: "operator.save",
      },
      requestId.toUpperCase()
    ).action;
    expect(controlPlaneRequestBinding(first).digest).toBe(
      controlPlaneRequestBinding(retry).digest
    );
    const h = harness([prior(first)]);
    await expect(
      executeAdminAction(h.pool, actor, retry, requestId, false)
    ).resolves.toMatchObject({
      action: "operator.save",
      targetId,
      idempotent: true,
    });
    expectNoMutation(h.calls);
    expect(h.audit).toHaveLength(1);
    expect(h.calls.at(-1)?.sql).toBe("COMMIT");
    expect(h.releases()).toBe(1);
  });

  it.each([
    ["name", { ...save, value: { ...save.value, name: "Changed" } }],
    [
      "email",
      { ...save, value: { ...save.value, email: "other@example.test" } },
    ],
    ["openId", { ...save, value: { ...save.value, openId: "other-source" } }],
    ["role", { ...save, value: { ...save.value, role: "moderator" as const } }],
    ["note", { ...save, note: "Changed reason" }],
    ["target", { ...save, id: otherId }],
    [
      "action",
      { type: "operator.revoke" as const, id: targetId, note: save.note },
    ],
    [
      "create-versus-edit",
      { type: "operator.save" as const, value: save.value, note: save.note },
    ],
  ])(
    "rejects changed %s retries with 409 and no mutation",
    async (_name, changed) => {
      const h = harness([prior(save)]);
      const before = JSON.stringify(h.audit);
      await expect(
        executeAdminAction(h.pool, actor, changed, requestId, false)
      ).rejects.toMatchObject({ status: 409 });
      expectNoMutation(h.calls);
      expect(JSON.stringify(h.audit)).toBe(before);
      expect(h.calls.at(-1)?.sql).toBe("ROLLBACK");
      expect(
        h.calls.some(call => call.sql.includes("pg_advisory_xact_lock"))
      ).toBe(false);
    }
  );

  it.each([null, undefined, "", "not-a-digest"])(
    "fails safely on immutable legacy/invalid digest %s",
    async digest => {
      const h = harness([prior(save, digest)]);
      if (digest === undefined) delete h.audit[0].request_digest;
      const before = JSON.stringify(h.audit);
      await expect(
        executeAdminAction(h.pool, actor, save, requestId, false)
      ).rejects.toMatchObject({ status: 409 });
      expectNoMutation(h.calls);
      expect(JSON.stringify(h.audit)).toBe(before);
      expect(h.calls.at(-1)?.sql).toBe("ROLLBACK");
    }
  );

  it.each([
    save,
    { type: "operator.save", value: save.value, note: save.note },
    { type: "operator.revoke", id: targetId, note: "Reviewed revocation" },
    settingsAction,
  ] as AdminAction[])(
    "stores digest and privacy-safe request metadata consistently for admitted %j",
    async action => {
      const h = harness();
      const result = await executeAdminAction(
        h.pool,
        actor,
        action,
        requestId,
        false
      );
      expect(result.idempotent).toBe(false);
      expect(h.calls[0].sql).toBe("BEGIN ISOLATION LEVEL SERIALIZABLE");
      expect(h.calls.some(call => call.sql.includes("FOR UPDATE"))).toBe(true);
      expect(
        h.calls.some(call => call.sql.includes("pg_advisory_xact_lock"))
      ).toBe(true);
      expect(h.audit).toHaveLength(1);
      expect(h.audit[0].request_digest).toBe(
        controlPlaneRequestBinding(action).digest
      );
      expect(h.audit[0].request_metadata).toEqual(
        controlPlaneRequestBinding(action).metadata
      );
      expect(JSON.stringify(h.audit[0].request_metadata)).not.toContain(
        actor.sessionFingerprint
      );
      expect(JSON.stringify(h.audit[0].request_metadata)).not.toContain(
        action.note
      );
      if (action.type === "settings.update") {
        const before = JSON.stringify(h.audit);
        const start = h.calls.length;
        await expect(
          executeAdminAction(h.pool, actor, action, requestId, false)
        ).rejects.toMatchObject({
          status: 409,
          message: expect.stringContaining("reconcile"),
        });
        expectNoMutation(h.calls.slice(start));
        expect(JSON.stringify(h.audit)).toBe(before);
      } else {
        const start = h.calls.length;
        await expect(
          executeAdminAction(h.pool, actor, action, requestId, false)
        ).resolves.toMatchObject({
          targetId: result.targetId,
          idempotent: true,
        });
        expectNoMutation(h.calls.slice(start));
        expect(h.audit).toHaveLength(1);
      }
    }
  );

  it.each(SETTINGS_FIELDS)(
    "binds the exact settings expected baseline %s without normalization",
    key => {
      const changed = {
        ...settingsAction,
        expectedSettings: {
          ...settings,
          [key]:
            typeof settings[key] === "string"
              ? ` ${settings[key]} `
              : typeof settings[key] === "boolean"
                ? !settings[key]
                : Number(settings[key]) + 1,
        },
      };
      expect(controlPlaneRequestBinding(changed).digest).not.toBe(
        controlPlaneRequestBinding(settingsAction).digest
      );
    }
  );

  it("preserves every reused-settings request-ID refusal even with a matching digest", async () => {
    const h = harness([prior(settingsAction)]);
    await expect(
      executeAdminAction(h.pool, actor, settingsAction, requestId, false)
    ).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining("reconcile"),
    });
    expectNoMutation(h.calls);
  });

  it("refuses action/target audit mismatches even if digest is copied", async () => {
    for (const mismatch of [
      { action: "operator.revoke" },
      { target_id: otherId },
      { target_kind: "settings" },
    ]) {
      const h = harness([{ ...prior(save), ...mismatch }]);
      await expect(
        executeAdminAction(h.pool, actor, save, requestId, false)
      ).rejects.toMatchObject({ status: 409 });
      expectNoMutation(h.calls);
    }
  });
});
