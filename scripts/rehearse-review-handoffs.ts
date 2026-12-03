import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import {
  checkReviewHandoffStorage,
  loadReviewHandoffs,
  updateReviewHandoff,
} from "../server/admin/review-handoffs";
import { AdminServiceError } from "../server/admin/service";
import {
  createDurableAdminSession,
  fingerprintSessionId,
} from "../server/admin/store";
import type { AdminIdentity } from "../server/admin/types";

const socket = process.env.REHEARSAL_SOCKET;
if (!socket?.startsWith("/tmp/circles-admin-rehearsal.")) {
  throw new Error(
    "Only a disposable review-handoff rehearsal socket is accepted."
  );
}

const options = {
  host: socket,
  port: 55439,
  database: "postgres",
  connectionTimeoutMillis: 8_000,
};
// Exactly two pools: one fixture owner and one constrained runtime client.
const owner = new Pool({ ...options, user: "postgres", max: 1 });
const runtime = new Pool({ ...options, user: "circles_admin_runtime", max: 2 });
const base = 900_000_000 + Math.floor(Math.random() * 10_000_000);
const circleId = base;
const foreignCircleId = base + 1;
const postId = base + 100;
const foreignPostId = base + 101;
const caseId = base + 200;
const foreignCaseId = base + 201;
const ownerUserId = base + 10;
const moderatorAUserId = base + 11;
const moderatorBUserId = base + 12;
const subjectUserId = base + 13;
const analystUserId = base + 14;
const pendingUserId = base + 15;
const lostUserId = base + 16;
const operatorIds = Array.from({ length: 7 }, () => randomUUID());
const openPrefix = `handoff-${randomUUID()}`;
let passed = 0;

async function within<T>(label: string, work: () => Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      work(),
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error(`${label} timed out`)),
          10_000
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function check(label: string, work: () => Promise<void>): Promise<void> {
  await within(label, work);
  passed++;
  console.log(`PASS ${label}`);
}

async function actorFor(input: {
  index: number;
  userId: number;
  name: string;
  openId: string;
  role: AdminIdentity["role"];
}): Promise<AdminIdentity> {
  const operatorId = operatorIds[input.index]!;
  const fingerprint = fingerprintSessionId(randomUUID());
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
  await owner.query(
    `INSERT INTO circles_admin.operators (id, name, email, open_id, role)
     VALUES ($1::uuid, $2, $3, $4, $5)`,
    [
      operatorId,
      input.name,
      `${input.openId}@example.test`,
      input.openId,
      input.role,
    ]
  );
  await createDurableAdminSession(runtime, {
    fingerprint,
    operatorId,
    appId: "circles-admin-review-handoff-rehearsal",
    expiresAt,
  });
  return {
    id: String(input.userId),
    operatorId,
    name: input.name,
    email: `${input.openId}@example.test`,
    role: input.role,
    openId: input.openId,
    isPlatformAdmin: input.role === "admin",
    sessionFingerprint: fingerprint,
    expiresAt,
  };
}

async function expectStatus(
  work: () => Promise<unknown>,
  status: number
): Promise<void> {
  await assert.rejects(
    work,
    error => error instanceof AdminServiceError && error.status === status
  );
}

try {
  await owner.query("SET statement_timeout = '8s'");
  await runtime.query("SET statement_timeout = '8s'");

  await check("prepared storage and restrictive role posture", async () => {
    assert.equal(await checkReviewHandoffStorage(runtime), true);
    const row = (
      await owner.query(
        `SELECT relation.relrowsecurity AS rls_enabled,
                relation.relforcerowsecurity AS rls_forced,
                has_table_privilege('circles_admin_runtime', 'circles_admin.review_handoffs', 'SELECT,INSERT,DELETE') AS runtime_crud,
                has_table_privilege('circles_admin_runtime', 'circles_admin.review_handoffs', 'UPDATE') AS runtime_update,
                has_table_privilege('circles_admin_native_executor', 'circles_admin.review_handoffs', 'SELECT,INSERT,UPDATE,DELETE') AS executor_access,
                has_table_privilege('anon', 'circles_admin.review_handoffs', 'SELECT') AS anon_access,
                has_table_privilege('authenticated', 'circles_admin.review_handoffs', 'SELECT') AS authenticated_access,
                has_table_privilege('service_role', 'circles_admin.review_handoffs', 'SELECT') AS service_access
           FROM pg_catalog.pg_class relation
           JOIN pg_catalog.pg_namespace namespace ON namespace.oid = relation.relnamespace
          WHERE namespace.nspname = 'circles_admin'
            AND relation.relname = 'review_handoffs'
          LIMIT 1`
      )
    ).rows[0];
    assert.deepEqual(row, {
      rls_enabled: true,
      rls_forced: true,
      runtime_crud: true,
      runtime_update: false,
      executor_access: false,
      anon_access: false,
      authenticated_access: false,
      service_access: false,
    });
  });

  const ownerOpenId = `${openPrefix}-owner`;
  const moderatorAOpenId = `${openPrefix}-moderator-a`;
  const moderatorBOpenId = `${openPrefix}-moderator-b`;
  const subjectOpenId = `${openPrefix}-subject`;
  const analystOpenId = `${openPrefix}-analyst`;
  const pendingOpenId = `${openPrefix}-pending`;
  const lostOpenId = `${openPrefix}-lost`;

  const fixtureSql = `INSERT INTO circles_app.users (id, "openId", name, role) VALUES
      ($1, $2, 'Synthetic handoff owner', 'user'),
      ($3, $4, 'Synthetic moderator A', 'user'),
      ($5, $6, 'Synthetic moderator B', 'user'),
      ($7, $8, 'Synthetic case subject', 'user'),
      ($9, $10, 'Synthetic analyst', 'user'),
      ($11, $12, 'Synthetic pending member', 'user'),
      ($13, $14, 'Synthetic lost member', 'user');
     INSERT INTO circles_app.circles (id, "ownerId", name, description, category, privacy) VALUES
      ($15, $1, 'Synthetic handoff circle', 'Synthetic only', 'Testing', 'private'),
      ($16, $1, 'Synthetic foreign circle', 'Synthetic only', 'Testing', 'private');
     INSERT INTO circles_app.memberships ("circleId", "userId", role) VALUES
      ($15, $1, 'owner'), ($16, $1, 'owner'),
      ($15, $3, 'moderator'), ($16, $3, 'moderator'),
      ($15, $5, 'moderator'),
      ($15, $7, 'moderator'),
      ($15, $9, 'moderator'),
      ($15, $11, 'pending'),
      ($15, $13, 'moderator');
     INSERT INTO circles_app.posts (id, "authorId", "circleId", text, "mediaType") VALUES
      ($17, $7, $15, 'Synthetic review case only', 'text'),
      ($18, $7, $16, 'Synthetic foreign review case only', 'text');
     INSERT INTO circles_app."moderationCases"
      (id, "circleId", "postId", "sourcePostId", "subjectUserId", "reportCount", reasons)
     VALUES
      ($19, $15, $17, $17, $7, 1, '[]'::jsonb),
      ($20, $16, $18, $18, $7, 1, '[]'::jsonb);`;
  const fixtureValues = [
    ownerUserId,
    ownerOpenId,
    moderatorAUserId,
    moderatorAOpenId,
    moderatorBUserId,
    moderatorBOpenId,
    subjectUserId,
    subjectOpenId,
    analystUserId,
    analystOpenId,
    pendingUserId,
    pendingOpenId,
    lostUserId,
    lostOpenId,
    circleId,
    foreignCircleId,
    postId,
    foreignPostId,
    caseId,
    foreignCaseId,
  ];
  for (const statement of fixtureSql.split(";").filter(sql => sql.trim())) {
    const indexes: number[] = [];
    const parameterized = statement.replace(/\$(\d+)/g, (_match, number) => {
      const index = Number(number) - 1;
      if (!indexes.includes(index)) indexes.push(index);
      return `$${indexes.indexOf(index) + 1}`;
    });
    await owner.query(
      parameterized,
      indexes.map(index => fixtureValues[index])
    );
  }

  const ownerActor = await actorFor({
    index: 0,
    userId: ownerUserId,
    name: "Synthetic handoff owner",
    openId: ownerOpenId,
    role: "admin",
  });
  const moderatorA = await actorFor({
    index: 1,
    userId: moderatorAUserId,
    name: "Synthetic moderator A",
    openId: moderatorAOpenId,
    role: "moderator",
  });
  const moderatorB = await actorFor({
    index: 2,
    userId: moderatorBUserId,
    name: "Synthetic moderator B",
    openId: moderatorBOpenId,
    role: "moderator",
  });
  const analyst = await actorFor({
    index: 3,
    userId: analystUserId,
    name: "Synthetic analyst",
    openId: analystOpenId,
    role: "analyst",
  });
  const pending = await actorFor({
    index: 4,
    userId: pendingUserId,
    name: "Synthetic pending member",
    openId: pendingOpenId,
    role: "moderator",
  });
  const lost = await actorFor({
    index: 5,
    userId: lostUserId,
    name: "Synthetic lost member",
    openId: lostOpenId,
    role: "moderator",
  });
  const subject = await actorFor({
    index: 6,
    userId: subjectUserId,
    name: "Synthetic case subject",
    openId: subjectOpenId,
    role: "moderator",
  });

  await check(
    "source owner and moderator receive only a capped exact-circle open workset",
    async () => {
      const ownerWorkset = await loadReviewHandoffs(runtime, ownerActor, {
        circleId: String(circleId),
        limit: "1",
      });
      const moderatorWorkset = await loadReviewHandoffs(runtime, moderatorA, {
        circleId: String(circleId),
        limit: "50",
      });
      assert.equal(ownerWorkset.items.length, 1);
      assert.deepEqual(Object.keys(moderatorWorkset.items[0]!).sort(), [
        "assigneeName",
        "caseId",
        "circleId",
        "claimedAt",
        "claimedByCurrentActor",
      ]);
      assert.equal(moderatorWorkset.items[0]?.caseId, String(caseId));
    }
  );

  await check(
    "analyst, pending member, and lost membership cannot read or claim",
    async () => {
      await expectStatus(
        () =>
          loadReviewHandoffs(runtime, analyst, { circleId: String(circleId) }),
        403
      );
      await expectStatus(
        () =>
          loadReviewHandoffs(runtime, pending, { circleId: String(circleId) }),
        403
      );
      await owner.query(
        `DELETE FROM circles_app.memberships WHERE "circleId" = $1::int AND "userId" = $2::int`,
        [circleId, lostUserId]
      );
      await expectStatus(
        () =>
          updateReviewHandoff(runtime, lost, {
            circleId: String(circleId),
            caseId: String(caseId),
            action: "claim",
          }),
        403
      );
    }
  );

  await check(
    "foreign-circle and self-subject claims are rejected without source decisions",
    async () => {
      await expectStatus(
        () =>
          updateReviewHandoff(runtime, moderatorA, {
            circleId: String(circleId),
            caseId: String(foreignCaseId),
            action: "claim",
          }),
        403
      );
      await expectStatus(
        () =>
          updateReviewHandoff(runtime, subject, {
            circleId: String(circleId),
            caseId: String(caseId),
            action: "claim",
          }),
        403
      );
      const sourceStatus = await owner.query(
        `SELECT status FROM circles_app."moderationCases" WHERE id = $1::int LIMIT 1`,
        [caseId]
      );
      assert.equal(sourceStatus.rows[0]?.status, "open");
    }
  );

  let winningActor: AdminIdentity;
  let losingActor: AdminIdentity;
  await check(
    "racing claims serialize to one advisory owner and one 409 conflict",
    async () => {
      const results = await Promise.allSettled([
        updateReviewHandoff(runtime, moderatorA, {
          circleId: String(circleId),
          caseId: String(caseId),
          action: "claim",
        }),
        updateReviewHandoff(runtime, moderatorB, {
          circleId: String(circleId),
          caseId: String(caseId),
          action: "claim",
        }),
      ]);
      const successes = results.filter(
        (
          result
        ): result is PromiseFulfilledResult<
          Awaited<ReturnType<typeof updateReviewHandoff>>
        > => result.status === "fulfilled"
      );
      const failures = results.filter(
        (result): result is PromiseRejectedResult =>
          result.status === "rejected"
      );
      assert.equal(successes.length, 1);
      assert.equal(failures.length, 1);
      assert(failures[0]?.reason instanceof AdminServiceError);
      assert.equal(failures[0]?.reason.status, 409);
      winningActor =
        results[0]?.status === "fulfilled" ? moderatorA : moderatorB;
      losingActor = winningActor === moderatorA ? moderatorB : moderatorA;
      const claimed = await loadReviewHandoffs(runtime, winningActor, {
        circleId: String(circleId),
      });
      assert.equal(claimed.items[0]?.claimedByCurrentActor, true);
    }
  );

  await check(
    "only the claimer releases; durable session revocation fails closed",
    async () => {
      await expectStatus(
        () =>
          updateReviewHandoff(runtime, losingActor, {
            circleId: String(circleId),
            caseId: String(caseId),
            action: "release",
          }),
        403
      );
      const released = await updateReviewHandoff(runtime, winningActor, {
        circleId: String(circleId),
        caseId: String(caseId),
        action: "release",
      });
      assert.equal(released.action, "release");
      await runtime.query(
        `UPDATE circles_admin.sessions SET revoked_at = now() WHERE fingerprint = $1`,
        [moderatorB.sessionFingerprint]
      );
      await expectStatus(
        () =>
          loadReviewHandoffs(runtime, moderatorB, {
            circleId: String(circleId),
          }),
        403
      );
    }
  );

  await check(
    "source case deletion cascades advisory cleanup without a final-decision mutation",
    async () => {
      await updateReviewHandoff(runtime, moderatorA, {
        circleId: String(circleId),
        caseId: String(caseId),
        action: "claim",
      });
      await owner.query(
        `DELETE FROM circles_app."moderationCases" WHERE id = $1::int`,
        [caseId]
      );
      const remaining = await runtime.query(
        `SELECT count(*)::int AS count FROM circles_admin.review_handoffs WHERE case_id = $1::int`,
        [caseId]
      );
      assert.equal(remaining.rows[0]?.count, 0);
    }
  );

  await check(
    "stale source-role and revoked-operator claims can be reclaimed without broader assignment permission",
    async () => {
      await owner.query(
        `UPDATE circles_admin.sessions SET revoked_at = NULL WHERE fingerprint = $1`,
        [moderatorB.sessionFingerprint]
      );
      await owner.query(
        `INSERT INTO circles_app."moderationCases" (id,"circleId","postId","sourcePostId","subjectUserId","reportCount",reasons) VALUES($1,$2,$3,$3,$4,1,'[]'::jsonb)`,
        [caseId, circleId, postId, subjectUserId]
      );
      await updateReviewHandoff(runtime, moderatorA, {
        circleId: String(circleId),
        caseId: String(caseId),
        action: "claim",
      });
      await owner.query(
        `UPDATE circles_app.memberships SET role='member' WHERE "circleId"=$1 AND "userId"=$2`,
        [circleId, moderatorAUserId]
      );
      const lostView = await loadReviewHandoffs(runtime, moderatorB, {
        circleId: String(circleId),
      });
      assert.equal(lostView.items[0]?.assigneeName, null);
      const newClaim = await updateReviewHandoff(runtime, moderatorB, {
        circleId: String(circleId),
        caseId: String(caseId),
        action: "claim",
      });
      assert.equal(newClaim.item.claimedByCurrentActor, true);
      await owner.query(
        `UPDATE circles_admin.operators SET status='revoked' WHERE id=$1::uuid`,
        [moderatorB.operatorId]
      );
      const reclaimed = await updateReviewHandoff(runtime, ownerActor, {
        circleId: String(circleId),
        caseId: String(caseId),
        action: "claim",
      });
      assert.equal(reclaimed.item.assigneeName, ownerActor.name);
    }
  );
  await check(
    "exact prepared policy catalog rejects semantic policy drift",
    async () => {
      const cases: Array<{ label: string; sql: string }> = [
        ...["TRUNCATE", "REFERENCES", "TRIGGER"].map(privilege => ({
          label: `unnecessary runtime ${privilege} privilege`,
          sql: `GRANT ${privilege} ON circles_admin.review_handoffs TO circles_admin_runtime`,
        })),
        {
          label: "INSERT WITH CHECK(false)",
          sql: `ALTER POLICY circles_admin_review_handoffs_runtime_insert
                  ON circles_admin.review_handoffs WITH CHECK (false)`,
        },
        {
          label: "duplicate SELECT with no INSERT",
          sql: `DROP POLICY circles_admin_review_handoffs_runtime_insert
                  ON circles_admin.review_handoffs;
                CREATE POLICY fixture_duplicate_select
                  ON circles_admin.review_handoffs
                  FOR SELECT TO circles_admin_runtime
                  USING (true)`,
        },
        {
          label: "extra policy",
          sql: `CREATE POLICY fixture_extra_select
                  ON circles_admin.review_handoffs
                  FOR SELECT TO circles_admin_runtime
                  USING (true)`,
        },
        {
          label: "foreign role",
          sql: `ALTER POLICY circles_admin_review_handoffs_runtime_select
                  ON circles_admin.review_handoffs TO authenticated`,
        },
        {
          label: "wrong command",
          sql: `DROP POLICY circles_admin_review_handoffs_runtime_select
                  ON circles_admin.review_handoffs;
                CREATE POLICY circles_admin_review_handoffs_runtime_select
                  ON circles_admin.review_handoffs
                  FOR UPDATE TO circles_admin_runtime
                  USING (true) WITH CHECK (true)`,
        },
        {
          label: "nonpermissive policy",
          sql: `DROP POLICY circles_admin_review_handoffs_runtime_delete
                  ON circles_admin.review_handoffs;
                CREATE POLICY circles_admin_review_handoffs_runtime_delete
                  ON circles_admin.review_handoffs AS RESTRICTIVE
                  FOR DELETE TO circles_admin_runtime
                  USING (true)`,
        },
      ];
      for (const testCase of cases) {
        await owner.query("BEGIN");
        try {
          for (const statement of testCase.sql
            .split(";")
            .filter(sql => sql.trim())) {
            await owner.query(statement);
          }
          assert.equal(
            await checkReviewHandoffStorage(owner),
            false,
            testCase.label
          );
        } finally {
          await owner.query("ROLLBACK");
        }
      }
      assert.equal(await checkReviewHandoffStorage(runtime), true);
    }
  );
  await check(
    "missing helper, unsafe callable grants and incomplete storage fail closed",
    async () => {
      await owner.query("BEGIN");
      try {
        await owner.query(
          "ALTER FUNCTION circles_admin.review_case_allowed(uuid,text,text,integer,integer) RENAME TO fixture_hidden_helper"
        );
        assert.equal(await checkReviewHandoffStorage(owner), false);
      } finally {
        await owner.query("ROLLBACK");
      }
      await owner.query("BEGIN");
      try {
        await owner.query(
          "GRANT EXECUTE ON FUNCTION circles_admin.review_case_allowed(uuid,text,text,integer,integer) TO PUBLIC"
        );
        // Catalog reads from another connection cannot see an uncommitted ACL; inspect on the fixture owner within its transaction.
        assert.equal(await checkReviewHandoffStorage(owner), false);
      } finally {
        await owner.query("ROLLBACK");
      }
      await owner.query("BEGIN");
      try {
        await owner.query(
          "ALTER TABLE circles_admin.review_handoffs DROP CONSTRAINT review_handoffs_circle_id_fkey"
        );
        assert.equal(await checkReviewHandoffStorage(owner), false);
      } finally {
        await owner.query("ROLLBACK");
      }
      await owner.query("BEGIN");
      try {
        await owner.query(
          "ALTER FUNCTION circles_admin.review_case_allowed(uuid,text,text,integer,integer) SET search_path = pg_catalog,circles_app"
        );
        assert.equal(await checkReviewHandoffStorage(owner), false);
      } finally {
        await owner.query("ROLLBACK");
      }
      assert.equal(await checkReviewHandoffStorage(runtime), true);
    }
  );

  // Assignment: the server, not the client, decides who may take a case, and
  // the runtime role's no-UPDATE grant is exercised by reassigning a held case.
  const resetCase = async () => {
    await owner.query(
      `DELETE FROM circles_admin.review_handoffs WHERE case_id = $1::int`,
      [caseId]
    );
    await owner.query(
      `UPDATE circles_app.memberships SET role = 'moderator'
        WHERE "circleId" = $1::int AND "userId" = ANY($2::int[])`,
      [circleId, [moderatorAUserId, moderatorBUserId]]
    );
    await owner.query(
      `UPDATE circles_admin.operators SET status = 'active' WHERE id = ANY($1::uuid[])`,
      [[moderatorA.operatorId, moderatorB.operatorId]]
    );
  };
  const assignRequest = (assignee: string, action = "assign") => ({
    circleId: String(circleId),
    caseId: String(caseId),
    action: action as "assign",
    assigneeOperatorId: assignee,
  });

  await check(
    "assignment: a reviewer can hand a case to an eligible teammate",
    async () => {
      await resetCase();
      const result = await updateReviewHandoff(
        runtime,
        moderatorA,
        assignRequest(moderatorB.operatorId)
      );
      assert.equal(result.action, "assign");
      assert.equal(result.item.assigneeName, moderatorB.name);
      assert.equal(result.item.claimedByCurrentActor, false);
      const teammateView = await loadReviewHandoffs(runtime, moderatorB, {
        circleId: String(circleId),
        limit: "50",
      });
      assert.equal(teammateView.items[0]?.claimedByCurrentActor, true);
      const audit = await owner.query(
        `SELECT count(*)::int AS total FROM circles_admin.audit
        WHERE action = 'review_handoff.assign' AND target_id = $1 AND actor_operator_id = $2::uuid`,
        [String(caseId), moderatorA.operatorId]
      );
      assert.equal(audit.rows[0]?.total, 1);
    }
  );

  await check(
    "assignment: a reviewer can reassign a case they already hold",
    async () => {
      // moderatorB now holds the case; she hands it back to moderatorA. This is a
      // delete and insert by the runtime role, because it has no UPDATE grant.
      const result = await updateReviewHandoff(
        runtime,
        moderatorB,
        assignRequest(moderatorA.operatorId)
      );
      assert.equal(result.item.assigneeName, moderatorA.name);
      const rows = await owner.query(
        `SELECT assignee_operator_id::text AS assignee FROM circles_admin.review_handoffs WHERE case_id = $1::int`,
        [caseId]
      );
      assert.deepEqual(
        rows.rows.map(row => row.assignee),
        [moderatorA.operatorId]
      );
    }
  );

  await check(
    "assignment: a case held by someone else cannot be taken by assignment",
    async () => {
      await expectStatus(
        () =>
          updateReviewHandoff(
            runtime,
            moderatorB,
            assignRequest(moderatorA.operatorId)
          ),
        409
      );
    }
  );

  await check(
    "assignment: the named reviewer must be a current eligible teammate",
    async () => {
      await resetCase();
      // Analyst, pending member, lost member, the case subject, a revoked
      // operator, and a demoted member all get the same refusal.
      const refused = [analyst, pending, lost, subject];
      for (const candidate of refused) {
        await expectStatus(
          () =>
            updateReviewHandoff(
              runtime,
              moderatorA,
              assignRequest(candidate.operatorId)
            ),
          403
        );
      }
      await owner.query(
        `UPDATE circles_admin.operators SET status = 'revoked' WHERE id = $1::uuid`,
        [moderatorB.operatorId]
      );
      await expectStatus(
        () =>
          updateReviewHandoff(
            runtime,
            moderatorA,
            assignRequest(moderatorB.operatorId)
          ),
        403
      );
      await owner.query(
        `UPDATE circles_admin.operators SET status = 'active' WHERE id = $1::uuid`,
        [moderatorB.operatorId]
      );
      await owner.query(
        `UPDATE circles_app.memberships SET role = 'member'
        WHERE "circleId" = $1::int AND "userId" = $2::int`,
        [circleId, moderatorBUserId]
      );
      await expectStatus(
        () =>
          updateReviewHandoff(
            runtime,
            moderatorA,
            assignRequest(moderatorB.operatorId)
          ),
        403
      );
      await owner.query(
        `UPDATE circles_app.memberships SET role = 'moderator'
        WHERE "circleId" = $1::int AND "userId" = $2::int`,
        [circleId, moderatorBUserId]
      );
    }
  );

  await check(
    "assignment: an analyst cannot assign, and nobody assigns to themselves",
    async () => {
      await resetCase();
      await expectStatus(
        () =>
          updateReviewHandoff(
            runtime,
            analyst,
            assignRequest(moderatorB.operatorId)
          ),
        403
      );
      await expectStatus(
        () =>
          updateReviewHandoff(
            runtime,
            moderatorA,
            assignRequest(moderatorA.operatorId)
          ),
        400
      );
    }
  );

  await check(
    "assignment: an assignee missing from the body is refused, not guessed",
    async () => {
      await expectStatus(
        () =>
          updateReviewHandoff(runtime, moderatorA, {
            circleId: String(circleId),
            caseId: String(caseId),
            action: "assign",
          } as never),
        400
      );
      await expectStatus(
        () =>
          updateReviewHandoff(runtime, moderatorA, {
            circleId: String(circleId),
            caseId: String(caseId),
            action: "claim",
            assigneeOperatorId: moderatorB.operatorId,
          } as never),
        400
      );
      await resetCase();
    }
  );

  console.log(`Review-handoff rehearsal completed: ${passed} checks passed.`);
} catch (error) {
  console.error("Review-handoff rehearsal failed", error);
  process.exitCode = 1;
} finally {
  await owner
    .query(`DELETE FROM circles_app.circles WHERE id = ANY($1::int[])`, [
      [circleId, foreignCircleId],
    ])
    .catch(() => undefined);
  await owner
    .query(
      `DELETE FROM circles_admin.sessions WHERE operator_id = ANY($1::uuid[])`,
      [operatorIds]
    )
    .catch(() => undefined);
  await owner
    .query(`DELETE FROM circles_admin.operators WHERE id = ANY($1::uuid[])`, [
      operatorIds,
    ])
    .catch(() => undefined);
  await Promise.allSettled([owner.end(), runtime.end()]);
}
