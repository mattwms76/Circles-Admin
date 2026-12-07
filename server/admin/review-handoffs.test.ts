// Author: Grok
import { describe, expect, it } from "vitest";
import {
  checkReviewHandoffStorage,
  loadReviewHandoffs,
  parseReviewHandoffListInput,
  parseReviewHandoffUpdateInput,
  REVIEW_HANDOFF_MAX_OPEN_CLAIMS,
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

async function storageCatalogQuery(ready: boolean): Promise<string> {
  const { pool, client } = poolFor(sql =>
    sql.includes("FROM pg_catalog.pg_class relation") ? [{ ready }] : []
  );
  expect(await checkReviewHandoffStorage(pool)).toBe(ready);
  return client.calls[0]?.sql ?? "";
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
    openClaims?: number;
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
      return (options.existing ?? []).map(row => ({
        claim_origin: "legacy",
        ...row,
      }));
    }
    if (
      sql.includes("FROM circles_admin.review_handoffs") &&
      sql.includes("count(*)::int AS total")
    ) {
      return [{ total: options.openClaims ?? 0 }];
    }
    if (sql.includes("INSERT INTO circles_admin.review_handoffs")) {
      if (options.throwOnInsert) throw options.throwOnInsert;
      return options.inserted ?? [{ claimed_at: "2026-10-26T12:00:00.000Z" }];
    }
    if (sql.includes("INSERT INTO circles_admin.audit")) {
      return [{ id: "7f5c944b-4681-4ec5-b6d2-2b30f5c7c260" }];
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

describe("review handoff prepared-policy catalog", () => {
  it("rejects runtime UPDATE, TRUNCATE, REFERENCES and TRIGGER ACL drift", async () => {
    const query = await storageCatalogQuery(false);
    expect(query).toContain(
      "NOT has_table_privilege('circles_admin_runtime', relation.oid, 'UPDATE,TRUNCATE,REFERENCES,TRIGGER')"
    );
  });

  it("requires only the exact permissive runtime SELECT, INSERT, and DELETE policies", async () => {
    const query = await storageCatalogQuery(true);

    expect(query).toContain(
      "('circles_admin_review_handoffs_runtime_select', 'r'::\"char\", 'true'::text, NULL::text)"
    );
    expect(query).toContain(
      "('circles_admin_review_handoffs_runtime_insert', 'a'::\"char\", NULL::text, 'true'::text)"
    );
    expect(query).toContain(
      "('circles_admin_review_handoffs_runtime_delete', 'd'::\"char\", 'true'::text, NULL::text)"
    );
    expect(query).toContain(
      "(SELECT count(*) FROM pg_catalog.pg_policy policy WHERE policy.polrelid = relation.oid) = 3"
    );
    expect(query).toContain("policy.polcmd <> expected.policy_command");
    expect(query).toContain("policy.polpermissive IS DISTINCT FROM true");
    expect(query).toContain(
      "policy.polroles IS DISTINCT FROM ARRAY['circles_admin_runtime'::regrole::oid]"
    );
    expect(query).toContain(
      "expected.using_expression IS NULL AND policy.polqual IS NOT NULL"
    );
    expect(query).toContain(
      "expected.check_expression IS NULL AND policy.polwithcheck IS NOT NULL"
    );
    expect(query).toContain(
      "pg_catalog.pg_get_expr(policy.polqual, relation.oid) IS DISTINCT FROM expected.using_expression"
    );
    expect(query).toContain(
      "pg_catalog.pg_get_expr(policy.polwithcheck, relation.oid) IS DISTINCT FROM expected.check_expression"
    );
  });

  it.each([
    [
      "an INSERT policy with WITH CHECK(false)",
      "pg_catalog.pg_get_expr(policy.polwithcheck, relation.oid) IS DISTINCT FROM expected.check_expression",
    ],
    [
      "a duplicate SELECT with no INSERT policy",
      "('circles_admin_review_handoffs_runtime_insert', 'a'::\"char\", NULL::text, 'true'::text)",
    ],
    [
      "an extra policy",
      "(SELECT count(*) FROM pg_catalog.pg_policy policy WHERE policy.polrelid = relation.oid) = 3",
    ],
    [
      "a policy for a foreign role",
      "policy.polroles IS DISTINCT FROM ARRAY['circles_admin_runtime'::regrole::oid]",
    ],
    [
      "a policy with the wrong command",
      "policy.polcmd <> expected.policy_command",
    ],
    ["a nonpermissive policy", "policy.polpermissive IS DISTINCT FROM true"],
  ])("fails closed when catalog metadata reports %s", async (_case, guard) => {
    const query = await storageCatalogQuery(false);
    expect(query).toContain(guard);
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
            claim_origin: "assigned",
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
          claimOrigin: "assigned",
        },
        {
          caseId: "102",
          circleId: "10",
          assigneeName: null,
          claimedByCurrentActor: false,
          claimedAt: null,
          claimOrigin: null,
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
    expect(insert?.sql).toContain("claim_origin");
    expect(insert?.sql).toContain("'self'");
    expect(response.item).toHaveProperty("claimOrigin", "self");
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
          call.sql.includes("source_case.status = 'open'") &&
          call.sql.includes("review_handoff_has_valid_provider_session") &&
          call.sql.includes("handoff.claim_origin = 'self'")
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

describe("review handoff audit and claim caps", () => {
  it("records an audit row for a claim and a release", async () => {
    const { pool, client } = poolFor(standardResponder());
    await updateReviewHandoff(
      pool,
      actor,
      { circleId: "10", caseId: "101", action: "claim" },
      "9f0f2a52-1f7b-4a2f-9c1a-6a2a5b3c4d5e"
    );
    const claimAudit = client.calls.find(call =>
      call.sql.includes("INSERT INTO circles_admin.audit")
    );
    expect(claimAudit?.values).toEqual([
      expect.any(String),
      actor.operatorId,
      expect.any(String),
      expect.any(String),
      "9f0f2a52-1f7b-4a2f-9c1a-6a2a5b3c4d5e",
      "review_handoff.claim",
      "moderation_case",
      "101",
      "Circle 10",
      expect.stringMatching(/^[a-f0-9]{64}$/),
      expect.any(String),
    ]);

    const release = poolFor(
      standardResponder({
        existing: [
          {
            assignee_operator_id: actor.operatorId,
            claimed_at: "2026-10-26T12:00:00.000Z",
          },
        ],
      })
    );
    await updateReviewHandoff(release.pool, actor, {
      circleId: "10",
      caseId: "101",
      action: "release",
    });
    expect(
      release.client.calls.some(
        call =>
          call.sql.includes("INSERT INTO circles_admin.audit") &&
          call.values?.[5] === "review_handoff.release"
      )
    ).toBe(true);
  });

  it("refuses a new claim once the operator holds the open-claim cap", async () => {
    const { pool } = poolFor(
      standardResponder({ openClaims: REVIEW_HANDOFF_MAX_OPEN_CLAIMS })
    );
    await expect(
      updateReviewHandoff(pool, actor, {
        circleId: "10",
        caseId: "101",
        action: "claim",
      })
    ).rejects.toMatchObject({
      status: 429,
      message: "Release some claimed review cases before claiming more",
    });
  });

  it("lets an operator re-claim their own case even at the cap", async () => {
    // Claiming the same case again is idempotent and must never be blocked by
    // the cap, or an operator at the cap could not refresh their own workset.
    const { pool } = poolFor(
      standardResponder({
        openClaims: REVIEW_HANDOFF_MAX_OPEN_CLAIMS,
        existing: [
          {
            assignee_operator_id: actor.operatorId,
            claimed_at: "2026-10-26T12:00:00.000Z",
          },
        ],
      })
    );
    await expect(
      updateReviewHandoff(pool, actor, {
        circleId: "10",
        caseId: "101",
        action: "claim",
      })
    ).resolves.toMatchObject({ idempotent: true });
  });
});
