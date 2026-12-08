import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { runOriginChecks } from "./rehearse-review-handoff-origins";
import { Client, Pool } from "pg";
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
if (
  !socket ||
  !/^\/tmp\/circles-admin-rehearsal\.[A-Za-z0-9]{6}$/.test(socket) ||
  lstatSync(socket).isSymbolicLink() ||
  lstatSync(socket).uid !== process.getuid?.() ||
  !/^\d+\n$/.test(readFileSync(`${socket}/.shell-rehearsal-owned`, "utf8"))
) {
  throw new Error(
    "Only a disposable review-handoff rehearsal socket is accepted."
  );
}
// The standalone wrapper allocates a private port/socket pair. Existing owned
// aggregate rehearsals retain their historical port until their parent seam is updated.
const portText = process.env.REHEARSAL_PORT ?? "55439";
if (!/^[1-9][0-9]{3,4}$/.test(portText) || Number(portText) > 65535) {
  throw new Error("Invalid disposable review-handoff rehearsal port.");
}

const options = {
  host: socket,
  port: Number(portText),
  database: "postgres",
  connectionTimeoutMillis: 8_000,
};
// Exactly two pools: one fixture owner and one constrained runtime client.
const owner = new Pool({ ...options, user: "postgres", max: 1 });
const runtime = new Pool({ ...options, user: "circles_admin_runtime", max: 2 });
// A third, fixture-only connection models managed Auth's writes, never the
// application's credentials or a real provider. The real installed predicate is unchanged.
const provider = new Client({ ...options, user: "supabase_admin" });
const providerUserIds = Array.from({ length: 7 }, () => randomUUID());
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
let providerConnected = false;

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
  // Keep A/B at providerUserIds[0]/[1] for the lifecycle matrix below.
  const providerUserId =
    providerUserIds[
      input.index === 0
        ? 2
        : input.index === 1
          ? 0
          : input.index === 2
            ? 1
            : input.index
    ]!;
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
  await provider.query("INSERT INTO auth.users(id) VALUES($1::uuid)", [
    providerUserId,
  ]);
  await owner.query(
    "INSERT INTO circles_admin.auth_subjects(auth_user_id,operator_id) VALUES($1::uuid,$2::uuid)",
    [providerUserId, operatorId]
  );
  const providerSessionId = randomUUID();
  const tokenExpiresAt = new Date(Date.now() + 2 * 60 * 60 * 1000);
  await provider.query(
    "INSERT INTO auth.sessions(id,user_id,aal,not_after) VALUES($1::uuid,$2::uuid,'aal2',$3)",
    [providerSessionId, providerUserId, tokenExpiresAt]
  );
  await runtime.query(
    "SELECT circles_admin.bind_supabase_session($1::text,$2::uuid,$3::uuid,$4::timestamptz) LIMIT 1",
    [fingerprint, providerUserId, providerSessionId, tokenExpiresAt]
  );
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

function reportFixtureCleanupFailure(error: unknown): void {
  const code =
    typeof error === "object" && error !== null && "code" in error
      ? String(error.code)
      : "unknown";
  console.error(
    `FIXTURE cleanup failure category=${code}; wrapper still must prove cluster shutdown/removal`
  );
  process.exitCode = 1;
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
  await provider.connect();
  providerConnected = true;
  await provider.query("SET statement_timeout = '8s'");
  await owner.query("SET statement_timeout = '8s'");
  await runtime.query("SET statement_timeout = '8s'");
  const endpoint = (
    await owner.query(`SELECT current_setting('server_version_num')::int AS version,
      current_setting('port')::int AS port LIMIT 1`)
  ).rows[0];
  assert(endpoint.version >= 170000 && endpoint.version < 180000);
  assert.equal(endpoint.port, options.port);
  const postmaster = readFileSync(
    `${socket}/data/postmaster.pid`,
    "utf8"
  ).split("\n");
  assert.equal(postmaster[1], `${socket}/data`);
  assert.equal(postmaster[3], String(options.port));
  assert.equal(postmaster[4], socket);
  assert.equal(postmaster[5], "");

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

  // Pre-0013 actual state is unavailable, never accepted as origin-capable.
  assert.equal(await checkReviewHandoffStorage(runtime), false);
  await owner.query(
    "INSERT INTO circles_admin.review_handoffs(case_id,circle_id,assignee_operator_id,claimed_at) VALUES($1,$2,$3::uuid,'2026-01-02T03:04:05Z')",
    [caseId, circleId, moderatorA.operatorId]
  );
  const historicalRequestId = randomUUID();
  await owner.query(
    `INSERT INTO circles_admin.audit(id,actor_operator_id,actor_name,actor_role,request_id,action,target_kind,target_id,note,request_digest,request_metadata)
    VALUES($1::uuid,$2::uuid,$3,$4,$5::uuid,'review_handoff.claim','moderation_case',$6,'Historical immutable evidence',NULL,'{}'::jsonb)`,
    [
      randomUUID(),
      moderatorA.operatorId,
      moderatorA.name,
      moderatorA.role,
      historicalRequestId,
      String(caseId),
    ]
  );
  const historicalRow = (
    await owner.query(
      "SELECT case_id,circle_id,assignee_operator_id,claimed_at FROM circles_admin.review_handoffs WHERE case_id=$1 LIMIT 1",
      [caseId]
    )
  ).rows;
  const historicalAudit = (
    await owner.query(
      "SELECT id,actor_operator_id,request_id,request_digest,request_metadata,created_at FROM circles_admin.audit WHERE request_id=$1::uuid LIMIT 1",
      [historicalRequestId]
    )
  ).rows;
  const oldFunctions = (
    await owner.query(`SELECT proname,pg_get_functiondef(oid) AS definition FROM pg_catalog.pg_proc
    WHERE oid=ANY(ARRAY['circles_admin.review_case_allowed(uuid,text,text,integer,integer)'::regprocedure::oid,
      'circles_admin.review_assignee_name(uuid,integer,integer)'::regprocedure::oid]) ORDER BY proname LIMIT 2`)
  ).rows;
  const oldPosture = (
    await owner.query(`SELECT relowner,relacl,relrowsecurity,relforcerowsecurity FROM pg_catalog.pg_class
    WHERE oid='circles_admin.review_handoffs'::regclass LIMIT 1`)
  ).rows;
  await owner.query(
    readFileSync(
      "drizzle/migrations/0013_admin_review_assignment_origin.sql",
      "utf8"
    )
  );
  assert.deepEqual(
    (
      await owner.query(
        "SELECT case_id,circle_id,assignee_operator_id,claimed_at FROM circles_admin.review_handoffs WHERE case_id=$1 LIMIT 1",
        [caseId]
      )
    ).rows,
    historicalRow
  );
  assert.equal(
    (
      await owner.query(
        "SELECT claim_origin FROM circles_admin.review_handoffs WHERE case_id=$1 LIMIT 1",
        [caseId]
      )
    ).rows[0]?.claim_origin,
    "legacy"
  );
  assert.deepEqual(
    (
      await owner.query(
        "SELECT id,actor_operator_id,request_id,request_digest,request_metadata,created_at FROM circles_admin.audit WHERE request_id=$1::uuid LIMIT 1",
        [historicalRequestId]
      )
    ).rows,
    historicalAudit
  );
  assert.deepEqual(
    (
      await owner.query(`SELECT proname,pg_get_functiondef(oid) AS definition FROM pg_catalog.pg_proc
    WHERE oid=ANY(ARRAY['circles_admin.review_case_allowed(uuid,text,text,integer,integer)'::regprocedure::oid,
      'circles_admin.review_assignee_name(uuid,integer,integer)'::regprocedure::oid]) ORDER BY proname LIMIT 2`)
    ).rows,
    oldFunctions
  );
  assert.deepEqual(
    (
      await owner.query(`SELECT relowner,relacl,relrowsecurity,relforcerowsecurity FROM pg_catalog.pg_class
    WHERE oid='circles_admin.review_handoffs'::regclass LIMIT 1`)
    ).rows,
    oldPosture
  );
  console.log(
    "PASS G12 migration: old four-column row, immutable historical audit, 0004/0009 definitions, owner/ACL/FORCE RLS preserved"
  );
  await owner.query(
    "DELETE FROM circles_admin.review_handoffs WHERE case_id=$1",
    [caseId]
  );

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
        "claimOrigin",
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

  await check(
    "AUD-01: identical claim replay preserves its original outcome without reclaiming; payload reuse refuses",
    async () => {
      await resetCase();
      const requestId = randomUUID();
      const claim = {
        circleId: String(circleId),
        caseId: String(caseId),
        action: "claim" as const,
      };
      const first = await updateReviewHandoff(
        runtime,
        moderatorA,
        claim,
        requestId
      );
      await expectStatus(
        () =>
          updateReviewHandoff(
            runtime,
            moderatorA,
            { ...claim, action: "release" },
            requestId
          ),
        409
      );
      const held = await owner.query(
        "SELECT assignee_operator_id FROM circles_admin.review_handoffs WHERE case_id=$1::int LIMIT 1",
        [caseId]
      );
      assert.equal(held.rows[0]?.assignee_operator_id, moderatorA.operatorId);
      await updateReviewHandoff(
        runtime,
        moderatorA,
        { ...claim, action: "release" },
        randomUUID()
      );
      const replay = await updateReviewHandoff(
        runtime,
        moderatorA,
        claim,
        requestId
      );
      assert.equal(replay.idempotent, true);
      assert.deepEqual(replay.item, first.item);
      const after = await owner.query(
        "SELECT count(*)::int AS total FROM circles_admin.review_handoffs WHERE case_id=$1::int",
        [caseId]
      );
      assert.equal(after.rows[0]?.total, 0);
    }
  );

  await check(
    "AUD-01: concurrent distinct-case reuse commits exactly one bound audit and rolls back the losing claim",
    async () => {
      await resetCase();
      await owner.query(
        "DELETE FROM circles_admin.review_handoffs WHERE case_id=$1::int",
        [foreignCaseId]
      );
      const requestId = randomUUID();
      const outcomes = await Promise.allSettled([
        updateReviewHandoff(
          runtime,
          moderatorA,
          {
            circleId: String(circleId),
            caseId: String(caseId),
            action: "claim",
          },
          requestId
        ),
        updateReviewHandoff(
          runtime,
          moderatorA,
          {
            circleId: String(foreignCircleId),
            caseId: String(foreignCaseId),
            action: "claim",
          },
          requestId
        ),
      ]);
      const accepted = outcomes.filter(result => result.status === "fulfilled");
      const refused = outcomes.filter(
        (result): result is PromiseRejectedResult =>
          result.status === "rejected"
      );
      assert.equal(accepted.length, 1);
      assert.equal(refused.length, 1);
      assert(refused[0]?.reason instanceof AdminServiceError);
      assert.equal(refused[0].reason.status, 409);
      const audit = await owner.query(
        "SELECT target_id,request_digest FROM circles_admin.audit WHERE actor_operator_id=$1::uuid AND request_id=$2::uuid LIMIT 2",
        [moderatorA.operatorId, requestId]
      );
      assert.equal(audit.rows.length, 1);
      assert.match(audit.rows[0].request_digest, /^[a-f0-9]{64}$/);
      const claims = await owner.query(
        "SELECT case_id FROM circles_admin.review_handoffs WHERE case_id=ANY($1::int[]) LIMIT 2",
        [[caseId, foreignCaseId]]
      );
      assert.deepEqual(
        claims.rows.map(row => String(row.case_id)),
        [audit.rows[0].target_id]
      );
      await owner.query(
        "DELETE FROM circles_admin.review_handoffs WHERE case_id=ANY($1::int[])",
        [[caseId, foreignCaseId]]
      );
    }
  );

  await check(
    "AUD-01: assignment replay binds the recipient and never reassigns on mismatched reuse",
    async () => {
      await resetCase();
      const requestId = randomUUID();
      const assigned = await updateReviewHandoff(
        runtime,
        moderatorA,
        assignRequest(moderatorB.operatorId),
        requestId
      );
      const replay = await updateReviewHandoff(
        runtime,
        moderatorA,
        assignRequest(moderatorB.operatorId),
        requestId
      );
      assert.equal(replay.idempotent, true);
      assert.deepEqual(replay.item, assigned.item);
      await expectStatus(
        () =>
          updateReviewHandoff(
            runtime,
            moderatorA,
            assignRequest(ownerActor.operatorId),
            requestId
          ),
        409
      );
      const held = await owner.query(
        "SELECT assignee_operator_id FROM circles_admin.review_handoffs WHERE case_id=$1::int LIMIT 1",
        [caseId]
      );
      assert.equal(held.rows[0]?.assignee_operator_id, moderatorB.operatorId);
    }
  );

  await check(
    "AUD-01: empty audit INSERT rolls back actual claim, release and assignment transactions",
    async () => {
      await resetCase();
      await owner.query(`CREATE FUNCTION circles_admin.fixture_ignore_handoff_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$;
        CREATE TRIGGER fixture_ignore_handoff_audit BEFORE INSERT ON circles_admin.audit FOR EACH ROW
        WHEN (NEW.actor_operator_id='${moderatorA.operatorId}'::uuid AND NEW.action LIKE 'review_handoff.%')
        EXECUTE FUNCTION circles_admin.fixture_ignore_handoff_audit()`);
      try {
        const before = await owner.query(
          "SELECT count(*)::int AS total FROM circles_admin.audit WHERE actor_operator_id=$1::uuid",
          [moderatorA.operatorId]
        );
        await expectStatus(
          () =>
            updateReviewHandoff(
              runtime,
              moderatorA,
              {
                circleId: String(circleId),
                caseId: String(caseId),
                action: "claim",
              },
              randomUUID()
            ),
          409
        );
        assert.equal(
          (
            await owner.query(
              "SELECT count(*)::int AS total FROM circles_admin.review_handoffs WHERE case_id=$1::int",
              [caseId]
            )
          ).rows[0]?.total,
          0
        );
        await owner.query(
          "INSERT INTO circles_admin.review_handoffs(case_id,circle_id,assignee_operator_id) VALUES($1::int,$2::int,$3::uuid)",
          [caseId, circleId, moderatorA.operatorId]
        );
        const original = (
          await owner.query(
            "SELECT case_id,circle_id,assignee_operator_id,claimed_at FROM circles_admin.review_handoffs WHERE case_id=$1::int LIMIT 1",
            [caseId]
          )
        ).rows;
        await expectStatus(
          () =>
            updateReviewHandoff(
              runtime,
              moderatorA,
              {
                circleId: String(circleId),
                caseId: String(caseId),
                action: "release",
              },
              randomUUID()
            ),
          409
        );
        assert.deepEqual(
          (
            await owner.query(
              "SELECT case_id,circle_id,assignee_operator_id,claimed_at FROM circles_admin.review_handoffs WHERE case_id=$1::int LIMIT 1",
              [caseId]
            )
          ).rows,
          original
        );
        await expectStatus(
          () =>
            updateReviewHandoff(
              runtime,
              moderatorA,
              assignRequest(moderatorB.operatorId),
              randomUUID()
            ),
          409
        );
        assert.deepEqual(
          (
            await owner.query(
              "SELECT case_id,circle_id,assignee_operator_id,claimed_at FROM circles_admin.review_handoffs WHERE case_id=$1::int LIMIT 1",
              [caseId]
            )
          ).rows,
          original
        );
        assert.deepEqual(
          (
            await owner.query(
              "SELECT count(*)::int AS total FROM circles_admin.audit WHERE actor_operator_id=$1::uuid",
              [moderatorA.operatorId]
            )
          ).rows,
          before.rows
        );
      } finally {
        await owner.query(
          "DROP TRIGGER fixture_ignore_handoff_audit ON circles_admin.audit; DROP FUNCTION circles_admin.fixture_ignore_handoff_audit()"
        );
        await resetCase();
      }
    }
  );

  // G16 / HD-02 regressions: explicit new self-claims; G12 adds assigned/legacy durability. These are actual SQL/service transactions, not SQL-text
  // assertions or a replacement provider predicate. Auth rows are synthetic;
  // no signed token, online provider, real logout hook or device is exercised.
  assert.equal(passed, 20, "Keep the original twenty rehearsal groups intact");
  await resetCase();
  const triggerCaseId = base + 202;
  const triggerPostId = base + 102;
  await owner.query(
    `INSERT INTO circles_app.posts(id,"authorId","circleId",text,"mediaType")
      VALUES($1,$2,$3,'Synthetic lifecycle trigger only','text')`,
    [triggerPostId, subjectUserId, circleId]
  );
  await owner.query(
    `INSERT INTO circles_app."moderationCases"
      (id,"circleId","postId","sourcePostId","subjectUserId","reportCount",reasons)
      VALUES($1,$2,$3,$3,$4,1,'[]'::jsonb)`,
    [triggerCaseId, circleId, triggerPostId, subjectUserId]
  );
  const claimInput = (targetCaseId = caseId) => ({
    circleId: String(circleId),
    caseId: String(targetCaseId),
    action: "claim" as const,
  });
  const heldRow = async () =>
    (
      await owner.query(
        `SELECT case_id,circle_id,assignee_operator_id,claimed_at,claim_origin
          FROM circles_admin.review_handoffs WHERE case_id=$1::int LIMIT 1`,
        [caseId]
      )
    ).rows;
  const auditRows = async (actor: AdminIdentity, requestId: string) =>
    (
      await owner.query(
        `SELECT action,target_kind,target_id,request_digest,request_metadata
          FROM circles_admin.audit
          WHERE actor_operator_id=$1::uuid AND request_id=$2::uuid LIMIT 2`,
        [actor.operatorId, requestId]
      )
    ).rows;
  const assertBoundAudit = async (
    actor: AdminIdentity,
    requestId: string,
    outcome: Awaited<ReturnType<typeof updateReviewHandoff>>
  ) => {
    const rows = await auditRows(actor, requestId);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].action, "review_handoff.claim");
    assert.equal(rows[0].target_kind, "moderation_case");
    assert.equal(rows[0].target_id, outcome.item.caseId);
    assert.match(rows[0].request_digest, /^[a-f0-9]{64}$/);
    assert.deepEqual(rows[0].request_metadata.outcome, outcome.item);
  };
  const providerAllowed = async (actor: AdminIdentity) => {
    const result = await owner.query(
      "SELECT circles_admin.supabase_session_allowed($1::text) AS allowed LIMIT 1",
      [actor.sessionFingerprint]
    );
    return result.rows[0]?.allowed;
  };
  const newBoundSession = async (actor: AdminIdentity, authUserId: string) => {
    const providerSessionId = randomUUID();
    const fingerprint = fingerprintSessionId(randomUUID());
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
    const tokenExpiresAt = new Date(Date.now() + 2 * 60 * 60 * 1000);
    await provider.query(
      "INSERT INTO auth.sessions(id,user_id,aal,not_after) VALUES($1::uuid,$2::uuid,'aal2',$3)",
      [providerSessionId, authUserId, tokenExpiresAt]
    );
    await createDurableAdminSession(runtime, {
      fingerprint,
      operatorId: actor.operatorId,
      appId: "circles-admin-review-handoff-rehearsal",
      expiresAt,
    });
    await runtime.query(
      "SELECT circles_admin.bind_supabase_session($1::text,$2::uuid,$3::uuid,$4::timestamptz) LIMIT 1",
      [fingerprint, authUserId, providerSessionId, tokenExpiresAt]
    );
    const identity = { ...actor, sessionFingerprint: fingerprint, expiresAt };
    assert.equal(await providerAllowed(identity), true);
    return { actor: identity, providerSessionId };
  };
  const validMutator = (await newBoundSession(moderatorB, providerUserIds[1]!))
    .actor;
  const startSelfClaim = async (secondSession: boolean) => {
    await resetCase();
    await owner.query(
      "DELETE FROM circles_admin.review_handoffs WHERE case_id=$1::int",
      [triggerCaseId]
    );
    // Revoke every prior A session, including the original bound provider fixture, so
    // sole-session cases cannot pass accidentally through a leftover session.
    await owner.query(
      "UPDATE circles_admin.sessions SET revoked_at=now() WHERE operator_id=$1::uuid",
      [moderatorA.operatorId]
    );
    const primary = await newBoundSession(moderatorA, providerUserIds[0]!);
    const second = secondSession
      ? await newBoundSession(moderatorA, providerUserIds[0]!)
      : null;
    const usable = await owner.query(
      `SELECT count(*)::int AS total FROM circles_admin.sessions
        WHERE operator_id=$1::uuid AND revoked_at IS NULL AND expires_at>now()
          AND circles_admin.supabase_session_allowed(fingerprint::text) LIMIT 1`,
      [moderatorA.operatorId]
    );
    assert.equal(usable.rows[0]?.total, secondSession ? 2 : 1);
    if (second) {
      assert.notEqual(primary.providerSessionId, second.providerSessionId);
      assert.notEqual(
        primary.actor.sessionFingerprint,
        second.actor.sessionFingerprint
      );
    }
    const requestId = randomUUID();
    const outcome = await updateReviewHandoff(
      runtime,
      primary.actor,
      claimInput(),
      requestId
    );
    assert.equal(outcome.idempotent, false);
    assert.equal(outcome.item.claimedByCurrentActor, true);
    await assertBoundAudit(primary.actor, requestId, outcome);
    return { primary, second, requestId, outcome, original: await heldRow() };
  };
  type BoundSession = Awaited<ReturnType<typeof newBoundSession>>;
  const failures: Array<{
    label: string;
    invalidate: (session: BoundSession) => Promise<void>;
  }> = [
    {
      label: "durable revocation",
      invalidate: async session => {
        await runtime.query(
          "UPDATE circles_admin.sessions SET revoked_at=now() WHERE fingerprint=$1",
          [session.actor.sessionFingerprint]
        );
      },
    },
    {
      label: "durable expiry",
      invalidate: async session => {
        await owner.query(
          "UPDATE circles_admin.sessions SET created_at=now()-interval '2 hours', expires_at=now()-interval '1 second' WHERE fingerprint=$1",
          [session.actor.sessionFingerprint]
        );
      },
    },
    {
      label: "provider invalidation (synthetic Auth session deletion)",
      invalidate: async session => {
        await provider.query("DELETE FROM auth.sessions WHERE id=$1::uuid", [
          session.providerSessionId,
        ]);
      },
    },
  ];
  const assertFailedSession = async (session: BoundSession) => {
    assert.equal(await providerAllowed(session.actor), false);
    const refusedId = randomUUID();
    await expectStatus(
      () =>
        loadReviewHandoffs(runtime, session.actor, {
          circleId: String(circleId),
        }),
      403
    );
    await expectStatus(
      () =>
        updateReviewHandoff(runtime, session.actor, claimInput(), refusedId),
      403
    );
    assert.deepEqual(await auditRows(session.actor, refusedId), []);
  };

  for (const failure of failures) {
    await check(
      `HD-02: sole-session ${failure.label} is reclaimed by a fresh service claim`,
      async () => {
        const state = await startSelfClaim(false);
        await failure.invalidate(state.primary);
        await assertFailedSession(state.primary);
        // Read-only workset loading must not perform mutation-time cleanup.
        await loadReviewHandoffs(runtime, validMutator, {
          circleId: String(circleId),
        });
        assert.deepEqual(await heldRow(), state.original);
        const requestId = randomUUID();
        const outcome = await updateReviewHandoff(
          runtime,
          validMutator,
          claimInput(),
          requestId
        );
        assert.equal(outcome.idempotent, false);
        assert.equal(outcome.item.assigneeName, validMutator.name);
        assert.equal(
          (await heldRow())[0]?.assignee_operator_id,
          validMutator.operatorId
        );
        await assertBoundAudit(validMutator, requestId, outcome);
        await assertBoundAudit(
          state.primary.actor,
          state.requestId,
          state.outcome
        );
      }
    );

    await check(
      `HD-02: ${failure.label} retains self-claim with a separate valid provider-bound session`,
      async () => {
        const state = await startSelfClaim(true);
        await failure.invalidate(state.primary);
        await assertFailedSession(state.primary);
        assert.equal(await providerAllowed(state.second!.actor), true);
        // Commit a NEW mutation on another case in the SAME circle. Cleanup must
        // actually execute and commit, rather than being rolled back by a 409.
        const triggerRequestId = randomUUID();
        const trigger = await updateReviewHandoff(
          runtime,
          validMutator,
          claimInput(triggerCaseId),
          triggerRequestId
        );
        await assertBoundAudit(validMutator, triggerRequestId, trigger);
        assert.deepEqual(await heldRow(), state.original);
        const refusedId = randomUUID();
        await expectStatus(
          () =>
            updateReviewHandoff(runtime, validMutator, claimInput(), refusedId),
          409
        );
        assert.deepEqual(await auditRows(validMutator, refusedId), []);
        const desiredId = randomUUID();
        const desired = await updateReviewHandoff(
          runtime,
          state.second!.actor,
          claimInput(),
          desiredId
        );
        assert.equal(desired.idempotent, true);
        assert.deepEqual(desired.item, state.outcome.item);
        await assertBoundAudit(state.second!.actor, desiredId, desired);
        const replay = await updateReviewHandoff(
          runtime,
          state.second!.actor,
          claimInput(),
          state.requestId
        );
        assert.equal(replay.idempotent, true);
        assert.deepEqual(replay.item, state.outcome.item);
        assert.deepEqual(await heldRow(), state.original);
        await assertBoundAudit(
          state.primary.actor,
          state.requestId,
          state.outcome
        );
      }
    );
  }

  await check(
    "HD-02: a live but unbound Supabase-tagged second session cannot preserve a self-claim",
    async () => {
      const state = await startSelfClaim(false);
      const unboundFingerprint = fingerprintSessionId(randomUUID());
      await createDurableAdminSession(runtime, {
        fingerprint: unboundFingerprint,
        operatorId: moderatorA.operatorId,
        appId: "circles-admin-review-handoff-rehearsal",
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      });
      await owner.query(
        "UPDATE circles_admin.sessions SET auth_provider='supabase' WHERE fingerprint=$1",
        [unboundFingerprint]
      );
      assert.equal(
        await providerAllowed({
          ...moderatorA,
          sessionFingerprint: unboundFingerprint,
        }),
        false
      );
      await failures[2]!.invalidate(state.primary);
      const requestId = randomUUID();
      const outcome = await updateReviewHandoff(
        runtime,
        validMutator,
        claimInput(),
        requestId
      );
      assert.equal(outcome.idempotent, false);
      assert.equal(
        (await heldRow())[0]?.assignee_operator_id,
        validMutator.operatorId
      );
      await assertBoundAudit(validMutator, requestId, outcome);
      await assertBoundAudit(
        state.primary.actor,
        state.requestId,
        state.outcome
      );
    }
  );

  await check(
    "HD-02 / AUD-01: a missing audit insert rolls back session cleanup and reclamation together",
    async () => {
      const state = await startSelfClaim(false);
      await failures[2]!.invalidate(state.primary);
      const requestId = randomUUID();
      await owner.query(`CREATE FUNCTION circles_admin.fixture_ignore_lifecycle_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$;
      CREATE TRIGGER fixture_ignore_lifecycle_audit BEFORE INSERT ON circles_admin.audit FOR EACH ROW
      WHEN (NEW.actor_operator_id='${validMutator.operatorId}'::uuid AND NEW.action LIKE 'review_handoff.%')
      EXECUTE FUNCTION circles_admin.fixture_ignore_lifecycle_audit()`);
      try {
        await expectStatus(
          () =>
            updateReviewHandoff(runtime, validMutator, claimInput(), requestId),
          409
        );
        assert.deepEqual(await heldRow(), state.original);
        assert.deepEqual(await auditRows(validMutator, requestId), []);
        await assertBoundAudit(
          state.primary.actor,
          state.requestId,
          state.outcome
        );
      } finally {
        await owner.query(
          "DROP TRIGGER fixture_ignore_lifecycle_audit ON circles_admin.audit; DROP FUNCTION circles_admin.fixture_ignore_lifecycle_audit()"
        );
      }
      const outcome = await updateReviewHandoff(
        runtime,
        validMutator,
        claimInput(),
        requestId
      );
      assert.equal(outcome.idempotent, false);
      assert.equal(
        (await heldRow())[0]?.assignee_operator_id,
        validMutator.operatorId
      );
      await assertBoundAudit(validMutator, requestId, outcome);
    }
  );

  await check(
    "HD-02 / AUD-01: identical and mismatched replays never clean a stale self-claim; a new audited mutation does",
    async () => {
      const state = await startSelfClaim(false);
      const requestId = randomUUID();
      const input = claimInput(triggerCaseId);
      const first = await updateReviewHandoff(
        runtime,
        validMutator,
        input,
        requestId
      );
      await failures[0]!.invalidate(state.primary);
      const replay = await updateReviewHandoff(
        runtime,
        validMutator,
        input,
        requestId
      );
      assert.equal(replay.idempotent, true);
      assert.deepEqual(replay.item, first.item);
      assert.deepEqual(await heldRow(), state.original);
      await expectStatus(
        () =>
          updateReviewHandoff(runtime, validMutator, claimInput(), requestId),
        409
      );
      assert.deepEqual(await heldRow(), state.original);
      await assertBoundAudit(validMutator, requestId, first);
      const newId = randomUUID();
      const desired = await updateReviewHandoff(
        runtime,
        validMutator,
        input,
        newId
      );
      assert.equal(desired.idempotent, true);
      assert.deepEqual(await heldRow(), []);
      await assertBoundAudit(validMutator, newId, desired);
      await assertBoundAudit(
        state.primary.actor,
        state.requestId,
        state.outcome
      );
    }
  );

  await runOriginChecks({
    owner,
    runtime,
    provider,
    check,
    circleId,
    foreignCircleId,
    caseId,
    triggerCaseId,
    moderatorAUserId,
    moderatorA,
    moderatorB,
    validMutator,
    providerUserIds,
    claimInput,
    resetCase,
    heldRow,
    startSelfClaim,
    newBoundSession,
    failures,
    expectStatus,
    auditRows,
  });
  const functions = (
    await owner.query(`SELECT p.proname,pg_get_function_identity_arguments(p.oid) AS arguments,
    pg_get_functiondef(p.oid) AS definition,p.prosrc AS body,pg_get_userbyid(p.proowner) AS owner,
    p.proconfig,p.proacl::text AS acl,p.provolatile,p.prosecdef,p.proretset,p.proparallel,
    l.lanname AS language FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_language l ON l.oid=p.prolang
    WHERE p.oid=ANY(ARRAY['circles_admin.review_case_allowed(uuid,text,text,integer,integer)'::regprocedure::oid,
      'circles_admin.review_assignee_name(uuid,integer,integer)'::regprocedure::oid,
      'circles_admin.review_handoff_has_valid_provider_session(uuid)'::regprocedure::oid]) ORDER BY p.proname LIMIT 3`)
  ).rows;
  const columns = (
    await owner.query(`SELECT a.attname,a.atttypid,a.atttypmod,a.attnotnull,a.attacl,
    pg_get_expr(d.adbin,d.adrelid) AS default_expression FROM pg_catalog.pg_attribute a
    LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
    WHERE a.attrelid='circles_admin.review_handoffs'::regclass AND a.attnum>0 AND NOT a.attisdropped
    ORDER BY a.attnum LIMIT 5`)
  ).rows;
  const constraints = (
    await owner.query(`SELECT conname,contype,convalidated,pg_get_constraintdef(oid) AS definition
    FROM pg_catalog.pg_constraint WHERE conrelid='circles_admin.review_handoffs'::regclass ORDER BY conname LIMIT 5`)
  ).rows;
  // The catalog is local rehearsal evidence. Use the account running the
  // drill: a fixed /home/ubuntu path is not writable for the GitHub runner.
  const catalogDirectory = join(homedir(), "circles-approved-products", "G12");
  mkdirSync(catalogDirectory, { recursive: true, mode: 0o700 });
  writeFileSync(
    join(catalogDirectory, "catalog.pg17.json"),
    JSON.stringify(
      {
        evidence:
          "Actual disposable PG17 SQL with synthetic data and unchanged installed predicates; not live provider acceptance",
        version: endpoint.version,
        functions,
        columns,
        constraints,
        oldPosture,
        historicalRow,
        historicalAudit,
        oldFunctions,
        migrationPreserved: true,
        checks: passed,
      },
      null,
      2
    ) + "\n"
  );
  console.log(
    `Review-handoff rehearsal completed: ${passed} checks passed; plus G12 migration preservation.`
  );
} catch (error) {
  console.error("Review-handoff rehearsal failed", error);
  process.exitCode = 1;
} finally {
  await owner
    .query(`DELETE FROM circles_app.circles WHERE id = ANY($1::int[])`, [
      [circleId, foreignCircleId],
    ])
    .catch(reportFixtureCleanupFailure);
  await owner
    .query(
      "DELETE FROM circles_admin.supabase_sessions WHERE auth_user_id=ANY($1::uuid[])",
      [providerUserIds]
    )
    .catch(reportFixtureCleanupFailure);
  await owner
    .query(
      "DELETE FROM circles_admin.auth_subjects WHERE auth_user_id=ANY($1::uuid[])",
      [providerUserIds]
    )
    .catch(reportFixtureCleanupFailure);
  if (providerConnected) {
    await provider
      .query("DELETE FROM auth.users WHERE id=ANY($1::uuid[])", [
        providerUserIds,
      ])
      .catch(reportFixtureCleanupFailure);
  }
  await owner
    .query(
      `DELETE FROM circles_admin.sessions WHERE operator_id = ANY($1::uuid[])`,
      [operatorIds]
    )
    .catch(reportFixtureCleanupFailure);
  // Audit rows are immutable and reference these operators ON DELETE RESTRICT.
  // Retain both in this disposable cluster until the wrapper proves shutdown
  // and removes the whole owned directory; never delete audit history to clean.
  const ended = await Promise.allSettled([
    owner.end(),
    runtime.end(),
    provider.end(),
  ]);
  for (const result of ended)
    if (result.status === "rejected")
      reportFixtureCleanupFailure(result.reason);
}
