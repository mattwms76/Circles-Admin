// Author: Grok
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { Pool } from "pg";
import {
  executeNativeAction,
  sourceParityStatus,
} from "../server/admin/parity-service";
import { nativeCapabilityIssues } from "../server/admin/parity-capabilities";
import { AdminServiceError } from "../server/admin/service";
import {
  createDurableAdminSession,
  fingerprintSessionId,
} from "../server/admin/store";
import type { AdminIdentity } from "../server/admin/types";

// Standalone opt-in E2E, intentionally NOT a *.test.ts / *.spec.ts Vitest input.
const root = path.resolve(import.meta.dirname, "..");
const socket = process.env.REHEARSAL_SOCKET;
const bin = process.env.POSTGRES_BIN;
assert(
  socket && /^\/tmp\/circles-admin-rehearsal\.[A-Za-z0-9_-]+$/.test(socket)
);
assert.equal(realpathSync(socket), socket);
assert.equal(statSync(socket).mode & 0o777, 0o700);
const ownerPid = readFileSync(
  path.join(socket, ".removal-hold-owned"),
  "utf8"
).trim();
assert.equal(ownerPid, process.env.REHEARSAL_OWNER_PID);
assert(/^[1-9][0-9]*$/.test(ownerPid));
process.kill(Number(ownerPid), 0);
assert(bin && path.isAbsolute(bin));
assert.equal(process.env.REHEARSE_APP_BOUND_NATIVE, "1");
assert.equal(process.env.CIRCLES_ADMIN_APP_ID, "circles-admin-rehearsal");
const options = {
  host: socket,
  port: 55439,
  database: "postgres",
  max: 1,
  connectionTimeoutMillis: 5_000,
  statement_timeout: 8_000,
  query_timeout: 10_000,
};
const owner = new Pool({ ...options, user: "postgres" });
const runtime = new Pool({ ...options, user: "circles_admin_runtime" });
const appId = "circles-admin-rehearsal";
const operatorId = randomUUID();
const fingerprint = fingerprintSessionId(randomUUID());
const actor: AdminIdentity = {
  id: "7001",
  operatorId,
  name: "Synthetic owner",
  email: "hold-owner@example.test",
  role: "owner",
  openId: "hold-owner",
  isPlatformAdmin: true,
  sessionFingerprint: fingerprint,
  expiresAt: new Date(Date.now() + 3600000),
};
const resolveSignature =
  "circles_admin.native_moderation_resolve(uuid,text,text,text,uuid,text,text,integer,integer,text)";
const restoreSignature =
  "circles_admin.native_post_restore(uuid,text,text,text,uuid,text,text,integer)";
const holdSignature = "circles_admin.native_post_removal_hold(integer)";
const install =
  "integration/prepared-removal-hold-20261203/001_native_removal_hold.sql";
const rollback =
  "integration/prepared-removal-hold-20261203/002_rollback_native_removal_hold.sql";
let passed = 0;

async function check(label: string, work: () => Promise<void>) {
  await work();
  console.log(`PASS ${++passed}: ${label}`);
}
function apply(relative: string, approved = false) {
  const args = [
    "-X",
    "-w",
    "-h",
    socket!,
    "-p",
    "55439",
    "-U",
    "postgres",
    "-d",
    "postgres",
    "-v",
    "ON_ERROR_STOP=1",
    "-q",
  ];
  if (approved)
    args.push(
      "-c",
      "SET circles.dbpolicy_approval = 'DBPOLICY_OWNER_APPROVED_V1'"
    );
  args.push("-f", path.join(root, relative));
  execFileSync(path.join(bin!, "psql"), args, {
    env: process.env,
    timeout: 60_000,
    stdio: "pipe",
  });
}
function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}
async function resolve(
  caseId: number,
  requestId = randomUUID(),
  note = "Evidence reviewed",
  requestDigest = digest(`${caseId}:${note}`),
  circleId = 7010,
  binding = appId
) {
  await runtime.query(
    "SELECT circles_admin.native_moderation_resolve($1::uuid,$2::text,$3::text,$4::text,$5::uuid,$6::text,$7::text,$8::int,$9::int,$10::text)",
    [
      operatorId,
      actor.openId,
      fingerprint,
      binding,
      requestId,
      requestDigest,
      note,
      circleId,
      caseId,
      "remove",
    ]
  );
}
async function restore(
  postId: number,
  requestId = randomUUID(),
  requestDigest = digest(`restore:${postId}`)
) {
  await runtime.query(
    "SELECT circles_admin.native_post_restore($1::uuid,$2::text,$3::text,$4::text,$5::uuid,$6::text,$7::text,$8::int)",
    [
      operatorId,
      actor.openId,
      fingerprint,
      appId,
      requestId,
      requestDigest,
      "Appeal evidence reviewed",
      postId,
    ]
  );
}
async function state(postId: number) {
  const result = await owner.query(
    `SELECT
    (SELECT count(*)::int FROM circles_app.posts WHERE id=$1) AS posts,
    (SELECT count(*)::int FROM circles_app.comments WHERE "postId"=$1) AS comments,
    (SELECT count(*)::int FROM circles_app.reactions WHERE "postId"=$1) AS reactions,
    (SELECT count(*)::int FROM circles_app."contentTakedowns" WHERE "targetType"='post' AND "targetId"=$1) AS holds,
    (SELECT count(*)::int FROM circles_app."moderationActions" a JOIN circles_app."moderationCases" c ON c.id=a."caseId" WHERE c."sourcePostId"=$1) AS actions,
    (SELECT status FROM circles_app."moderationCases" WHERE "sourcePostId"=$1 LIMIT 1) AS status,
    (SELECT count(*)::int FROM circles_admin.audit) AS audit`,
    [postId]
  );
  return result.rows[0];
}
async function hold(postId: number) {
  return (
    await runtime.query(
      "SELECT circles_admin.native_post_removal_hold($1::int) AS hold",
      [postId]
    )
  ).rows[0].hold;
}
async function assertSealed(installed: boolean) {
  const roles = (
    await owner.query(
      `SELECT rolname,rolcanlogin,rolsuper,rolcreaterole,rolcreatedb,rolinherit,rolbypassrls FROM pg_catalog.pg_roles WHERE rolname IN ('circles_admin_runtime','circles_admin_native_executor') ORDER BY rolname LIMIT 2`
    )
  ).rows;
  assert.equal(roles.length, 2);
  for (const role of roles) {
    assert.equal(role.rolsuper, false);
    assert.equal(role.rolcreaterole, false);
    assert.equal(role.rolcreatedb, false);
    assert.equal(role.rolinherit, false);
    assert.equal(role.rolbypassrls, false);
    assert.equal(role.rolcanlogin, role.rolname === "circles_admin_runtime");
  }
  const boundaries = (
    await owner.query(`SELECT
    pg_has_role('circles_admin_runtime','circles_admin_native_executor','SET') AS runtime_set,
    pg_has_role('circles_admin_runtime','circles_admin_native_executor','MEMBER') AS runtime_member,
    pg_has_role('postgres','circles_admin_native_executor','SET') AS owner_set,
    has_schema_privilege('circles_admin_native_executor','circles_admin','CREATE') AS executor_create`)
  ).rows[0];
  assert.deepEqual(boundaries, {
    runtime_set: false,
    runtime_member: false,
    owner_set: false,
    executor_create: false,
  });
  const signatures = installed
    ? [resolveSignature, restoreSignature, holdSignature]
    : [resolveSignature];
  for (const signature of signatures) {
    const row = (
      await owner.query(
        `SELECT p.proowner::regrole::text AS owner,p.prosecdef,p.proconfig,
      pg_get_function_identity_arguments(p.oid) AS arguments,
      has_function_privilege('circles_admin_runtime',p.oid,'EXECUTE') AS runtime_execute,
      has_function_privilege('public',p.oid,'EXECUTE') AS public_execute,
      (SELECT count(*)::int FROM aclexplode(p.proacl) a WHERE a.grantee NOT IN ('circles_admin_native_executor'::regrole,'circles_admin_runtime'::regrole)) AS foreign_grants
      FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure($1::text) LIMIT 1`,
        [signature]
      )
    ).rows[0];
    assert(row, signature);
    assert.equal(row.owner, "circles_admin_native_executor");
    assert.equal(row.prosecdef, true);
    assert(
      row.proconfig.includes(
        "search_path=pg_catalog, circles_admin, circles_app"
      )
    );
    assert.equal(row.runtime_execute, true);
    assert.equal(row.public_execute, false);
    assert.equal(row.foreign_grants, 0);
    console.log(`CATALOG ${signature}: ${JSON.stringify(row)}`);
  }
  assert.deepEqual(await nativeCapabilityIssues(runtime), []);
}

try {
  await check(
    "owned PostgreSQL17 identity and non-superuser schema owner",
    async () => {
      const row =
        // The parent proves data_directory through its fixture bootstrap role.
        // Do not grant pg_read_all_settings to the owner-shaped SQL principal.
        (
          await owner.query(`SELECT current_database() AS database,current_setting('listen_addresses') AS listen,current_setting('server_version_num')::int AS version,session_user,
      (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) AS superuser`)
        ).rows[0];
      assert.equal(row.database, "postgres");
      assert.equal(row.listen, "");
      assert(row.version >= 170000 && row.version < 180000);
      assert.equal(row.session_user, "postgres");
      assert.equal(row.superuser, false);
    }
  );
  await owner.query(`INSERT INTO circles_app.users(id,"openId",name,role) VALUES (7001,'hold-owner','Synthetic owner','admin'),(7002,'hold-author','Synthetic author','user');
    INSERT INTO circles_app.circles(id,"ownerId",name,description,category,privacy) VALUES(7010,7001,'Hold fixture','Synthetic only','Books','public');
    INSERT INTO circles_app.memberships("circleId","userId",role) VALUES(7010,7001,'owner');
    INSERT INTO circles_app.posts(id,"authorId","circleId",text,"mediaType") SELECT n,7002,7010,'Preserved evidence '||n,'text' FROM generate_series(7020,7030) n;
    INSERT INTO circles_app.comments("postId","authorId",text) VALUES(7020,7002,'Preserved comment');
    INSERT INTO circles_app.reactions("postId","userId") VALUES(7020,7002);
    INSERT INTO circles_app."moderationCases"(id,"circleId","postId","sourcePostId","subjectUserId","reportCount",reasons) SELECT n+100,7010,n,n,7002,1,'[]'::jsonb FROM generate_series(7020,7030) n;
    UPDATE circles_app.circles SET "pinnedPostId"=7020 WHERE id=7010;`);
  await owner.query(
    `INSERT INTO circles_admin.operators(id,name,email,open_id,role) VALUES($1::uuid,'Synthetic owner','hold-owner@example.test','hold-owner','owner')`,
    [operatorId]
  );
  await createDurableAdminSession(runtime, {
    operatorId,
    fingerprint,
    appId,
    expiresAt: actor.expiresAt,
  });
  await check(
    "current app-bound source allows approved base catalog and binds identical moderation replay",
    async () => {
      await assertSealed(false);
      const readiness = await sourceParityStatus(runtime, actor);
      assert.equal(
        readiness.sourceWritesReady,
        true,
        JSON.stringify(readiness.issues)
      );
      const requestId = randomUUID();
      const action = {
        type: "moderation.resolve",
        id: "7129",
        circleId: "7010",
        value: "keep",
        note: "Evidence reviewed",
      };
      const first = await executeNativeAction(
        runtime,
        actor,
        action,
        requestId
      );
      assert.equal(first.idempotent, false);
      assert.equal(
        (await executeNativeAction(runtime, actor, action, requestId))
          .idempotent,
        true
      );
      await assert.rejects(
        executeNativeAction(
          runtime,
          actor,
          { ...action, note: "Different evidence" },
          requestId
        ),
        error => error instanceof AdminServiceError && error.status === 409
      );
    }
  );
  apply("scripts/removal-hold-fixture.sql");
  await check(
    "exact install refuses missing explicit approval and leaves no partial grants/routines",
    async () => {
      assert.throws(() => apply(install));
      const row = (
        await owner.query(
          `SELECT to_regprocedure($1::text) AS restore,has_table_privilege('circles_admin_native_executor','circles_app."contentTakedowns"','SELECT') AS can_read`,
          [restoreSignature]
        )
      ).rows[0];
      assert.deepEqual(row, { restore: null, can_read: false });
    }
  );
  apply(install, true);
  await check(
    "exact prepared install seals routine signatures, ACLs, roles and FORCE RLS grants",
    async () => {
      await assertSealed(true);
      const rows = (
        await owner.query(
          `SELECT relname,relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid IN ('circles_app."contentTakedowns"'::regclass,'circles_app."moderationAppeals"'::regclass) ORDER BY relname LIMIT 2`
        )
      ).rows;
      assert.equal(rows.length, 2);
      for (const row of rows) {
        assert.equal(row.relrowsecurity, true);
        assert.equal(row.relforcerowsecurity, true);
      }
      const grants = (
        await owner.query(`SELECT
      has_table_privilege('circles_admin_native_executor','circles_app."contentTakedowns"','SELECT,INSERT,DELETE') AS needed,
      has_table_privilege('circles_admin_native_executor','circles_app."contentTakedowns"','UPDATE,TRUNCATE') AS excessive,
      has_table_privilege('circles_admin_native_executor','circles_app."moderationAppeals"','SELECT') AS appeals_read,
      has_table_privilege('circles_admin_native_executor','circles_app."moderationAppeals"','INSERT,UPDATE,DELETE,TRUNCATE') AS appeals_write`)
      ).rows[0];
      assert.deepEqual(grants, {
        needed: true,
        excessive: false,
        appeals_read: true,
        appeals_write: false,
      });
    }
  );
  await check(
    "current source fails closed on unapproved extended schema, without a fixture bypass",
    async () => {
      const requestId = randomUUID();
      const before = await state(7020);
      await assert.rejects(
        executeNativeAction(
          runtime,
          actor,
          {
            type: "moderation.resolve",
            id: "7120",
            circleId: "7010",
            value: "remove",
            note: "Evidence reviewed",
          },
          requestId
        ),
        error => error instanceof AdminServiceError && error.status === 503
      );
      assert.deepEqual(await state(7020), before);
      console.log(
        "RELEASE_GATE current frozen source omits contentTakedowns/moderationAppeals; direct SQL lifecycle below is NOT API activation proof"
      );
    }
  );
  const firstRequest = randomUUID();
  await check(
    "sealed runtime hold preserves post, media reference, comments, reactions and circle pin",
    async () => {
      await owner.query(
        `UPDATE circles_app.posts SET media='synthetic://evidence' WHERE id=7020`
      );
      await resolve(7120, firstRequest);
      const row = await state(7020);
      assert.equal(row.posts, 1);
      assert.equal(row.comments, 1);
      assert.equal(row.reactions, 1);
      assert.equal(row.holds, 1);
      assert.equal(row.actions, 1);
      assert.equal(row.status, "removed");
      assert.equal(
        (
          await owner.query(
            `SELECT text,media FROM circles_app.posts WHERE id=7020 LIMIT 1`
          )
        ).rows[0].media,
        "synthetic://evidence"
      );
      assert.equal(
        (
          await owner.query(
            `SELECT "pinnedPostId" AS pin FROM circles_app.circles WHERE id=7010 LIMIT 1`
          )
        ).rows[0].pin,
        7020
      );
      const clock = (
        await owner.query(
          `SELECT "purgeAfter"-"createdAt" AS duration FROM circles_app."contentTakedowns" WHERE "targetId"=7020 LIMIT 1`
        )
      ).rows[0].duration;
      assert.equal(clock.days, 90);
      assert.equal((await hold(7020)).source, "circle_moderation");
    }
  );
  await check(
    "direct duplicate request refuses with no new lifecycle or audit; new identical decision retains original clock",
    async () => {
      const before = await state(7020);
      const original = await hold(7020);
      await assert.rejects(
        resolve(7120, firstRequest),
        /request id has already been used/
      );
      assert.deepEqual(await state(7020), before);
      await resolve(7120);
      assert.deepEqual(await hold(7020), original);
      assert.equal((await state(7020)).actions, 1);
      assert.equal((await state(7020)).audit, before.audit + 1);
      await assert.rejects(
        resolve(7120, randomUUID(), "Changed decision note"),
        /different final decision/
      );
    }
  );
  await check(
    "already-held moderation never resets clock, source or author-deletion reason",
    async () => {
      await owner.query(
        `INSERT INTO circles_app."contentTakedowns"("targetType","targetId",reason,source,"createdAt","purgeAfter") VALUES('post',7021,'Own deletion','author_deleted',now()-interval '20 days',now()+interval '70 days')`
      );
      const original = await hold(7021);
      await resolve(7121);
      assert.deepEqual(await hold(7021), original);
      await assert.rejects(restore(7021), /author deleted/);
      assert.deepEqual(await hold(7021), original);
    }
  );
  await check(
    "pending appeal is visible without exposing appeal rows",
    async () => {
      await owner.query(
        `INSERT INTO circles_app."moderationAppeals"("caseId",status) VALUES(7120,'pending')`
      );
      assert.equal((await hold(7020)).appealPending, true);
      await assert.rejects(
        runtime.query(`SELECT id FROM circles_app."moderationAppeals" LIMIT 1`),
        /permission denied/
      );
    }
  );
  await check(
    "eligible restore retains content and related rows, removes hold, records atomic audit",
    async () => {
      const before = await state(7020);
      const requestId = randomUUID();
      await restore(7020, requestId);
      const after = await state(7020);
      assert.equal(after.posts, 1);
      assert.equal(after.comments, 1);
      assert.equal(after.reactions, 1);
      assert.equal(after.holds, 0);
      assert.equal(after.audit, before.audit + 1);
      assert.equal(await hold(7020), null);
      await assert.rejects(restore(7020, requestId), /post is not removed/);
      assert.deepEqual(await state(7020), after);
    }
  );
  await check(
    "purged tombstone and missing preserved post refuse restoration without deleting evidence",
    async () => {
      await resolve(7122);
      await resolve(7123);
      await owner.query(
        `BEGIN; UPDATE circles_app."contentTakedowns" SET "purgedAt"=now() WHERE "targetId"=7022; DELETE FROM circles_app.posts WHERE id IN (7022,7023); COMMIT;`
      );
      for (const postId of [7022, 7023]) {
        const before = await state(postId);
        await assert.rejects(restore(postId), /permanently deleted/);
        assert.deepEqual(await state(postId), before);
      }
    }
  );
  await check(
    "audit insertion failure rolls back hold, moderation action/status and restore DELETE",
    async () => {
      const before = await state(7024);
      await assert.rejects(
        resolve(7124, randomUUID(), "Evidence reviewed", "invalid-digest"),
        /digest is invalid/
      );
      assert.deepEqual(await state(7024), before);
      await resolve(7124);
      const held = await state(7024);
      const original = await hold(7024);
      await assert.rejects(
        restore(7024, randomUUID(), "invalid-digest"),
        /digest is invalid/
      );
      assert.deepEqual(await state(7024), held);
      assert.deepEqual(await hold(7024), original);
      await assert.rejects(
        resolve(7125, firstRequest),
        /request id has already been used/
      );
      assert.equal((await state(7025)).status, "open");
      assert.equal((await state(7025)).holds, 0);
    }
  );
  await check(
    "SQL app binding, exact circle role and runtime direct privileges independently refuse",
    async () => {
      const before = await state(7025);
      await assert.rejects(
        resolve(
          7125,
          randomUUID(),
          "Evidence reviewed",
          digest("valid"),
          7010,
          "wrong-app"
        ),
        /app-bound session/
      );
      await owner.query(
        `UPDATE circles_app.memberships SET role='member' WHERE "circleId"=7010 AND "userId"=7001`
      );
      await assert.rejects(resolve(7125), /circle owner or moderator/);
      await owner.query(
        `UPDATE circles_app.memberships SET role='owner' WHERE "circleId"=7010 AND "userId"=7001`
      );
      for (const sql of [
        `SELECT id FROM circles_app."contentTakedowns" LIMIT 1`,
        `DELETE FROM circles_app."contentTakedowns" WHERE "targetId"=7024`,
        `SET ROLE circles_admin_native_executor`,
      ])
        await assert.rejects(runtime.query(sql), /permission denied/);
      assert.deepEqual(await state(7025), before);
    }
  );
  await check(
    "executor FORCE RLS policy removal prevents hold and atomically rolls back source work",
    async () => {
      const before = await state(7025);
      await owner.query(
        `DROP POLICY circles_admin_native_exec_contenttakedowns ON circles_app."contentTakedowns"`
      );
      try {
        await assert.rejects(resolve(7125), /row-level security/);
        assert.deepEqual(await state(7025), before);
      } finally {
        await owner.query(
          `CREATE POLICY circles_admin_native_exec_contenttakedowns ON circles_app."contentTakedowns" AS PERMISSIVE FOR ALL TO circles_admin_native_executor USING(true) WITH CHECK(true)`
        );
      }
    }
  );
  await check(
    "exact rollback rejects absent owner approval without changing holds or routines",
    async () => {
      const before = await state(7024);
      assert.throws(() => apply(rollback));
      assert.deepEqual(await state(7024), before);
      await assertSealed(true);
    }
  );
  const retained = await owner.query(
    `SELECT "targetId",source,"createdAt","purgeAfter","purgedAt" FROM circles_app."contentTakedowns" ORDER BY "targetId" LIMIT 20`
  );
  apply(rollback, true);
  await check(
    "exact rollback retains existing holds/tombstones, removes grants/policies/optional routines and restores sealed hard deletion",
    async () => {
      assert.deepEqual(
        (
          await owner.query(
            `SELECT "targetId",source,"createdAt","purgeAfter","purgedAt" FROM circles_app."contentTakedowns" ORDER BY "targetId" LIMIT 20`
          )
        ).rows,
        retained.rows
      );
      await assertSealed(false);
      assert.equal(
        (
          await owner.query(
            `SELECT to_regprocedure($1::text) AS restore,to_regprocedure($2::text) AS hold`,
            [restoreSignature, holdSignature]
          )
        ).rows[0].restore,
        null
      );
      assert.equal(
        (
          await owner.query(
            `SELECT count(*)::int AS n FROM pg_policy WHERE polname IN ('circles_admin_native_exec_contenttakedowns','circles_admin_native_exec_moderationappeals')`
          )
        ).rows[0].n,
        0
      );
      await resolve(7126);
      assert.equal((await state(7026)).posts, 0);
      assert.equal((await state(7026)).status, "removed");
    }
  );
  console.log(`REMOVAL_HOLD_ASSERTION_GROUPS=${passed}`);
  console.log(
    "Synthetic SQL lifecycle only; production installation/provider/mobile purge/CI execution remain unverified."
  );
} finally {
  await Promise.allSettled([owner.end(), runtime.end()]);
}
