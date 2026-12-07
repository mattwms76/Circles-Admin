// Author: Grok
import { describe, expect, it } from "vitest";
import { updateReviewHandoff } from "./review-handoffs";
import type { ReviewHandoffUpdateInput } from "../../shared/enhancements/review-handoffs";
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
  name: "Original moderator",
  email: "moderator@example.test",
  role: "moderator",
  openId: "synthetic-open-id",
  isPlatformAdmin: false,
  sessionFingerprint: "a".repeat(64),
  expiresAt: new Date(Date.now() + 60_000),
};
const recipient = "1f7f6b30-ec4b-4bf8-92f5-4bd544c6a112";
const otherRecipient = "8f1d2b3c-1111-4222-8333-444455556666";
const requestId = "7f5c944b-4681-4ec5-b6d2-2b30f5c7c260";
const claimedAt = "2026-12-05T11:00:00.000Z";
const request = (
  action: ReviewHandoffUpdateInput["action"]
): ReviewHandoffUpdateInput => ({
  action,
  circleId: "10",
  caseId: "101",
  ...(action === "assign" ? { assigneeOperatorId: recipient } : {}),
});

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => {
    resolve = done;
  });
  return { promise, resolve };
}

/**
 * Synthetic query/transaction model, not PostgreSQL proof. Each connection has
 * its own snapshot and staged writes; only COMMIT changes durable state.
 * Concurrent mode forces both initial audit lookups empty and delays the loser
 * until the winner commits, then models the stale snapshot's audit conflict or
 * duplicate claim key. This exercises the real service and its rollback/retry.
 */
class HandoffStore implements AdminTransactionalPool {
  handoffs = new Map<number, Row>();
  audits = new Map<string, Row>();
  clients: IntegrityClient[] = [];
  authority = true;
  durable = true;
  eligible = true;
  role = "moderator";
  recipientAllowed = true;
  recipientName = "Original recipient";
  auditFailure: "empty" | Error | undefined;
  auditFailureOnce = false;
  auditInsertAttempts = 0;
  mutationAttempts = 0;
  private arrivals = 0;
  private readonly lookups = deferred();
  readonly firstCommit = deferred();

  constructor(readonly concurrent?: "audit-conflict" | "claim-key") {}

  async connect(): Promise<IntegrityClient> {
    const client = new IntegrityClient(this, this.clients.length);
    this.clients.push(client);
    return client;
  }

  async query<R extends Row = Row>(): Promise<QueryResult<R>> {
    throw new Error("Integrity test must acquire a transaction client");
  }

  async afterInitialLookup(client: IntegrityClient): Promise<void> {
    if (!this.concurrent || client.index > 1) return;
    this.arrivals += 1;
    if (this.arrivals === 2) this.lookups.resolve();
    await this.lookups.promise;
    if (client.index === 1) await this.firstCommit.promise;
  }
}

class IntegrityClient implements AdminTransactionClient {
  readonly calls: Array<{ sql: string; values?: readonly unknown[] }> = [];
  released = false;
  private handoffs = new Map<number, Row>();
  private audits = new Map<string, Row>();
  private changed = false;

  constructor(
    readonly store: HandoffStore,
    readonly index: number
  ) {}

  async query<R extends Row = Row>(
    sql: string,
    values: readonly unknown[] = []
  ): Promise<QueryResult<R>> {
    this.calls.push({ sql, values });
    let rows: Row[] = [];
    if (sql.startsWith("BEGIN")) {
      this.handoffs = new Map(this.store.handoffs);
      this.audits = new Map(this.store.audits);
    } else if (sql === "COMMIT") {
      if (this.changed) {
        this.store.handoffs = new Map(this.handoffs);
        this.store.audits = new Map(this.audits);
      }
      if (this.index === 0) this.store.firstCommit.resolve();
    } else if (sql === "ROLLBACK") {
      this.changed = false;
    } else if (sql.includes("FROM pg_catalog.pg_class relation")) {
      rows = [{ ready: true }];
    } else if (sql.includes("FROM circles_admin.operators o")) {
      rows = this.store.durable
        ? [
            {
              operator_id: actor.operatorId,
              open_id: actor.openId,
              role: this.store.role,
              name: actor.name,
            },
          ]
        : [];
    } else if (sql.includes("FROM circles_app.memberships membership")) {
      rows = this.store.authority ? [{ source_user_id: 17 }] : [];
    } else if (sql.includes("AS eligible")) {
      rows = [
        {
          case_id: values[0],
          circle_id: values[1],
          eligible: this.store.eligible,
        },
      ];
    } else if (sql.includes("FROM circles_admin.audit")) {
      const row = this.audits.get(String(values[1]).toLowerCase());
      rows = row ? [row] : [];
      await this.store.afterInitialLookup(this);
    } else if (sql.includes("review_assignee_name")) {
      rows = [
        { name: this.store.recipientAllowed ? this.store.recipientName : null },
      ];
    } else if (sql.includes("assignee_operator_id::text")) {
      const row = this.handoffs.get(Number(values[0]));
      rows = row ? [row] : [];
    } else if (sql.includes("count(*)::int AS total")) {
      rows = [
        {
          total: [...this.handoffs.values()].filter(
            row => row.assignee_operator_id === values[0]
          ).length,
        },
      ];
    } else if (sql.includes("INSERT INTO circles_admin.review_handoffs")) {
      if (this.store.concurrent === "claim-key" && this.index === 1) {
        throw Object.assign(new Error("concurrent claim key"), {
          code: "23505",
          constraint: "review_handoffs_pkey",
        });
      }
      this.store.mutationAttempts += 1;
      this.handoffs.set(Number(values[0]), {
        assignee_operator_id: values[2],
        claimed_at: claimedAt,
        claim_origin: sql.includes("'assigned'") ? "assigned" : "self",
      });
      this.changed = true;
      rows = [{ claimed_at: claimedAt }];
    } else if (
      sql.includes("DELETE FROM circles_admin.review_handoffs") &&
      !sql.includes("NOT EXISTS")
    ) {
      this.store.mutationAttempts += 1;
      this.handoffs.delete(Number(values[0]));
      this.changed = true;
    } else if (sql.includes("INSERT INTO circles_admin.audit")) {
      this.store.auditInsertAttempts += 1;
      if (this.store.auditFailure instanceof Error) {
        const failure = this.store.auditFailure;
        if (this.store.auditFailureOnce) this.store.auditFailure = undefined;
        throw failure;
      }
      const id = String(values[4]).toLowerCase();
      const conflict =
        this.store.auditFailure === "empty" || this.store.audits.has(id);
      if (!conflict) {
        this.audits.set(id, {
          action: values[5],
          target_kind: values[6],
          target_id: values[7],
          request_digest: values[9],
          request_metadata:
            values[10] === undefined ? {} : JSON.parse(String(values[10])),
        });
        this.changed = true;
        rows = [{ id: values[0] }];
      } else if (!sql.includes("ON CONFLICT")) {
        throw Object.assign(new Error("duplicate audit key"), {
          code: "23505",
          constraint: "audit_actor_operator_id_request_id_key",
        });
      }
    }
    return { rows: rows as R[] };
  }

  release(): void {
    this.released = true;
  }
}

function seedOwnClaim(store: HandoffStore) {
  store.handoffs.set(101, {
    assignee_operator_id: actor.operatorId,
    claimed_at: claimedAt,
    claim_origin: "legacy",
  });
}

const writes = (client: IntegrityClient) =>
  client.calls.filter(call => /^\s*(?:INSERT|DELETE|UPDATE)\b/.test(call.sql));

describe("handoff canonical request binding and durable outcomes", () => {
  it.each([
    { ...request("claim"), caseId: "102" },
    { ...request("claim"), circleId: "11" },
    request("release"),
    request("assign"),
  ])(
    "rejects changed case/circle/action under a used claim ID before writes: %j",
    async changed => {
      const store = new HandoffStore();
      await updateReviewHandoff(store, actor, request("claim"), requestId);
      const before = new Map(store.handoffs);
      await expect(
        updateReviewHandoff(store, actor, changed, requestId)
      ).rejects.toMatchObject({ status: 409 });
      expect(store.handoffs).toEqual(before);
      expect(store.audits.size).toBe(1);
      expect(writes(store.clients[1])).toEqual([]);
      expect(store.clients[1].calls.at(-1)?.sql).toBe("ROLLBACK");
    }
  );

  it("rejects a changed recipient, but canonical UUID casing replays the original assignment outcome", async () => {
    const store = new HandoffStore();
    const first = await updateReviewHandoff(
      store,
      actor,
      {
        ...request("assign"),
        assigneeOperatorId: recipient.toUpperCase(),
      },
      requestId.toUpperCase()
    );
    store.recipientName = "Renamed recipient";
    await expect(
      updateReviewHandoff(
        store,
        actor,
        {
          ...request("assign"),
          assigneeOperatorId: otherRecipient,
        },
        requestId
      )
    ).rejects.toMatchObject({ status: 409 });
    const replay = await updateReviewHandoff(
      store,
      actor,
      request("assign"),
      requestId
    );
    expect(replay).toEqual({ ...first, idempotent: true });
    expect(replay.item.assigneeName).toBe("Original recipient");
    expect(store.mutationAttempts).toBe(1);
    expect(store.audits.get(requestId)?.request_metadata).toMatchObject({
      assigneeOperatorId: recipient,
    });
    expect(writes(store.clients[2])).toEqual([]);
  });

  it.each(["claim", "release", "assign"] as const)(
    "returns the original %s result without mutating even after the workset changes",
    async action => {
      const store = new HandoffStore();
      if (action === "release") seedOwnClaim(store);
      const first = await updateReviewHandoff(
        store,
        actor,
        request(action),
        requestId
      );
      store.handoffs.clear();
      const replay = await updateReviewHandoff(
        store,
        actor,
        request(action),
        requestId
      );
      expect(replay).toEqual({ ...first, idempotent: true });
      expect(store.handoffs.size).toBe(0);
      expect(store.audits.size).toBe(1);
      expect(store.auditInsertAttempts).toBe(1);
      expect(writes(store.clients[1])).toEqual([]);
    }
  );

  it("binds a new request ID even when a claim is already in the desired state", async () => {
    const store = new HandoffStore();
    seedOwnClaim(store);
    const first = await updateReviewHandoff(
      store,
      actor,
      request("claim"),
      requestId
    );
    expect(first.idempotent).toBe(true);
    expect(store.audits.size).toBe(1);
    await expect(
      updateReviewHandoff(
        store,
        actor,
        {
          ...request("claim"),
          caseId: "102",
        },
        requestId
      )
    ).rejects.toMatchObject({ status: 409 });
    expect(store.handoffs.size).toBe(1);
  });

  it.each(["durable", "authority", "eligible", "role", "recipient"] as const)(
    "rechecks %s authority on identical assignment replay",
    async revoked => {
      const store = new HandoffStore();
      await updateReviewHandoff(store, actor, request("assign"), requestId);
      if (revoked === "role") store.role = "analyst";
      else if (revoked === "recipient") store.recipientAllowed = false;
      else store[revoked] = false;
      await expect(
        updateReviewHandoff(store, actor, request("assign"), requestId)
      ).rejects.toMatchObject({ status: 403 });
      expect(writes(store.clients[1])).toEqual([]);
      expect(store.audits.size).toBe(1);
    }
  );

  it.each(["legacy", "foreign-action", "missing-outcome"])(
    "fails closed for %s audit entries",
    async kind => {
      const store = new HandoffStore();
      await updateReviewHandoff(store, actor, request("claim"), requestId);
      const row = store.audits.get(requestId)!;
      if (kind === "legacy") row.request_digest = null;
      if (kind === "foreign-action") row.action = "settings.update";
      if (kind === "missing-outcome") row.request_metadata = {};
      await expect(
        updateReviewHandoff(store, actor, request("claim"), requestId)
      ).rejects.toMatchObject({ status: 409 });
      expect(writes(store.clients[1])).toEqual([]);
    }
  );
});

describe("handoff mutation and audit atomicity", () => {
  it("keeps a generated request ID stable across a rolled-back serialization attempt", async () => {
    const store = new HandoffStore();
    store.auditFailure = Object.assign(new Error("synthetic serialization"), {
      code: "40001",
    });
    store.auditFailureOnce = true;
    await expect(
      updateReviewHandoff(store, actor, request("claim"))
    ).resolves.toMatchObject({ idempotent: false });
    const auditCalls = store.clients.flatMap(client =>
      client.calls.filter(call =>
        call.sql.includes("INSERT INTO circles_admin.audit")
      )
    );
    expect(auditCalls).toHaveLength(2);
    expect(auditCalls[0].values?.[4]).toBe(auditCalls[1].values?.[4]);
    expect(store.clients[0].calls.at(-1)?.sql).toBe("ROLLBACK");
    expect(store.clients[1].calls.at(-1)?.sql).toBe("COMMIT");
    expect(store.handoffs.size).toBe(1);
    expect(store.audits.size).toBe(1);
  });

  it.each(["claim", "release", "assign"] as const)(
    "rolls back %s when the audit insert returns no outcome",
    async action => {
      const store = new HandoffStore();
      if (action !== "claim") seedOwnClaim(store);
      const before = new Map(store.handoffs);
      store.auditFailure = "empty";
      await expect(
        updateReviewHandoff(store, actor, request(action), requestId)
      ).rejects.toMatchObject({ status: 409 });
      expect(store.handoffs).toEqual(before);
      expect(store.audits.size).toBe(0);
      expect(store.auditInsertAttempts).toBe(3);
      expect(
        store.clients.every(
          client => client.calls.at(-1)?.sql === "ROLLBACK" && client.released
        )
      ).toBe(true);
      expect(
        store.clients.some(client =>
          client.calls.some(call => call.sql === "COMMIT")
        )
      ).toBe(false);
    }
  );

  it.each(["claim", "release", "assign"] as const)(
    "rolls back %s on an audit failure after staged mutations",
    async action => {
      const store = new HandoffStore();
      if (action !== "claim") seedOwnClaim(store);
      const before = new Map(store.handoffs);
      store.auditFailure = Object.assign(new Error("synthetic audit failure"), {
        code: "XX000",
      });
      await expect(
        updateReviewHandoff(store, actor, request(action), requestId)
      ).rejects.toMatchObject({ code: "XX000" });
      expect(store.mutationAttempts).toBeGreaterThan(0);
      expect(store.handoffs).toEqual(before);
      expect(store.audits.size).toBe(0);
      expect(store.clients[0].calls.at(-1)?.sql).toBe("ROLLBACK");
      expect(store.clients[0].released).toBe(true);
    }
  );

  it.each(["claim", "release", "assign"] as const)(
    "recovers two concurrent identical %s deliveries after rolling back the loser's audit conflict",
    async action => {
      const store = new HandoffStore("audit-conflict");
      if (action !== "claim") seedOwnClaim(store);
      const results = await Promise.all([
        updateReviewHandoff(store, actor, request(action), requestId),
        updateReviewHandoff(store, actor, request(action), requestId),
      ]);
      expect(results[0].idempotent).toBe(false);
      expect(results[1]).toEqual({ ...results[0], idempotent: true });
      expect(store.audits.size).toBe(1);
      expect(store.clients[1].calls.at(-1)?.sql).toBe("ROLLBACK");
      expect(store.clients[2].calls.at(-1)?.sql).toBe("COMMIT");
      expect(writes(store.clients[2])).toEqual([]);
      expect(store.clients.every(client => client.released)).toBe(true);
    }
  );

  it("recovers a stale-snapshot duplicate claim key only through a new authorized transaction", async () => {
    const store = new HandoffStore("claim-key");
    const results = await Promise.all([
      updateReviewHandoff(store, actor, request("claim"), requestId),
      updateReviewHandoff(store, actor, request("claim"), requestId),
    ]);
    expect(results[1]).toEqual({ ...results[0], idempotent: true });
    expect(store.handoffs.size).toBe(1);
    expect(store.audits.size).toBe(1);
    expect(store.clients[1].calls.at(-1)?.sql).toBe("ROLLBACK");
    expect(writes(store.clients[2])).toEqual([]);
  });

  it("rejects a concurrent changed payload after rolling back the conflict", async () => {
    const store = new HandoffStore("audit-conflict");
    const results = await Promise.allSettled([
      updateReviewHandoff(store, actor, request("claim"), requestId),
      updateReviewHandoff(
        store,
        actor,
        { ...request("claim"), caseId: "102" },
        requestId
      ),
    ]);
    expect(results[0].status).toBe("fulfilled");
    expect(results[1]).toMatchObject({
      status: "rejected",
      reason: { status: 409 },
    });
    expect([...store.handoffs.keys()]).toEqual([101]);
    expect(store.audits.size).toBe(1);
    expect(store.clients[1].calls.at(-1)?.sql).toBe("ROLLBACK");
    expect(writes(store.clients[2])).toEqual([]);
  });
});
