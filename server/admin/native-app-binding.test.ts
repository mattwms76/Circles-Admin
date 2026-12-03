import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { executeNativeAction } from "./parity-service";
import { AdminServiceError } from "./service";
import type {
  AdminIdentity,
  AdminTransactionalPool,
  AdminTransactionClient,
  QueryResult,
} from "./types";

type Row = Record<string, unknown>;

const OWN_APP_ID = "native-app-binding-unit";
const actor: AdminIdentity = {
  id: "17",
  operatorId: "52c7c3e4-1b50-4b15-9cc7-9d55b1db4b7b",
  name: "Native Binding Operator",
  email: "native-binding@example.invalid",
  role: "admin",
  openId: "native-app-binding-operator",
  isPlatformAdmin: true,
  sessionFingerprint: "a".repeat(64),
  expiresAt: new Date("2030-01-01T00:00:00.000Z"),
};

class MockClient implements AdminTransactionClient {
  readonly calls: Array<{
    sql: string;
    values: readonly unknown[] | undefined;
  }> = [];
  released = false;

  constructor(
    private readonly responder: (
      sql: string,
      values?: readonly unknown[]
    ) => Row[]
  ) {}

  async query<R extends Record<string, unknown> = Row>(
    sql: string,
    values?: readonly unknown[]
  ): Promise<QueryResult<R>> {
    this.calls.push({ sql, values });
    return { rows: this.responder(sql, values) as R[] };
  }

  release() {
    this.released = true;
  }
}

function poolFor(
  responder: (sql: string, values?: readonly unknown[]) => Row[]
): { pool: AdminTransactionalPool; client: MockClient } {
  const client = new MockClient(responder);
  return {
    pool: { query: client.query.bind(client), connect: async () => client },
    client,
  };
}

const actions = [
  {
    type: "profile.correct",
    id: "42",
    value: {
      name: "Bound Profile",
      handle: "@bound-profile",
      bio: "Bound profile correction",
    },
    note: "Bound profile correction",
    sqlName: "native_profile_correct",
  },
  {
    type: "circle.home",
    circleId: "7",
    value: { welcomeMessage: "Bound circle home", rules: ["Bound rule"] },
    note: "Bound circle home operation",
    sqlName: "native_circle_home",
  },
  {
    type: "circle.pin",
    circleId: "7",
    value: null,
    note: "Bound circle pin operation",
    sqlName: "native_circle_pin",
  },
  {
    type: "membership.approve",
    circleId: "7",
    userId: "42",
    note: "Bound membership approval",
    sqlName: "native_membership_approve",
  },
  {
    type: "membership.role",
    circleId: "7",
    userId: "42",
    value: "member",
    note: "Bound membership role update",
    sqlName: "native_membership_role",
  },
  {
    type: "membership.remove",
    circleId: "7",
    userId: "42",
    note: "Bound membership removal",
    sqlName: "native_membership_remove",
  },
  {
    type: "moderation.resolve",
    circleId: "7",
    id: "9",
    value: "keep",
    note: "Bound moderation resolution",
    sqlName: "native_moderation_resolve",
  },
  {
    type: "stream.forceEnd",
    id: "11",
    note: "Bound stream force end",
    sqlName: "native_stream_force_end",
  },
] as const;

function requestBody(action: (typeof actions)[number]) {
  const { sqlName: _sqlName, ...body } = action;
  return body;
}

function successfulNativeResponder(sql: string): Row[] {
  if (sql.includes("FROM circles_admin.operators o")) {
    return [{ id: actor.operatorId, role: actor.role }];
  }
  if (sql.includes("FROM circles_admin.audit")) return [];
  if (sql.includes("circles_admin.native_")) return [{}];
  return [];
}

beforeEach(() => {
  vi.stubEnv("CIRCLES_ADMIN_APP_ID", OWN_APP_ID);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("native application binding", () => {
  it.each(actions)(
    "passes the server ENV app ID to $sqlName and never directly writes source rows",
    async action => {
      const { pool, client } = poolFor(successfulNativeResponder);
      const requestId = "7f5c944b-4681-4ec5-b6d2-2b30f5c7c261";

      await expect(
        executeNativeAction(pool, actor, requestBody(action), requestId)
      ).resolves.toMatchObject({
        action: action.type,
        sourceApplied: true,
      });

      const precheck = client.calls.find(call =>
        call.sql.includes("FROM circles_admin.operators o")
      );
      expect(precheck?.sql).toContain("s.app_id = $4::text");
      expect(precheck?.values).toEqual([
        actor.operatorId,
        actor.openId,
        actor.sessionFingerprint,
        OWN_APP_ID,
      ]);
      const nativeCall = client.calls.find(call =>
        call.sql.includes(`circles_admin.${action.sqlName}(`)
      );
      expect(nativeCall?.values?.[3]).toBe(OWN_APP_ID);
      expect(nativeCall?.sql).toContain("$4::text");
      expect(
        client.calls.some(call =>
          /(?:INSERT|UPDATE|DELETE)\s+circles_app\./i.test(call.sql)
        )
      ).toBe(false);
      expect(client.released).toBe(true);
    }
  );

  it("rejects a foreign-app session before audit or any native routine call", async () => {
    const { pool, client } = poolFor(sql =>
      sql.includes("FROM circles_admin.operators o") ? [] : []
    );

    await expect(
      executeNativeAction(
        pool,
        actor,
        requestBody(actions[0]),
        "7f5c944b-4681-4ec5-b6d2-2b30f5c7c262"
      )
    ).rejects.toMatchObject({ status: 403 });

    const precheck = client.calls.find(call =>
      call.sql.includes("FROM circles_admin.operators o")
    );
    expect(precheck?.values?.[3]).toBe(OWN_APP_ID);
    expect(
      client.calls.some(call => call.sql.includes("FROM circles_admin.audit"))
    ).toBe(false);
    expect(
      client.calls.some(call => call.sql.includes("circles_admin.native_"))
    ).toBe(false);
    expect(client.calls).toContainEqual({ sql: "ROLLBACK", values: undefined });
  });

  it("passes the server ENV app ID to the sealed replay helper", async () => {
    const digest = createHash("sha256")
      .update(
        '{"id":"42","note":"Bound profile correction","type":"profile.correct","value":{"bio":"Bound profile correction","handle":"bound-profile","name":"Bound Profile"}}',
        "utf8"
      )
      .digest("hex");
    const { pool, client } = poolFor(sql => {
      if (sql.includes("FROM circles_admin.operators o")) {
        return [{ id: actor.operatorId, role: actor.role }];
      }
      if (sql.includes("FROM circles_admin.audit")) {
        return [
          {
            action: "profile.correct",
            target_id: "42",
            request_digest: digest,
          },
        ];
      }
      if (sql.includes("native_assert_replay")) return [{}];
      return [];
    });

    await expect(
      executeNativeAction(
        pool,
        actor,
        requestBody(actions[0]),
        "7f5c944b-4681-4ec5-b6d2-2b30f5c7c263"
      )
    ).resolves.toMatchObject({ idempotent: true, sourceApplied: true });

    const replay = client.calls.find(call =>
      call.sql.includes("native_assert_replay")
    );
    expect(replay?.values).toEqual([
      actor.operatorId,
      actor.openId,
      actor.sessionFingerprint,
      OWN_APP_ID,
      "profile.correct",
      42,
      null,
    ]);
  });

  it("fails closed before connecting when the server has no application ID", async () => {
    vi.stubEnv("CIRCLES_ADMIN_APP_ID", "");
    const { pool, client } = poolFor(() => []);

    await expect(
      executeNativeAction(
        pool,
        actor,
        requestBody(actions[0]),
        "7f5c944b-4681-4ec5-b6d2-2b30f5c7c264"
      )
    ).rejects.toEqual(
      expect.objectContaining({
        status: 503,
        message: "Live source data is unavailable",
      })
    );
    expect(client.calls).toHaveLength(0);
  });

  it("maps a native forbidden response without exposing database error text", async () => {
    const { pool } = poolFor(sql => {
      if (sql.includes("FROM circles_admin.operators o")) {
        return [{ id: actor.operatorId, role: actor.role }];
      }
      if (sql.includes("FROM circles_admin.audit")) return [];
      if (sql.includes("native_profile_correct")) {
        throw Object.assign(
          new Error("NATIVE_FORBIDDEN app binding details must remain private"),
          { code: "P0001" }
        );
      }
      return [];
    });

    await expect(
      executeNativeAction(
        pool,
        actor,
        requestBody(actions[0]),
        "7f5c944b-4681-4ec5-b6d2-2b30f5c7c265"
      )
    ).rejects.toEqual(
      expect.objectContaining({
        status: 403,
        message: "Native operation is not authorized",
      } as Partial<AdminServiceError>)
    );
  });
});
