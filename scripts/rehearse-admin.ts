// Author: Grok
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import type { AdminAction } from "../shared/admin";
import {
  AdminServiceError,
  executeAdminAction,
  loadAdminSnapshot,
} from "../server/admin/service";
import { sourceParityStatus } from "../server/admin/parity-service";
import {
  createDurableAdminSession,
  findDurableAdminSession,
  fingerprintSessionId,
  markOperatorActive,
  revokeDurableAdminSessions,
} from "../server/admin/store";
import type { AdminIdentity } from "../server/admin/types";

const socket = process.env.REHEARSAL_SOCKET;
if (!socket?.startsWith("/tmp/circles-admin-rehearsal."))
  throw new Error("Only an isolated rehearsal Unix socket is accepted.");
const appId = process.env.CIRCLES_ADMIN_APP_ID;
if (process.env.REHEARSE_APP_BOUND_NATIVE !== "1" || !appId) {
  throw new Error(
    "The current admin rehearsal requires the app-bound PostgreSQL 17 fixture."
  );
}
const owner = new Pool({
  host: socket,
  port: 55439,
  database: "postgres",
  user: "postgres",
  max: 1,
});
const runtime = new Pool({
  host: socket,
  port: 55439,
  database: "postgres",
  user: "circles_admin_runtime",
  max: 2,
});
const ownerId = randomUUID();
const analystId = randomUUID();
const snapshotFingerprint = fingerprintSessionId(randomUUID());
let passed = 0;
const check = async (label: string, fn: () => Promise<void>) => {
  await fn();
  passed++;
  console.log(`PASS ${label}`);
};
try {
  await owner.query(`INSERT INTO circles_app.users (id,"openId",name,email,role) VALUES (1,'rehearsal-owner','Rehearsal Owner','owner@example.com','admin'),(2,'rehearsal-member','Rehearsal Member','member@example.com','user'),(3,'rehearsal-analyst','Rehearsal Analyst','analyst@example.com','user');
 INSERT INTO circles_app.profiles ("userId",name,handle,bio,avatar) VALUES (1,'Owner','owner','Owner fixture',''),(2,'Member','member','Member fixture',''),(3,'Analyst','analyst','Analyst fixture','');
 INSERT INTO circles_app.circles (id,"ownerId",name,description,category,privacy) VALUES (1,2,'Public fixture','Fixture only','Outdoors','public'),(2,2,'Private fixture','Fixture only','Books','private');
 INSERT INTO circles_app.memberships ("circleId","userId",role) VALUES (1,2,'owner'),(2,2,'owner'),(1,1,'moderator');
 INSERT INTO circles_app.posts (id,"authorId","circleId",text,"mediaType") VALUES (1,2,1,'Public fixture post','text'),(2,2,2,'Private fixture post','text');
 INSERT INTO circles_app.reports (id,"postId","reporterId",reason) VALUES (1,1,3,'Synthetic moderation report');
 INSERT INTO circles_app.streams (id,"hostId",title,"circleId",status,"readyAt") VALUES (1,2,'Fixture broadcast',1,'live',now());`);
  await owner.query(
    `INSERT INTO circles_admin.operators (id,name,email,open_id,role) VALUES ($1,'Rehearsal Owner','owner@example.com','rehearsal-owner','owner'),($2,'Rehearsal Analyst','analyst@example.com','rehearsal-analyst','analyst')`,
    [ownerId, analystId]
  );
  const actor: AdminIdentity = {
    id: "1",
    operatorId: ownerId,
    name: "Rehearsal Owner",
    email: "owner@example.com",
    openId: "rehearsal-owner",
    role: "owner",
    isPlatformAdmin: true,
    sessionFingerprint: snapshotFingerprint,
    expiresAt: new Date(Date.now() + 3600000),
  };
  await createDurableAdminSession(runtime, {
    fingerprint: snapshotFingerprint,
    operatorId: ownerId,
    appId,
    expiresAt: actor.expiresAt,
  });
  const analyst: AdminIdentity = {
    id: "3",
    operatorId: analystId,
    name: "Rehearsal Analyst",
    email: "analyst@example.com",
    openId: "rehearsal-analyst",
    role: "analyst",
    isPlatformAdmin: false,
    sessionFingerprint: fingerprintSessionId(randomUUID()),
    expiresAt: new Date(Date.now() + 3600000),
  };
  await createDurableAdminSession(runtime, {
    fingerprint: analyst.sessionFingerprint,
    operatorId: analystId,
    appId,
    expiresAt: analyst.expiresAt,
  });
  await check(
    "snapshot fixture owns an exact-app durable fingerprint",
    async () => {
      const current = await owner.query(
        `SELECT fingerprint,app_id FROM circles_admin.sessions
         WHERE fingerprint=$1 AND operator_id=$2::uuid LIMIT 1`,
        [snapshotFingerprint, ownerId]
      );
      assert.deepEqual(current.rows[0], {
        fingerprint: snapshotFingerprint,
        app_id: appId,
      });
    }
  );
  await check("actual schema readiness", async () => {
    assert.equal((await sourceParityStatus(runtime, actor)).ready, true);
  });
  await check(
    "admin-local snapshot has no source rows or global analytics",
    async () => {
      for (const current of [actor, analyst]) {
        const snapshot = await loadAdminSnapshot(runtime, current);
        assert.equal(snapshot.users.length, 0);
        assert.equal(snapshot.circles.length, 0);
        assert.equal(snapshot.posts.length, 0);
        assert.equal(snapshot.reports.length, 0);
        assert.equal(snapshot.streams.length, 0);
        assert.equal(snapshot.analytics.length, 0);
        assert.equal(snapshot.totals, null);
        assert.equal(snapshot.source?.projection, "private-projection");
        assert.equal(snapshot.source?.readReady, false);
        assert.equal(snapshot.source?.writesReady, false);
      }
    }
  );
  await check("owner login metadata update allowed", async () => {
    await markOperatorActive(runtime, ownerId);
  });
  await check("owner sensitive fields protected", async () => {
    await assert.rejects(
      runtime.query(
        `UPDATE circles_admin.operators SET name='Tampered' WHERE id=$1`,
        [ownerId]
      )
    );
  });
  await check(
    "source data is read only and messages inaccessible",
    async () => {
      await assert.rejects(
        runtime.query(`UPDATE circles_app.users SET name='Tampered' WHERE id=2`)
      );
      await assert.rejects(runtime.query("SELECT * FROM circles_app.messages"));
    }
  );
  const settings = (await loadAdminSnapshot(runtime, actor)).settings;
  await check("settings transaction and idempotent replay", async () => {
    const id = randomUUID();
    const action = {
      type: "settings.update" as const,
      value: { ...settings, appName: "Rehearsal Circles" },
      note: "Isolated configuration verification",
    };
    const first = await executeAdminAction(runtime, actor, action, id, false);
    const replay = await executeAdminAction(runtime, actor, action, id, false);
    assert.equal(first.idempotent, false);
    assert.equal(replay.idempotent, true);
    assert.equal(
      (await runtime.query("SELECT count(*) FROM circles_admin.audit")).rows[0]
        .count,
      "1"
    );
  });
  await check(
    "AUD-11: concurrent identical settings deliveries create one audit and one replay",
    async () => {
      const id = randomUUID();
      const action = {
        type: "settings.update" as const,
        value: { ...settings, appName: "Concurrent identical settings" },
        note: "Synthetic concurrent delivery",
      };
      const outcomes = await Promise.all([
        executeAdminAction(runtime, actor, action, id, false),
        executeAdminAction(runtime, actor, action, id, false),
      ]);
      assert.deepEqual(outcomes.map(result => result.idempotent).sort(), [
        false,
        true,
      ]);
      const audits = await runtime.query(
        "SELECT request_digest FROM circles_admin.audit WHERE actor_operator_id=$1::uuid AND request_id=$2::uuid LIMIT 2",
        [ownerId, id]
      );
      assert.equal(audits.rows.length, 1);
      assert.match(audits.rows[0].request_digest, /^[a-f0-9]{64}$/);
    }
  );
  await check(
    "AUD-11: concurrent mismatched settings reuse refuses the loser and preserves the winner",
    async () => {
      const id = randomUUID();
      const first = {
        type: "settings.update" as const,
        value: { ...settings, appName: "Concurrent first payload" },
        note: "Synthetic first delivery",
      };
      const second = {
        ...first,
        value: { ...settings, appName: "Concurrent second payload" },
        note: "Synthetic second delivery",
      };
      const outcomes = await Promise.allSettled([
        executeAdminAction(runtime, actor, first, id, false),
        executeAdminAction(runtime, actor, second, id, false),
      ]);
      assert.equal(
        outcomes.filter(result => result.status === "fulfilled").length,
        1
      );
      const refused = outcomes.find(
        (result): result is PromiseRejectedResult =>
          result.status === "rejected"
      );
      assert(refused?.reason instanceof AdminServiceError);
      assert.equal(refused.reason.status, 409);
      const winner = outcomes[0]?.status === "fulfilled" ? first : second;
      assert.equal(
        (await loadAdminSnapshot(runtime, actor)).settings.appName,
        winner.value.appName
      );
      assert.equal(
        (
          await runtime.query(
            "SELECT count(*)::int AS total FROM circles_admin.audit WHERE actor_operator_id=$1::uuid AND request_id=$2::uuid",
            [ownerId, id]
          )
        ).rows[0]?.total,
        1
      );
    }
  );
  await check("audit immutable grants and trigger", async () => {
    await assert.rejects(
      runtime.query(`UPDATE circles_admin.audit SET note='Tampered'`)
    );
    await assert.rejects(owner.query(`DELETE FROM circles_admin.audit`));
  });
  await check(
    "retired desired-state requests write no source, overlay or audit",
    async () => {
      const beforeAudit = (
        await runtime.query("SELECT count(*) FROM circles_admin.audit")
      ).rows[0].count;
      const beforeOverlay = (
        await runtime.query("SELECT count(*) FROM circles_admin.entity_state")
      ).rows[0].count;
      const retired: AdminAction[] = [
        {
          type: "user.status",
          id: "2",
          value: "suspended",
          note: "Fixture retirement",
        },
        {
          type: "user.verify",
          id: "2",
          value: true,
          note: "Fixture retirement",
        },
        {
          type: "circle.status",
          id: "1",
          value: "paused",
          note: "Fixture retirement",
        },
        {
          type: "post.status",
          id: "1",
          value: "removed",
          note: "Fixture retirement",
        },
      ];
      for (const action of retired) {
        await assert.rejects(
          executeAdminAction(runtime, actor, action, randomUUID(), true),
          error => error instanceof AdminServiceError && error.status === 410
        );
      }
      assert.equal(
        (await runtime.query("SELECT count(*) FROM circles_admin.audit"))
          .rows[0].count,
        beforeAudit
      );
      assert.equal(
        (await runtime.query("SELECT count(*) FROM circles_admin.entity_state"))
          .rows[0].count,
        beforeOverlay
      );
      assert.equal(
        (await owner.query("SELECT count(*) FROM circles_app.posts")).rows[0]
          .count,
        "2"
      );
      assert.equal(
        (await owner.query("SELECT name FROM circles_app.users WHERE id=2"))
          .rows[0].name,
        "Rehearsal Member"
      );
    }
  );
  await check("durable session revocation", async () => {
    const fingerprint = fingerprintSessionId(randomUUID());
    await createDurableAdminSession(runtime, {
      fingerprint,
      operatorId: ownerId,
      appId,
      expiresAt: new Date(Date.now() + 3600000),
    });
    const input = {
      fingerprint,
      openId: "rehearsal-owner",
      appId,
      now: new Date(),
    };
    assert(await findDurableAdminSession(runtime, input));
    await revokeDurableAdminSessions(runtime, [fingerprint]);
    assert.equal(await findDurableAdminSession(runtime, input), null);
  });
  await check(
    "retired live mutations fail closed even before activation",
    async () => {
      await assert.rejects(
        executeAdminAction(
          runtime,
          actor,
          {
            type: "user.status",
            id: "2",
            value: "suspended",
            note: "Unactivated request rejected",
          },
          randomUUID(),
          false
        ),
        error => error instanceof AdminServiceError && error.status === 410
      );
    }
  );
  await check(
    "legacy report overlays are retired without source/audit/review writes",
    async () => {
      const beforeAudit = (
        await runtime.query("SELECT count(*) FROM circles_admin.audit")
      ).rows[0].count;
      const beforeReviews = (
        await runtime.query("SELECT count(*) FROM circles_admin.report_reviews")
      ).rows[0].count;
      for (const value of ["reviewing", "resolved", "dismissed"] as const) {
        await assert.rejects(
          executeAdminAction(
            runtime,
            actor,
            {
              type: "report.resolve",
              id: "1",
              value,
              note: "Retired report cannot write",
            },
            randomUUID(),
            true
          ),
          error => error instanceof AdminServiceError && error.status === 410
        );
      }
      assert.equal(
        (await runtime.query("SELECT count(*) FROM circles_admin.audit"))
          .rows[0].count,
        beforeAudit
      );
      assert.equal(
        (
          await runtime.query(
            "SELECT count(*) FROM circles_admin.report_reviews"
          )
        ).rows[0].count,
        beforeReviews
      );
    }
  );
  await check(
    "legacy stream ending is rejected without audit or overlay state",
    async () => {
      const beforeAudit = (
        await runtime.query("SELECT count(*) FROM circles_admin.audit")
      ).rows[0].count;
      await assert.rejects(
        executeAdminAction(
          runtime,
          actor,
          { type: "stream.end", id: "1", note: "Isolated broadcast review" },
          randomUUID(),
          true
        ),
        /Legacy stream ending is unavailable/
      );
      assert.equal(
        (await runtime.query("SELECT count(*) FROM circles_admin.audit"))
          .rows[0].count,
        beforeAudit
      );
      assert.equal(
        (
          await runtime.query(
            "SELECT count(*) FROM circles_admin.entity_state WHERE entity_kind='stream' AND entity_id='1'"
          )
        ).rows[0].count,
        "0"
      );
      assert.equal(
        (await owner.query("SELECT status FROM circles_app.streams WHERE id=1"))
          .rows[0].status,
        "live"
      );
    }
  );
  console.log(
    `Completed ${passed} real-PostgreSQL rehearsal checks; no production connection or data used.`
  );
} finally {
  await runtime.end();
  await owner.end();
}
