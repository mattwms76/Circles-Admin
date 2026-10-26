import { describe, expect, it } from "vitest";
import {
  checkReviewHandoffStorage,
  loadReviewHandoffs,
  parseReviewHandoffListInput,
  parseReviewHandoffUpdateInput,
  updateReviewHandoff,
} from "./review-handoffs";
import { AdminServiceError } from "./service";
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
  name: "Current moderator",
  email: "current@example.test",
  role: "moderator",
  openId: "current-open-id",
  isPlatformAdmin: true,
  sessionFingerprint: "a".repeat(64),
  expiresAt: new Date(Date.now() + 60_000),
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

  release(): void {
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

function activeOperator(role: AdminIdentity["role"] = "moderator"): Row[] {
  return [
    {
      operator_id: actor.operatorId,
      name: "Current moderator",
      open_id: actor.openId,
      role,
    },
  ];
}

function standardResponder(
  options: {
    role?: AdminIdentity["role"];
    durable?: boolean;
    authority?: boolean;
    listRows?: Row[];
    target?: Row[];
    existing?: Row[];
    inserted?: Row[];
    throwOnInsert?: Error;
  } = {}
) {
  return (sql: string): Row[] => {
    if (sql.includes("FROM pg_catalog.pg_class relation"))
      return [{ ready: true }];
    if (
      sql.includes("FROM circles_admin.operators o") &&
      sql.includes("JOIN circles_admin.sessions s")
    ) {
      return options.durable === false ? [] : activeOperator(options.role);
    }
    if (sql.includes("FROM circles_app.memberships membership")) {
      return options.authority === false ? [] : [{ source_user_id: 17 }];
    }
    if (sql.includes('FROM circles_app."moderationCases" source_case')) {
      return options.listRows ?? [];
    }
    if (sql.includes("AS eligible")) {
      return (
        options.target ?? [{ case_id: 101, circle_id: 10, eligible: true }]
      ).map(row => ({
        ...row,
        eligible: row.eligible ?? row.subject_user_id !== Number(actor.id),
      }));
    }
    if (
      sql.includes("FROM circles_admin.review_handoffs") &&
      sql.includes("assignee_operator_id::text")
    ) {
      return options.existing ?? [];
    }
    if (sql.includes("INSERT INTO circles_admin.review_handoffs")) {
      if (options.throwOnInsert) throw options.throwOnInsert;
      return options.inserted ?? [{ claimed_at: "2026-10-26T12:00:00.000Z" }];
    }
    return [];
  };
}

describe("review handoff contracts", () => {
  it("requires a bounded exact-circle scope and forbids client assignee identity", () => {
    expect(() => parseReviewHandoffListInput({})).toThrow(
      "Invalid circle identifier"
    );
    expect(() =>
      parseReviewHandoffListInput({ circleId: "10", limit: "51" })
    ).toThrow("Invalid review handoff limit");
    expect(parseReviewHandoffListInput({ circleId: "10", limit: "2" })).toEqual(
      {
        circleId: 10,
        limit: 2,
      }
    );
    expect(() =>
      parseReviewHandoffUpdateInput({
        circleId: "10",
        caseId: "101",
        action: "claim",
        assigneeOperatorId: actor.operatorId,
      })
    ).toThrow("Invalid review handoff request");
  });

  it("uses catalog metadata only for prepared-storage readiness", async () => {
    const { pool, client } = poolFor(sql =>
      sql.includes("FROM pg_catalog.pg_class relation") ? [{ ready: true }] : []
    );
    await expect(checkReviewHandoffStorage(pool)).resolves.toBe(true);
    expect(client.calls[0]?.sql).toContain("pg_catalog.pg_class");
    expect(client.calls[0]?.sql).not.toContain(
      "FROM circles_admin.review_handoffs"
    );
  });

  it("fails closed with 503 when the additive table is absent rather than inventing a workset", async () => {
    const { pool, client } = poolFor(() => []);
    await expect(
      loadReviewHandoffs(pool, actor, { circleId: "10" })
    ).rejects.toMatchObject({
      status: 503,
    });
    expect(
      client.calls.some(call => call.sql.includes("circles_app.memberships"))
    ).toBe(false);
  });
});

describe("review handoff reads", () => {
  it("caps the exact-circle open workset and returns only safe scoped assignment fields", async () => {
    const { pool, client } = poolFor(
      standardResponder({
        listRows: [
          {
            case_id: 103,
            circle_id: 10,
            assignee_name: "Eligible reviewer",
            claimed_by_current_actor: false,
            claimed_at: "2026-10-26T12:00:00.000Z",
          },
          {
            case_id: 102,
            circle_id: 10,
            assignee_name: null,
            claimed_by_current_actor: false,
            claimed_at: null,
          },
          {
            case_id: 101,
            circle_id: 10,
            assignee_name: "Current moderator",
            claimed_by_current_actor: true,
            claimed_at: "2026-10-26T11:00:00.000Z",
          },
        ],
      })
    );
    const response = await loadReviewHandoffs(pool, actor, {
      circleId: "10",
      limit: "2",
    });
    expect(response).toEqual({
      circleId: "10",
      limit: 2,
      hasMore: true,
      items: [
        {
          caseId: "103",
          circleId: "10",
          assigneeName: "Eligible reviewer",
          claimedByCurrentActor: false,
          claimedAt: "2026-10-26T12:00:00.000Z",
        },
        {
          caseId: "102",
          circleId: "10",
          assigneeName: null,
          claimedByCurrentActor: false,
          claimedAt: null,
        },
      ],
    });
    const listQuery = client.calls.find(
      call =>
        call.sql.includes('FROM circles_app."moderationCases" source_case') &&
        call.sql.includes("ORDER BY source_case.id DESC")
    );
    expect(listQuery?.values).toEqual([
      10,
      17,
      actor.operatorId,
      3,
      actor.openId,
      actor.sessionFingerprint,
    ]);
    expect(listQuery?.sql).toContain("source_case.status = 'open'");
    expect(listQuery?.sql).toContain(
      "assignee_membership.role::text IN ('owner', 'moderator')"
    );
    expect(listQuery?.sql).not.toContain("assignee.email");
    expect(JSON.stringify(response)).not.toMatch(
      /openId|email|subject|note|token|fingerprint/i
    );
  });

  it.each(["owner", "admin", "moderator"] as const)(
    "accepts a current source-circle moderator mapping for fresh %s operator role",
    async role => {
      const { pool } = poolFor(standardResponder({ role }));
      await expect(
        loadReviewHandoffs(pool, { ...actor, role }, { circleId: "10" })
      ).resolves.toMatchObject({
        circleId: "10",
      });
    }
  );

  it("denies an analyst before source membership or workset reads", async () => {
    const { pool, client } = poolFor(standardResponder({ role: "analyst" }));
    await expect(
      loadReviewHandoffs(
        pool,
        { ...actor, role: "analyst" },
        { circleId: "10" }
      )
    ).rejects.toMatchObject({
      status: 403,
    });
    expect(
      client.calls.some(call =>
        call.sql.includes("FROM circles_app.memberships membership")
      )
    ).toBe(false);
    expect(client.calls.some(call => call.sql.includes("source_case"))).toBe(
      false
    );
  });

  it("denies a revoked durable session before source membership reads", async () => {
    const { pool, client } = poolFor(standardResponder({ durable: false }));
    await expect(
      loadReviewHandoffs(pool, actor, { circleId: "10" })
    ).rejects.toMatchObject({
      status: 403,
    });
    expect(
      client.calls.some(call =>
        call.sql.includes("FROM circles_app.memberships membership")
      )
    ).toBe(false);
  });

  it("does not let console-admin status replace pending or lost native membership", async () => {
    const { pool, client } = poolFor(standardResponder({ authority: false }));
    await expect(
      loadReviewHandoffs(
        pool,
        { ...actor, isPlatformAdmin: true },
        { circleId: "10" }
      )
    ).rejects.toMatchObject({
      status: 403,
    });
    expect(
      client.calls.some(call =>
        call.sql.includes('FROM circles_app."moderationCases" source_case')
      )
    ).toBe(false);
  });
});

describe("review handoff claim and release", () => {
  it("self-claims only an open case in the authorized exact circle and never calls source resolution", async () => {
    const { pool, client } = poolFor(standardResponder());
    const response = await updateReviewHandoff(pool, actor, {
      circleId: "10",
      caseId: "101",
      action: "claim",
    });
    expect(response).toMatchObject({
      action: "claim",
      idempotent: false,
      item: { caseId: "101", circleId: "10", claimedByCurrentActor: true },
    });
    const lock = client.calls.find(call =>
      call.sql.includes("pg_advisory_xact_lock")
    );
    expect(lock?.values).toEqual([101]);
    const insert = client.calls.find(call =>
      call.sql.includes("INSERT INTO circles_admin.review_handoffs")
    );
    expect(insert?.values).toEqual([101, 10, actor.operatorId]);
    expect(
      client.calls.some(call =>
        /native_moderation_resolve|UPDATE\s+circles_app/i.test(call.sql)
      )
    ).toBe(false);
  });

  it("rejects a foreign-circle target and a self-subject case without inserting a claim", async () => {
    const foreign = poolFor(standardResponder({ target: [] }));
    await expect(
      updateReviewHandoff(foreign.pool, actor, {
        circleId: "10",
        caseId: "401",
        action: "claim",
      })
    ).rejects.toMatchObject({ status: 403 });
    expect(
      foreign.client.calls.some(call =>
        call.sql.includes("INSERT INTO circles_admin.review_handoffs")
      )
    ).toBe(false);

    const self = poolFor(
      standardResponder({
        target: [{ case_id: 101, circle_id: 10, subject_user_id: 17 }],
      })
    );
    await expect(
      updateReviewHandoff(self.pool, actor, {
        circleId: "10",
        caseId: "101",
        action: "claim",
      })
    ).rejects.toMatchObject({ status: 403 });
    expect(
      self.client.calls.some(call =>
        call.sql.includes("INSERT INTO circles_admin.review_handoffs")
      )
    ).toBe(false);
  });

  it("returns 409 for another claimer, while a repeated self-claim is idempotent", async () => {
    const claimedByOther = poolFor(
      standardResponder({
        existing: [
          {
            assignee_operator_id: "1f7f6b30-ec4b-4bf8-92f5-4bd544c6a112",
            claimed_at: new Date(),
          },
        ],
      })
    );
    await expect(
      updateReviewHandoff(claimedByOther.pool, actor, {
        circleId: "10",
        caseId: "101",
        action: "claim",
      })
    ).rejects.toMatchObject({ status: 409 });

    const selfClaim = poolFor(
      standardResponder({
        existing: [
          { assignee_operator_id: actor.operatorId, claimed_at: new Date() },
        ],
      })
    );
    await expect(
      updateReviewHandoff(selfClaim.pool, actor, {
        circleId: "10",
        caseId: "101",
        action: "claim",
      })
    ).resolves.toMatchObject({
      idempotent: true,
      item: { claimedByCurrentActor: true },
    });
    expect(
      selfClaim.client.calls.some(call =>
        call.sql.includes("INSERT INTO circles_admin.review_handoffs")
      )
    ).toBe(false);
  });

  it("allows only the current claimer to release and parameterizes the delete", async () => {
    const otherRelease = poolFor(
      standardResponder({
        existing: [
          { assignee_operator_id: "1f7f6b30-ec4b-4bf8-92f5-4bd544c6a112" },
        ],
      })
    );
    await expect(
      updateReviewHandoff(otherRelease.pool, actor, {
        circleId: "10",
        caseId: "101",
        action: "release",
      })
    ).rejects.toMatchObject({ status: 403 });

    const ownRelease = poolFor(
      standardResponder({
        existing: [{ assignee_operator_id: actor.operatorId }],
      })
    );
    await expect(
      updateReviewHandoff(ownRelease.pool, actor, {
        circleId: "10",
        caseId: "101",
        action: "release",
      })
    ).resolves.toMatchObject({
      action: "release",
      item: { claimedByCurrentActor: false },
    });
    const removal = ownRelease.client.calls.find(
      call =>
        call.sql.includes("DELETE FROM circles_admin.review_handoffs") &&
        call.sql.includes("assignee_operator_id = $3::uuid")
    );
    expect(removal?.values).toEqual([101, 10, actor.operatorId]);
  });

  it("cleans advisory rows for non-open source cases and maps a racing unique claim to 409", async () => {
    const duplicate = Object.assign(new Error("duplicate claim"), {
      code: "23505",
    });
    const { pool, client } = poolFor(
      standardResponder({ throwOnInsert: duplicate })
    );
    await expect(
      updateReviewHandoff(pool, actor, {
        circleId: "10",
        caseId: "101",
        action: "claim",
      })
    ).rejects.toMatchObject({ status: 409 });
    expect(
      client.calls.some(
        call =>
          call.sql.includes("NOT EXISTS") &&
          call.sql.includes("source_case.status = 'open'")
      )
    ).toBe(true);
    expect(client.calls.some(call => call.sql === "ROLLBACK")).toBe(true);
    expect(client.released).toBe(true);
  });

  it("preserves typed AdminService errors rather than treating authorization denial as a race", async () => {
    const { pool } = poolFor(standardResponder({ authority: false }));
    await expect(
      updateReviewHandoff(pool, actor, {
        circleId: "10",
        caseId: "101",
        action: "claim",
      })
    ).rejects.toBeInstanceOf(AdminServiceError);
  });
});
