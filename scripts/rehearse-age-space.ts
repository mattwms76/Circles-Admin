import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import {
  executeNativeAction,
  loadDataPage,
  sourceParityStatus,
} from "../server/admin/parity-service";
import { clearSourceReadinessCache } from "../server/admin/source-readiness";
import {
  createDurableAdminSession,
  fingerprintSessionId,
} from "../server/admin/store";
import type { AdminIdentity } from "../server/admin/types";
import type { NativeAction } from "../shared/parity";

// Disposable-fixture rehearsal of Teen/Adult separation. The ageSpace columns
// are the ASSUMED contract in shared/age-space.ts; this never touches a real DB.
const socket = process.env.REHEARSAL_SOCKET;
if (!socket?.startsWith("/tmp/circles-admin-rehearsal."))
  throw new Error("Only a disposable rehearsal socket is accepted.");
const appId = process.env.MANUS_PROJECT_ID ?? "";
if (process.env.REHEARSE_APP_BOUND_NATIVE !== "1" || !appId)
  throw new Error("The age-space rehearsal requires the app-bound fixture.");
const options = { host: socket, port: 55439, database: "postgres", max: 2 };
const owner = new Pool({ ...options, user: "postgres" });
const runtime = new Pool({ ...options, user: "circles_admin_runtime" });
let passed = 0;
async function check(label: string, fn: () => Promise<void>) {
  await fn();
  passed++;
  console.log(`PASS ${label}`);
}

const TEEN = 7001,
  ADULT = 7002,
  UNKNOWN = 7003,
  UNDER16 = 7004,
  NO_PROFILE = 7005;
const TEEN_CIRCLE = 7101,
  ADULT_CIRCLE = 7102,
  UNKNOWN_CIRCLE = 7103;

async function actorFor(openId: string): Promise<AdminIdentity> {
  const row = (
    await owner.query(
      `SELECT o.id AS operator_id,o.name,o.email,o.role,u.id::text AS user_id,u.role='admin' AS platform_admin
         FROM circles_admin.operators o JOIN circles_app.users u ON u."openId"=o.open_id
        WHERE o.open_id=$1 LIMIT 1`,
      [openId]
    )
  ).rows[0];
  assert(row);
  const fingerprint = fingerprintSessionId(randomUUID());
  const expiresAt = new Date(Date.now() + 3_600_000);
  await createDurableAdminSession(runtime, {
    fingerprint,
    operatorId: row.operator_id,
    appId,
    expiresAt,
  });
  return {
    id: row.user_id,
    operatorId: row.operator_id,
    name: row.name,
    email: row.email,
    role: row.role,
    openId,
    isPlatformAdmin: row.platform_admin,
    sessionFingerprint: fingerprint,
    expiresAt,
  };
}

const ids = (rows: Array<Record<string, unknown>>, key: string) =>
  rows.map(row => Number(row[key])).sort((a, b) => a - b);

try {
  // 'under16' is not a label the proposed CHECK allows; the console must not
  // depend on that CHECK, so drop it in this disposable database only.
  await owner.query(
    `ALTER TABLE circles_app.profiles DROP CONSTRAINT IF EXISTS profiles_age_space_check`
  );
  await owner.query(`
    INSERT INTO circles_app.users(id,"openId",name,role) VALUES
      (${TEEN},'as-teen','AgeSpace Teen','user'),(${ADULT},'as-adult','AgeSpace Adult','user'),
      (${UNKNOWN},'as-unknown','AgeSpace Unknown','user'),(${UNDER16},'as-under16','AgeSpace Under16','user'),
      (${NO_PROFILE},'as-noprofile','AgeSpace NoProfile','user');
    INSERT INTO circles_app.profiles(id,"userId",name,handle,bio,avatar,"ageSpace") VALUES
      (${TEEN},${TEEN},'AgeSpace Teen','as_teen','','','teen'),
      (${ADULT},${ADULT},'AgeSpace Adult','as_adult','','','adult'),
      (${UNKNOWN},${UNKNOWN},'AgeSpace Unknown','as_unknown','','',NULL),
      (${UNDER16},${UNDER16},'AgeSpace Under16','as_under16','','','under16');
    INSERT INTO circles_app.circles(id,"ownerId",name,description,category,privacy,"ageSpace") VALUES
      (${TEEN_CIRCLE},1,'AgeSpace Teen Circle','Synthetic','Books','public','teen'),
      (${ADULT_CIRCLE},1,'AgeSpace Adult Circle','Synthetic','Books','public','adult'),
      (${UNKNOWN_CIRCLE},1,'AgeSpace Unknown Circle','Synthetic','Books','public',NULL);
    INSERT INTO circles_app.memberships("circleId","userId",role) VALUES
      (${TEEN_CIRCLE},1,'owner'),(${ADULT_CIRCLE},1,'owner'),(${UNKNOWN_CIRCLE},1,'owner'),
      (${TEEN_CIRCLE},${TEEN},'member'),(${TEEN_CIRCLE},${ADULT},'member'),(${TEEN_CIRCLE},${UNKNOWN},'member'),
      (${TEEN_CIRCLE},${UNDER16},'member');
    INSERT INTO circles_app.memberships("circleId","userId",role) VALUES
      (${ADULT_CIRCLE},${TEEN},'pending'),(${ADULT_CIRCLE},${ADULT},'pending'),
      (${ADULT_CIRCLE},${UNKNOWN},'pending'),(${ADULT_CIRCLE},${NO_PROFILE},'pending'),
      (${UNKNOWN_CIRCLE},${ADULT},'pending');
    INSERT INTO circles_app.posts(id,"authorId","circleId",text,"mediaType") VALUES
      (7201,${TEEN},NULL,'AGESPACE public teen post','text'),
      (7202,${UNKNOWN},NULL,'AGESPACE public unknown post','text'),
      (7203,${NO_PROFILE},NULL,'AGESPACE public no-profile post','text'),
      (7204,${TEEN},${TEEN_CIRCLE},'AGESPACE teen circle teen post','text'),
      (7205,${ADULT},${TEEN_CIRCLE},'AGESPACE teen circle adult post','text'),
      (7206,${TEEN},${UNKNOWN_CIRCLE},'AGESPACE unknown circle post','text'),
      (7207,${UNDER16},NULL,'AGESPACE public under16 post','text'),
      (7208,${ADULT},NULL,'AGESPACE public adult post','text');
  `);
  const actor = await actorFor("rehearsal-owner");
  const run = (action: NativeAction) =>
    executeNativeAction(runtime, actor, action, randomUUID());
  const role = async (circle: number, user: number) =>
    (
      await owner.query(
        `SELECT role::text FROM circles_app.memberships WHERE "circleId"=$1 AND "userId"=$2`,
        [circle, user]
      )
    ).rows[0]?.role as string | undefined;

  await check(
    "source readiness requires and accepts the age-space columns",
    async () => {
      clearSourceReadinessCache(runtime);
      const ready = await sourceParityStatus(runtime, actor);
      assert.equal(ready.ready, true, ready.issues.join("; "));
      await owner.query(
        `ALTER TABLE circles_app.circles RENAME COLUMN "ageSpace" TO "ageSpace_renamed"`
      );
      try {
        clearSourceReadinessCache(runtime);
        const missing = await sourceParityStatus(runtime, actor);
        assert.equal(missing.ready, false);
        assert(
          missing.issues.some(issue => issue.includes("circles.ageSpace")),
          missing.issues.join("; ")
        );
        await assert.rejects(
          loadDataPage(runtime, actor, { table: "users", limit: "5" }),
          { status: 503 }
        );
      } finally {
        await owner.query(
          `ALTER TABLE circles_app.circles RENAME COLUMN "ageSpace_renamed" TO "ageSpace"`
        );
        clearSourceReadinessCache(runtime);
      }
      assert.equal((await sourceParityStatus(runtime, actor)).ready, true);
    }
  );

  await check(
    "user and profile directories exclude unknown, under-16 and profile-less people",
    async () => {
      const users = await loadDataPage(runtime, actor, {
        table: "users",
        q: "AgeSpace",
        limit: "50",
      });
      assert.deepEqual(ids(users.rows, "id"), [TEEN, ADULT]);
      assert.equal(users.total, 2);
      const profiles = await loadDataPage(runtime, actor, {
        table: "profiles",
        q: "AgeSpace",
        limit: "50",
      });
      assert.deepEqual(ids(profiles.rows, "userId"), [TEEN, ADULT]);
      assert.equal(profiles.total, 2);
      assert(profiles.fields.includes("ageSpace"));
    }
  );

  await check(
    "circle directory hides unknown-space circles and refuses scoped reads of them",
    async () => {
      const directory = await loadDataPage(runtime, actor, {
        table: "circles",
        q: "AgeSpace",
        limit: "50",
      });
      assert.deepEqual(ids(directory.rows, "id"), [TEEN_CIRCLE, ADULT_CIRCLE]);
      for (const table of ["circles", "posts", "memberships"] as const) {
        await assert.rejects(
          loadDataPage(runtime, actor, {
            table,
            scope: String(UNKNOWN_CIRCLE),
            limit: "10",
          }),
          { status: 403 }
        );
      }
      const scoped = await loadDataPage(runtime, actor, {
        table: "circles",
        scope: String(TEEN_CIRCLE),
      });
      assert.deepEqual(ids(scoped.rows, "id"), [TEEN_CIRCLE]);
      // Member count only includes people in the circle's own space.
      assert.equal(Number(scoped.rows[0].memberCount), 1);
    }
  );

  await check(
    "post reads include public/no-circle posts only for a known author space and drop cross-space circle posts",
    async () => {
      const all = await loadDataPage(runtime, actor, {
        table: "posts",
        q: "AGESPACE",
        limit: "50",
      });
      assert.deepEqual(ids(all.rows, "id"), [7201, 7204, 7208]);
      assert.equal(all.total, 3);
      const teenCircle = await loadDataPage(runtime, actor, {
        table: "posts",
        scope: String(TEEN_CIRCLE),
        q: "AGESPACE",
        limit: "50",
      });
      assert.deepEqual(ids(teenCircle.rows, "id"), [7204]);
    }
  );

  await check(
    "a scoped (private-content) read writes an immutable source.read audit row without row content",
    async () => {
      const before = (
        await owner.query(
          `SELECT count(*)::int AS n FROM circles_admin.audit WHERE action='source.read'`
        )
      ).rows[0].n;
      await loadDataPage(runtime, actor, {
        table: "posts",
        scope: String(TEEN_CIRCLE),
        q: "AGESPACE",
        limit: "50",
      });
      const rows = (
        await owner.query(
          `SELECT target_kind,target_id,note,actor_role FROM circles_admin.audit WHERE action='source.read' ORDER BY created_at DESC LIMIT 1`
        )
      ).rows;
      const after = (
        await owner.query(
          `SELECT count(*)::int AS n FROM circles_admin.audit WHERE action='source.read'`
        )
      ).rows[0].n;
      assert.equal(after, before + 1);
      assert.equal(rows[0].target_kind, "posts");
      assert.equal(rows[0].target_id, `circle:${TEEN_CIRCLE}`);
      assert(!String(rows[0].note).includes("AGESPACE teen circle"));
      // A denied scoped read leaves no audit row.
      await assert.rejects(
        loadDataPage(runtime, actor, {
          table: "posts",
          scope: String(UNKNOWN_CIRCLE),
          limit: "10",
        }),
        { status: 403 }
      );
      assert.equal(
        (
          await owner.query(
            `SELECT count(*)::int AS n FROM circles_admin.audit WHERE action='source.read'`
          )
        ).rows[0].n,
        after
      );
    }
  );

  await check(
    "circle membership lists contain only members who share the circle's space",
    async () => {
      const members = await loadDataPage(runtime, actor, {
        table: "memberships",
        scope: String(TEEN_CIRCLE),
        limit: "50",
      });
      assert.deepEqual(ids(members.rows, "userId"), [TEEN]);
      assert.equal(members.total, 1);
    }
  );

  await check(
    "membership.approve is denied for cross-space, unknown and profile-less targets without source effects",
    async () => {
      const before = await owner.query(
        `SELECT count(*)::int AS n FROM circles_admin.audit`
      );
      for (const user of [TEEN, UNKNOWN, NO_PROFILE]) {
        await assert.rejects(
          run({
            type: "membership.approve",
            circleId: String(ADULT_CIRCLE),
            userId: String(user),
            note: "Age-space rehearsal approval",
          }),
          { status: 403 }
        );
        assert.equal(await role(ADULT_CIRCLE, user), "pending");
      }
      await assert.rejects(
        run({
          type: "membership.approve",
          circleId: String(UNKNOWN_CIRCLE),
          userId: String(ADULT),
          note: "Age-space rehearsal approval",
        }),
        { status: 403 }
      );
      assert.equal(await role(UNKNOWN_CIRCLE, ADULT), "pending");
      const after = await owner.query(
        `SELECT count(*)::int AS n FROM circles_admin.audit`
      );
      assert.equal(after.rows[0].n, before.rows[0].n);
    }
  );

  await check(
    "membership.approve still works for a same-space target",
    async () => {
      const result = await run({
        type: "membership.approve",
        circleId: String(ADULT_CIRCLE),
        userId: String(ADULT),
        note: "Age-space rehearsal approval",
      });
      assert.equal(result.sourceApplied, true);
      assert.equal(await role(ADULT_CIRCLE, ADULT), "member");
    }
  );

  await check(
    "membership.role and membership.remove deny a cross-space member",
    async () => {
      await assert.rejects(
        run({
          type: "membership.role",
          circleId: String(TEEN_CIRCLE),
          userId: String(ADULT),
          value: "moderator",
          note: "Age-space rehearsal promotion",
        }),
        { status: 403 }
      );
      await assert.rejects(
        run({
          type: "membership.remove",
          circleId: String(TEEN_CIRCLE),
          userId: String(UNKNOWN),
          note: "Age-space rehearsal removal",
        }),
        { status: 403 }
      );
      assert.equal(await role(TEEN_CIRCLE, ADULT), "member");
      assert.equal(await role(TEEN_CIRCLE, UNKNOWN), "member");
    }
  );

  await check(
    "profile.correct and circle actions are denied for unknown-space targets",
    async () => {
      for (const user of [UNKNOWN, UNDER16]) {
        await assert.rejects(
          run({
            type: "profile.correct",
            id: String(user),
            value: { name: "Changed", handle: `changed_${user}`, bio: "x" },
            note: "Age-space rehearsal correction",
          }),
          { status: 403 }
        );
      }
      // A user with no profile has nothing to correct; the native operation refuses it.
      await assert.rejects(
        run({
          type: "profile.correct",
          id: String(NO_PROFILE),
          value: { name: "Changed", handle: "changed_nop", bio: "x" },
          note: "Age-space rehearsal correction",
        }),
        { status: 404 }
      );
      const untouched = await owner.query(
        `SELECT name FROM circles_app.profiles WHERE "userId"=$1`,
        [UNKNOWN]
      );
      assert.equal(untouched.rows[0].name, "AgeSpace Unknown");
      await assert.rejects(
        run({
          type: "circle.home",
          circleId: String(UNKNOWN_CIRCLE),
          value: { welcomeMessage: "Hi", rules: [] },
          note: "Age-space rehearsal home",
        }),
        { status: 403 }
      );
      const ok = await run({
        type: "profile.correct",
        id: String(TEEN),
        value: { name: "AgeSpace Teen", handle: "as_teen", bio: "Corrected" },
        note: "Age-space rehearsal correction",
      });
      assert.equal(ok.sourceApplied, true);
    }
  );

  console.log(`Age-space rehearsal completed: ${passed} checks passed.`);
} finally {
  await runtime.end();
  await owner.end();
}
