import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import {
  loadDataPage,
  sourceParityStatus,
  executeNativeAction,
} from "../server/admin/parity-service";
import {
  createDurableAdminSession,
  fingerprintSessionId,
} from "../server/admin/store";
import { loadAdminSnapshot } from "../server/admin/service";
import type { AdminIdentity } from "../server/admin/types";
import type { NativeAction } from "../shared/parity";
import type { AdminPost, AdminUser } from "../shared/admin";

const socket = process.env.REHEARSAL_SOCKET;
if (!socket?.startsWith("/tmp/circles-admin-rehearsal."))
  throw new Error("Only a disposable rehearsal socket is accepted.");
const options = { host: socket, port: 55439, database: "postgres", max: 2 };
const owner = new Pool({ ...options, user: "postgres" });
const runtime = new Pool({ ...options, user: "circles_admin_runtime" });
let passed = 0;
async function check(label: string, fn: () => Promise<void>) {
  await fn();
  passed++;
  console.log(`PASS ${label}`);
}
async function actorFor(openId: string): Promise<AdminIdentity> {
  const row = (
    await owner.query(
      `SELECT o.id AS operator_id,o.name,o.email,o.role,u.id::text AS user_id,u.role='admin' AS platform_admin FROM circles_admin.operators o JOIN circles_app.users u ON u."openId"=o.open_id WHERE o.open_id=$1 LIMIT 1`,
      [openId]
    )
  ).rows[0];
  assert(row);
  const fingerprint = fingerprintSessionId(randomUUID());
  const expiresAt = new Date(Date.now() + 3600000);
  await createDurableAdminSession(runtime, {
    fingerprint,
    operatorId: row.operator_id,
    appId: process.env.VITE_APP_ID || "rehearsal-app",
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
try {
  await owner.query(`
    INSERT INTO circles_app.users(id,"openId",name,role) VALUES(4,'parity-pending','Pending Fixture','user'),(5,'parity-moderator','Scoped Fixture','user');
    INSERT INTO circles_app.users(id,"openId",name,role) SELECT n,'history-'||n,'Historical User '||n,'user' FROM generate_series(1000,1149) n;
    UPDATE circles_app.users SET name='Historical%Needle' WHERE id=1000;
    INSERT INTO circles_app.profiles(id,"userId",name,handle,bio,avatar) VALUES(104,4,'Pending Fixture','pending_fixture','Original biography',''),(105,5,'Scoped Fixture','scoped_fixture','Scoped biography','');
    INSERT INTO circles_app.circles(id,"ownerId",name,description,category,privacy,"welcomeMessage",rules) VALUES(10,1,'Parity Circle','Synthetic circle','Books','public','Original welcome','["Be kind"]'),(11,1,'Parity Private','Synthetic private circle','Books','private','','[]');
    INSERT INTO circles_app.memberships("circleId","userId",role) VALUES(10,1,'owner'),(10,4,'pending'),(10,5,'moderator'),(11,1,'owner');
    INSERT INTO circles_app.posts(id,"authorId","circleId",text,"mediaType") VALUES(11,2,10,'Native moderation fixture','text'),(12,2,11,'Protected fixture','text');
    INSERT INTO circles_app.comments("postId","authorId",text) VALUES(11,4,'Cascading comment fixture');
    INSERT INTO circles_app.reactions("postId","userId") VALUES(11,4);
    UPDATE circles_app.circles SET "pinnedPostId"=11 WHERE id=10;
    INSERT INTO circles_app."moderationCases"(id,"circleId","postId","sourcePostId","subjectUserId","reportCount",reasons) VALUES(101,10,11,11,2,1,'[{"reason":"Fixture reason","count":1}]');
    INSERT INTO circles_app."liveViewers"("streamId","userId","lastSeenAt") VALUES(1,4,now()),(1,5,now()-interval '2 minutes');
    INSERT INTO circles_app."activeHostLeases"("hostId","streamId","lastHeartbeatAt") VALUES(2,1,now());
    INSERT INTO circles_app."liveSignals"("streamId","fromId",kind,payload) VALUES(1,2,'offer','synthetic-signaling-payload');
  `);
  await owner.query(
    `INSERT INTO circles_admin.operators(id,name,email,open_id,role) VALUES($1,'Scoped Fixture','scoped@example.com','parity-moderator','moderator')`,
    [randomUUID()]
  );
  const actor = await actorFor("rehearsal-owner");
  const moderator = await actorFor("parity-moderator");
  const analyst = await actorFor("rehearsal-analyst");
  const diagnosticPool = {
    query: runtime.query.bind(runtime),
    connect: async () => {
      const client = await runtime.connect();
      return {
        query: async (sql: string, values?: readonly unknown[]) => {
          try {
            return await client.query(sql, values as unknown[]);
          } catch (error) {
            const pg = error as {
              code?: string;
              message?: string;
              where?: string;
            };
            console.error(
              "ISOLATED SQL DIAGNOSTIC",
              pg.code,
              pg.message,
              pg.where
            );
            throw error;
          }
        },
        release: () => client.release(),
      };
    },
  };
  const run = (action: NativeAction, requestId = randomUUID(), a = actor) =>
    executeNativeAction(diagnosticPool, a, action, requestId);
  const membershipId = String(
    (
      await owner.query(
        `SELECT id FROM circles_app.memberships WHERE "circleId"=10 AND "userId"=4 LIMIT 1`
      )
    ).rows[0].id
  );
  const profileId = String(
    (
      await owner.query(
        `SELECT id FROM circles_app.profiles WHERE "userId"=4 LIMIT 1`
      )
    ).rows[0].id
  );

  await check(
    "27-table source readiness and least-privilege native grants",
    async () => {
      const status = await sourceParityStatus(runtime, actor);
      assert.equal(status.tableCount, 27);
      assert.equal(status.ready, true, status.issues.join("; "));
      assert.equal(status.sourceWritesReady, true, status.issues.join("; "));
      await assert.rejects(
        runtime.query(`SELECT payload FROM circles_app."liveSignals" LIMIT 1`)
      );
      await assert.rejects(
        runtime.query(`SELECT text FROM circles_app.messages LIMIT 1`)
      );
      await assert.rejects(
        runtime.query(`UPDATE circles_app.users SET role='admin' WHERE id=4`)
      );
      await assert.rejects(
        runtime.query(
          `UPDATE circles_app."moderationActions" SET note='Tampered'`
        )
      );
    }
  );
  await check(
    "standalone snapshot still works after parity column-level grants",
    async () => {
      const snapshot = await loadAdminSnapshot(runtime, actor);
      assert.equal(snapshot.actor.id, "1");
      assert(snapshot.users.length > 0);
      assert(
        snapshot.posts.every((post: AdminPost) => post.status === "published")
      );
      const limited = await loadAdminSnapshot(runtime, analyst);
      assert(limited.users.every((user: AdminUser) => user.email === ""));
    }
  );
  await check(
    "server search and pagination beyond the old 100-record snapshot",
    async () => {
      const page = await loadDataPage(runtime, actor, {
        table: "users",
        offset: "125",
        limit: "25",
        q: "",
      });
      assert(page.total !== null && page.total > 150);
      assert.equal(page.offset, 125);
      assert(page.rows.length > 0);
      assert(!page.fields.includes("openId"));
      const search = await loadDataPage(runtime, actor, {
        table: "users",
        offset: "0",
        limit: "25",
        q: "Historical%Needle",
      });
      assert.equal(search.total, 1);
      assert.equal(String(search.rows[0].id), "1000");
    }
  );
  await check("protected tables and source scopes fail closed", async () => {
    await assert.rejects(
      loadDataPage(runtime, actor, {
        table: "messages",
        offset: "0",
        limit: "25",
        q: "",
      })
    );
    await assert.rejects(
      loadDataPage(runtime, actor, { table: "memberships", limit: "25" })
    );
    await assert.rejects(
      loadDataPage(runtime, analyst, {
        table: "memberships",
        scope: "10",
        limit: "25",
      })
    );
    await assert.rejects(
      loadDataPage(runtime, moderator, {
        table: "moderationCases",
        scope: "11",
        limit: "25",
      })
    );
  });
  await check(
    "public profile correction preserves onboarding and media fields",
    async () => {
      const before = (
        await owner.query(
          `SELECT interests,"onboardingStep","onboardingCompletedAt",avatar,cover FROM circles_app.profiles WHERE id=$1 LIMIT 1`,
          [profileId]
        )
      ).rows[0];
      await run({
        type: "profile.correct",
        id: "4",
        value: {
          name: "Corrected Fixture",
          handle: "corrected_fixture",
          bio: "Corrected public biography",
        },
        note: "Verified support correction fixture",
      });
      const after = (
        await owner.query(
          `SELECT interests,"onboardingStep","onboardingCompletedAt",avatar,cover FROM circles_app.profiles WHERE id=$1 LIMIT 1`,
          [profileId]
        )
      ).rows[0];
      assert.deepEqual(after, before);
      await assert.rejects(
        run({
          type: "profile.correct",
          id: "1",
          value: { name: "Unsafe", handle: "unsafe", bio: "Unsafe" },
          note: "Protected target attempt fixture",
        })
      );
    }
  );
  await check(
    "circle home and pin updates remain independent with same-parent checks",
    async () => {
      await run({
        type: "circle.home",
        circleId: "10",
        value: {
          welcomeMessage: "A revised welcome",
          rules: ["Be kind", "Stay thoughtful"],
        },
        note: "Circle home correction fixture",
      });
      assert.equal(
        (
          await owner.query(
            `SELECT "pinnedPostId" FROM circles_app.circles WHERE id=10 LIMIT 1`
          )
        ).rows[0].pinnedPostId,
        11
      );
      await assert.rejects(
        run({
          type: "circle.pin",
          circleId: "10",
          value: "12",
          note: "Foreign pin attempt fixture",
        })
      );
      await run({
        type: "circle.pin",
        circleId: "10",
        value: null,
        note: "Clear pinned post fixture",
      });
      assert.equal(
        (
          await owner.query(
            `SELECT "welcomeMessage" FROM circles_app.circles WHERE id=10 LIMIT 1`
          )
        ).rows[0].welcomeMessage,
        "A revised welcome"
      );
      await run({
        type: "circle.pin",
        circleId: "10",
        value: "11",
        note: "Restore native pin fixture",
      });
    }
  );
  await check(
    "native membership approval preserves approval activity",
    async () => {
      await run({
        type: "membership.approve",
        circleId: "10",
        userId: "4",
        note: "Review pending applicant fixture",
      });
      assert.equal(
        (
          await owner.query(
            `SELECT role FROM circles_app.memberships WHERE id=$1 LIMIT 1`,
            [membershipId]
          )
        ).rows[0].role,
        "member"
      );
      const count = (
        await owner.query(
          `SELECT count(*)::int AS n FROM circles_app."activityItems" WHERE "recipientId"=4 AND kind='membership_approved' LIMIT 1`
        )
      ).rows[0].n;
      assert.equal(count, 1);
      const ownerMembershipId = String(
        (
          await owner.query(
            `SELECT id FROM circles_app.memberships WHERE "circleId"=10 AND "userId"=1 LIMIT 1`
          )
        ).rows[0].id
      );
      await assert.rejects(
        run({
          type: "membership.remove",
          circleId: "10",
          userId: "1",
          note: "Protected owner removal fixture",
        })
      );
    }
  );
  await check(
    "unequal membership IDs and moderator boundaries preserve the correct user",
    async () => {
      assert.notEqual(membershipId, "4");
      assert.equal(
        (
          await owner.query(
            `SELECT role FROM circles_app.memberships WHERE "circleId"=10 AND "userId"=5 LIMIT 1`
          )
        ).rows[0].role,
        "moderator"
      );
      await owner.query(
        `INSERT INTO circles_app.users(id,"openId",name,role) VALUES(6,'native-outsider','Outsider','user')`
      );
      const outsiderId = randomUUID();
      await owner.query(
        `INSERT INTO circles_admin.operators(id,name,email,open_id,role) VALUES($1,'Outsider','outsider@example.test','native-outsider','moderator')`,
        [outsiderId]
      );
      const outsider: AdminIdentity = {
        ...moderator,
        id: "6",
        operatorId: outsiderId,
        openId: "native-outsider",
        sessionFingerprint: fingerprintSessionId(randomUUID()),
      };
      await createDurableAdminSession(runtime, {
        fingerprint: outsider.sessionFingerprint,
        operatorId: outsiderId,
        appId: "circles-admin-rehearsal",
        expiresAt: outsider.expiresAt,
      });
      await assert.rejects(
        run(
          {
            type: "membership.remove",
            circleId: "10",
            userId: "4",
            note: "Outsider removal must fail",
          },
          randomUUID(),
          outsider
        )
      );
      const promote: NativeAction = {
        type: "membership.role",
        circleId: "10",
        userId: "4",
        value: "moderator",
        note: "Isolated owner promotion",
      };
      const receiptId = randomUUID();
      assert.equal((await run(promote, receiptId)).targetId, "4");
      assert.equal((await run(promote, receiptId)).targetId, "4");
      await assert.rejects(
        run(
          {
            type: "membership.remove",
            circleId: "10",
            userId: "4",
            note: "Peer moderator removal denied",
          },
          randomUUID(),
          moderator
        )
      );
      await run({ ...promote, value: "member" });
      await run(
        {
          type: "membership.remove",
          circleId: "10",
          userId: "4",
          note: "Authorized moderator removal",
        },
        randomUUID(),
        moderator
      );
      assert.equal(
        (
          await owner.query(
            `SELECT count(*)::int AS n FROM circles_app.memberships WHERE "circleId"=10 AND "userId"=4 LIMIT 1`
          )
        ).rows[0].n,
        0
      );
    }
  );
  await check(
    "selected home fields and current scope gate reads and replay",
    async () => {
      const directory = await loadDataPage(runtime, actor, {
        table: "circles",
        scope: "",
        q: "",
        limit: "25",
        offset: "0",
      });
      assert(directory.rows.every(row => !Object.hasOwn(row, "rules")));
      const selected = await loadDataPage(runtime, actor, {
        table: "circles",
        scope: "10",
        q: "",
        limit: "25",
        offset: "0",
      });
      assert(selected.fields.includes("rules"));
      assert.equal(
        selected.rows[0].welcomeMessage,
        (
          await owner.query(
            `SELECT "welcomeMessage" FROM circles_app.circles WHERE id=10 LIMIT 1`
          )
        ).rows[0].welcomeMessage
      );
      await assert.rejects(
        loadDataPage(runtime, moderator, {
          table: "reports",
          scope: "1",
          q: "",
          limit: "25",
          offset: "0",
        })
      );
      const home: NativeAction = {
        type: "circle.home",
        circleId: "10",
        value: {
          welcomeMessage: "Welcome fixture",
          rules: ["É", "é", "😀".repeat(300)],
        },
        note: "Unicode source boundary fixture",
      };
      const receiptId = randomUUID();
      await run(home, receiptId, moderator);
      await assert.rejects(
        run({ ...home, value: { ...home.value, rules: ["😀".repeat(301)] } })
      );
      await owner.query(
        `UPDATE circles_app.memberships SET role='member' WHERE "circleId"=10 AND "userId"=5`
      );
      await assert.rejects(run(home, receiptId, moderator));
      await owner.query(
        `UPDATE circles_app.memberships SET role='moderator' WHERE "circleId"=10 AND "userId"=5`
      );
    }
  );
  await check(
    "sealed row-lock grants cannot alter identity metadata or leak raw locators",
    async () => {
      await assert.rejects(
        runtime.query(`SELECT media FROM circles_app.posts LIMIT 1`)
      );
      await assert.rejects(
        runtime.query(`SELECT "reporterId" FROM circles_app.reports LIMIT 1`)
      );
      const client = await owner.connect();
      try {
        await client.query(
          `BEGIN; GRANT circles_admin_native_executor TO postgres WITH SET TRUE, INHERIT FALSE; SET LOCAL ROLE circles_admin_native_executor`
        );
        await assert.rejects(
          client.query(
            `UPDATE circles_app.users SET "updatedAt"=now() WHERE id=2`
          )
        );
        await client.query("ROLLBACK");
      } finally {
        client.release();
      }
      const lockFacts = await owner.query(
        `SELECT pg_has_role('circles_admin_runtime','circles_admin_native_executor','MEMBER') AS member, has_schema_privilege('circles_admin_native_executor','circles_admin','CREATE') AS can_create LIMIT 1`
      );
      assert.equal(lockFacts.rows[0].member, false);
      assert.equal(lockFacts.rows[0].can_create, false);
    }
  );
  await check(
    "native moderation atomically preserves final action and cascade cleanup",
    async () => {
      const action: NativeAction = {
        type: "moderation.resolve",
        circleId: "10",
        id: "101",
        value: "remove",
        note: "Source moderation removal fixture",
      };
      const requestId = randomUUID();
      const first = await run(action, requestId);
      assert.equal(first.sourceApplied, true);
      assert.equal((await run(action, requestId)).idempotent, true);
      await assert.rejects(run({ ...action, value: "keep" }, requestId));
      assert.equal(
        (
          await owner.query(
            `SELECT count(*)::int AS n FROM circles_app.posts WHERE id=11 LIMIT 1`
          )
        ).rows[0].n,
        0
      );
      assert.equal(
        (
          await owner.query(
            `SELECT count(*)::int AS n FROM circles_app.comments WHERE "postId"=11 LIMIT 1`
          )
        ).rows[0].n,
        0
      );
      assert.equal(
        (
          await owner.query(
            `SELECT status,"postId" FROM circles_app."moderationCases" WHERE id=101 LIMIT 1`
          )
        ).rows[0].status,
        "removed"
      );
      assert.equal(
        (
          await owner.query(
            `SELECT "pinnedPostId" FROM circles_app.circles WHERE id=10 LIMIT 1`
          )
        ).rows[0].pinnedPostId,
        null
      );
      assert.equal(
        (
          await owner.query(
            `SELECT count(*)::int AS n FROM circles_app."moderationActions" WHERE "caseId"=101 LIMIT 1`
          )
        ).rows[0].n,
        1
      );
      await assert.rejects(run({ ...action, value: "keep" }));
    }
  );
  await check(
    "force-ending source stream clears matching lease and signals",
    async () => {
      await run({
        type: "stream.forceEnd",
        id: "1",
        note: "Terminate synthetic source broadcast",
      });
      assert.equal(
        (
          await owner.query(
            `SELECT status FROM circles_app.streams WHERE id=1 LIMIT 1`
          )
        ).rows[0].status,
        "ended"
      );
      assert.equal(
        (
          await owner.query(
            `SELECT count(*)::int AS n FROM circles_app."liveSignals" WHERE "streamId"=1 LIMIT 1`
          )
        ).rows[0].n,
        0
      );
      assert.equal(
        (
          await owner.query(
            `SELECT "streamId" FROM circles_app."activeHostLeases" WHERE "hostId"=2 LIMIT 1`
          )
        ).rows[0].streamId,
        null
      );
    }
  );
  await check(
    "force-end converges with mobile-equivalent lease-first heartbeat",
    async () => {
      await owner.query(
        `UPDATE circles_app.streams SET status='live',"endedAt"=NULL,"readyAt"=now() WHERE id=1`
      );
      await owner.query(
        `UPDATE circles_app."activeHostLeases" SET "streamId"=1,"lastHeartbeatAt"=now() WHERE "hostId"=2`
      );
      const heartbeat = await owner.connect();
      const stopper = await runtime.connect();
      try {
        await heartbeat.query("BEGIN");
        await heartbeat.query(
          "SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='5s'"
        );
        await heartbeat.query(
          `SELECT "hostId" FROM circles_app."activeHostLeases" WHERE "hostId"=2 FOR UPDATE`
        );
        await stopper.query("BEGIN");
        await stopper.query(
          "SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='5s'"
        );
        const stopperPid = Number(
          (await stopper.query("SELECT pg_backend_pid() AS pid")).rows[0].pid
        );
        const pendingEnd = stopper.query(
          `SELECT circles_admin.native_stream_force_end($1::uuid,$2,$3,$4::uuid,$5,$6,1)`,
          [
            actor.operatorId,
            actor.openId,
            actor.sessionFingerprint,
            randomUUID(),
            "f".repeat(64),
            "Concurrent native lifecycle rehearsal",
          ]
        );
        const waitDeadline = Date.now() + 1500;
        let blockedOnLease = false;
        while (Date.now() < waitDeadline) {
          blockedOnLease =
            Number(
              (
                await owner.query(
                  "SELECT cardinality(pg_blocking_pids($1)) AS n",
                  [stopperPid]
                )
              ).rows[0].n
            ) > 0;
          if (blockedOnLease) break;
          await new Promise(resolve => setTimeout(resolve, 10));
        }
        assert(
          blockedOnLease,
          "Native force-end must be waiting for the mobile lease before heartbeat proceeds"
        );
        const pendingHeartbeat = heartbeat
          .query(`SELECT id FROM circles_app.streams WHERE id=1 FOR UPDATE`)
          .then(async () => {
            await heartbeat.query(
              `UPDATE circles_app."activeHostLeases" SET "lastHeartbeatAt"=now() WHERE "hostId"=2 AND "streamId"=1`
            );
            await heartbeat.query("COMMIT");
          });
        await Promise.all([pendingEnd, pendingHeartbeat]);
        await stopper.query("COMMIT");
        assert.equal(
          (
            await owner.query(
              `SELECT status FROM circles_app.streams WHERE id=1`
            )
          ).rows[0].status,
          "ended"
        );
        assert.equal(
          (
            await owner.query(
              `SELECT "streamId" FROM circles_app."activeHostLeases" WHERE "hostId"=2`
            )
          ).rows[0].streamId,
          null
        );
        assert.equal(
          Number(
            (
              await owner.query(
                `SELECT count(*) AS n FROM circles_app."liveSignals" WHERE "streamId"=1`
              )
            ).rows[0].n
          ),
          0
        );
      } finally {
        await heartbeat.query("ROLLBACK").catch(() => {});
        await stopper.query("ROLLBACK").catch(() => {});
        heartbeat.release();
        stopper.release();
      }
    }
  );
  await check("revoked durable session rejects native writes", async () => {
    await owner.query(
      `UPDATE circles_admin.sessions SET revoked_at=now() WHERE fingerprint=$1`,
      [moderator.sessionFingerprint]
    );
    await assert.rejects(
      run(
        {
          type: "circle.home",
          circleId: "10",
          value: { welcomeMessage: "Unsafe", rules: [] },
          note: "Revoked session attempt fixture",
        },
        randomUUID(),
        moderator
      )
    );
  });
  console.log(
    `Completed ${passed} native source-parity PostgreSQL checks; only isolated synthetic data used.`
  );
} finally {
  await runtime.end();
  await owner.end();
}
