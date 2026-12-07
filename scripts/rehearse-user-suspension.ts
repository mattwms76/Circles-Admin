// Author: Grok
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { executeNativeAction } from "../server/admin/parity-service";
import { AdminServiceError } from "../server/admin/service";
import {
  createDurableAdminSession,
  fingerprintSessionId,
} from "../server/admin/store";
import type { AdminIdentity } from "../server/admin/types";

const socket = process.env.REHEARSAL_SOCKET;
if (!socket?.startsWith("/tmp/circles-admin-rehearsal.")) {
  throw new Error("Only a disposable suspension rehearsal socket is accepted.");
}
const APP_ID = "circles-admin-rehearsal";
const options = {
  host: socket,
  port: 55439,
  database: "postgres",
  connectionTimeoutMillis: 8_000,
};
const owner = new Pool({ ...options, user: "postgres", max: 2 });
const runtime = new Pool({ ...options, user: "circles_admin_runtime", max: 4 });

const base = 800_000_000 + Math.floor(Math.random() * 10_000_000);
const platformAdminUserId = base + 1;
const notPlatformAdminUserId = base + 2;
const memberUserId = base + 3;
const adminTargetUserId = base + 4;
const unknownUserId = base + 999;
const platformOpenId = `suspend-owner-${randomUUID()}`;
const notPlatformOpenId = `suspend-ops-${randomUUID()}`;
const operatorOwnerId = randomUUID();
const operatorNotPlatformId = randomUUID();
const sessionOwner = fingerprintSessionId(randomUUID());
const sessionNotPlatform = fingerprintSessionId(randomUUID());
const streamId = base + 50;
let passed = 0;

async function check(label: string, work: () => Promise<void>): Promise<void> {
  await work();
  passed++;
  console.log(`PASS ${label}`);
}

async function expectStatus(work: () => Promise<unknown>, status: number) {
  await assert.rejects(
    work,
    error => error instanceof AdminServiceError && error.status === status
  );
}

function actorFor(
  operatorId: string,
  openId: string,
  fingerprint: string,
  role: AdminIdentity["role"]
): AdminIdentity {
  return {
    id: operatorId,
    operatorId,
    name: `Rehearsal ${role}`,
    email: `${openId}@example.test`,
    role,
    openId,
    isPlatformAdmin: role === "owner",
    sessionFingerprint: fingerprint,
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  };
}

const owned = owner;
const ownerActor = () =>
  actorFor(operatorOwnerId, platformOpenId, sessionOwner, "owner");
const notPlatformActor = () =>
  actorFor(
    operatorNotPlatformId,
    notPlatformOpenId,
    sessionNotPlatform,
    "admin"
  );

function suspend(userId: number, note = "spam ring confirmed") {
  return { type: "user.suspend" as const, userId: String(userId), note };
}
function unsuspend(userId: number, note = "reviewed and cleared") {
  return { type: "user.unsuspend" as const, userId: String(userId), note };
}

// BLOCKED until the sealed executor bundle is approved. The installer only
// accepts executor-owned routines it already lists (004, "unexpected executor-
// owned callable helper"). Migration 0011 is therefore not installed here, and
// this rehearsal fails at the first suspend call rather than pass on a weaker
// owner. See the pull request for the decision.
try {
  await owned.query("SET statement_timeout = '8s'");
  await runtime.query("SET statement_timeout = '8s'");

  // Fixture: source users (the platform admin, a moderator-role operator's
  // source user, a member, an admin account), operators bound to those users by
  // open_id, a live stream with a signal and a host lease, and an open report.
  await owned.query(
    `INSERT INTO circles_app.users (id, "openId", name, role) VALUES
       ($1, $2, 'Platform admin', 'admin'),
       ($3, $4, 'Non-platform operator', 'user'),
       ($5, $6, 'Member', 'user'),
       ($7, $8, 'Admin target', 'admin')`,
    [
      platformAdminUserId,
      platformOpenId,
      notPlatformAdminUserId,
      notPlatformOpenId,
      memberUserId,
      `member-${randomUUID()}`,
      adminTargetUserId,
      `admin-target-${randomUUID()}`,
    ]
  );
  await owned.query(
    `INSERT INTO circles_admin.operators (id, name, email, open_id, role) VALUES
       ($1::uuid, 'Rehearsal owner', $2, $3, 'owner'),
       ($4::uuid, 'Rehearsal ops', $5, $6, 'admin')`,
    [
      operatorOwnerId,
      `${platformOpenId}@example.test`,
      platformOpenId,
      operatorNotPlatformId,
      `${notPlatformOpenId}@example.test`,
      notPlatformOpenId,
    ]
  );
  for (const [fingerprint, operatorId] of [
    [sessionOwner, operatorOwnerId],
    [sessionNotPlatform, operatorNotPlatformId],
  ] as const) {
    await createDurableAdminSession(runtime, {
      fingerprint,
      operatorId,
      appId: APP_ID,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    });
  }
  await owned.query(
    `INSERT INTO circles_app.streams (id, "hostId", title, status) VALUES ($1, $2, 'Live now', 'live')`,
    [streamId, memberUserId]
  );
  await owned.query(
    `INSERT INTO circles_app."liveSignals" ("streamId", "fromId", kind, payload) VALUES ($1, $2, 'offer', 'x')`,
    [streamId, memberUserId]
  );
  await owned.query(
    `INSERT INTO circles_app."activeHostLeases" ("hostId", "streamId", "lastHeartbeatAt") VALUES ($1, $2, now())`,
    [memberUserId, streamId]
  );
  const reportId = (
    await owned.query(
      `INSERT INTO circles_app."safetyReports" ("targetType", "targetId", "subjectUserId", reason)
       VALUES ('user', $1, $1, 'harassment') RETURNING id`,
      [memberUserId]
    )
  ).rows[0].id as number;

  await check(
    "platform admin suspends a member: all side effects land together",
    async () => {
      const requestId = randomUUID();
      const result = await executeNativeAction(
        runtime,
        ownerActor(),
        suspend(memberUserId),
        requestId
      );
      assert.equal(result.action, "user.suspend");
      const suspension = await owned.query(
        `SELECT reason, "suspendedBy" FROM circles_app."accountSuspensions" WHERE "userId" = $1`,
        [memberUserId]
      );
      assert.equal(suspension.rows[0]?.reason, "spam ring confirmed");
      assert.equal(suspension.rows[0]?.suspendedBy, platformAdminUserId);
      const stream = await owned.query(
        `SELECT status, "endedAt" FROM circles_app.streams WHERE id = $1`,
        [streamId]
      );
      assert.equal(stream.rows[0]?.status, "ended");
      assert.notEqual(stream.rows[0]?.endedAt, null);
      const signals = await owned.query(
        `SELECT count(*)::int AS total FROM circles_app."liveSignals" WHERE "streamId" = $1`,
        [streamId]
      );
      assert.equal(signals.rows[0]?.total, 0);
      const lease = await owned.query(
        `SELECT "streamId" FROM circles_app."activeHostLeases" WHERE "hostId" = $1`,
        [memberUserId]
      );
      assert.equal(lease.rows[0]?.streamId, null);
      const report = await owned.query(
        `SELECT status, "reviewedBy", "resolutionNote" FROM circles_app."safetyReports" WHERE id = $1`,
        [reportId]
      );
      assert.equal(report.rows[0]?.status, "actioned");
      assert.equal(report.rows[0]?.reviewedBy, platformAdminUserId);
      assert.equal(report.rows[0]?.resolutionNote, "spam ring confirmed");
      const audit = await owned.query(
        `SELECT action, target_kind, target_id FROM circles_admin.audit
        WHERE actor_operator_id = $1::uuid AND request_id = $2::uuid`,
        [operatorOwnerId, requestId]
      );
      assert.deepEqual(audit.rows[0], {
        action: "user.suspend",
        target_kind: "user",
        target_id: String(memberUserId),
      });
    }
  );

  await check(
    "the directory flag reads suspended through the installed routine",
    async () => {
      const row = await runtime.query(
        `SELECT circles_admin.native_user_suspended($1::int) AS suspended`,
        [memberUserId]
      );
      assert.equal(row.rows[0]?.suspended, true);
      const notSuspended = await runtime.query(
        `SELECT circles_admin.native_user_suspended($1::int) AS suspended`,
        [platformAdminUserId]
      );
      assert.equal(notSuspended.rows[0]?.suspended, false);
    }
  );

  await check(
    "a replay of the same request is idempotent and writes nothing new",
    async () => {
      const requestId = randomUUID();
      await executeNativeAction(
        runtime,
        ownerActor(),
        suspend(memberUserId, "second note"),
        requestId
      );
      const replay = await executeNativeAction(
        runtime,
        ownerActor(),
        suspend(memberUserId, "second note"),
        requestId
      );
      assert.equal(replay.idempotent, true);
    }
  );

  await check("nobody suspends their own account", async () => {
    await expectStatus(
      () =>
        executeNativeAction(
          runtime,
          ownerActor(),
          suspend(platformAdminUserId),
          randomUUID()
        ),
      403
    );
  });

  await check(
    "an admin account cannot be suspended until demoted",
    async () => {
      await expectStatus(
        () =>
          executeNativeAction(
            runtime,
            ownerActor(),
            suspend(adminTargetUserId),
            randomUUID()
          ),
        403
      );
      const row = await owned.query(
        `SELECT count(*)::int AS total FROM circles_app."accountSuspensions" WHERE "userId" = $1`,
        [adminTargetUserId]
      );
      assert.equal(row.rows[0]?.total, 0);
    }
  );

  await check(
    "an operator whose source account is not a platform admin is refused in the database",
    async () => {
      await expectStatus(
        () =>
          executeNativeAction(
            runtime,
            notPlatformActor(),
            suspend(memberUserId),
            randomUUID()
          ),
        403
      );
    }
  );

  await check(
    "a missing account is reported as not found, not created",
    async () => {
      await expectStatus(
        () =>
          executeNativeAction(
            runtime,
            ownerActor(),
            suspend(unknownUserId),
            randomUUID()
          ),
        404
      );
    }
  );

  await check(
    "platform admin lifts the suspension and the flag clears",
    async () => {
      await executeNativeAction(
        runtime,
        ownerActor(),
        unsuspend(memberUserId),
        randomUUID()
      );
      const row = await owned.query(
        `SELECT count(*)::int AS total FROM circles_app."accountSuspensions" WHERE "userId" = $1`,
        [memberUserId]
      );
      assert.equal(row.rows[0]?.total, 0);
      const flag = await runtime.query(
        `SELECT circles_admin.native_user_suspended($1::int) AS suspended`,
        [memberUserId]
      );
      assert.equal(flag.rows[0]?.suspended, false);
    }
  );

  await check(
    "the runtime role cannot read the app's suspension table directly",
    async () => {
      await assert.rejects(
        () =>
          runtime.query(
            `SELECT 1 FROM circles_app."accountSuspensions" LIMIT 1`
          ),
        /permission denied/
      );
      await assert.rejects(
        () =>
          runtime.query(`SELECT 1 FROM circles_app."safetyReports" LIMIT 1`),
        /permission denied/
      );
    }
  );

  console.log(`User suspension rehearsal completed: ${passed} checks passed.`);
} catch (error) {
  console.error("User suspension rehearsal failed", error);
  process.exitCode = 1;
} finally {
  await owned
    .query(`DELETE FROM circles_app.users WHERE id = ANY($1::int[])`, [
      [
        platformAdminUserId,
        notPlatformAdminUserId,
        memberUserId,
        adminTargetUserId,
      ],
    ])
    .catch(() => undefined);
  await owned
    .query(`DELETE FROM circles_admin.operators WHERE id = ANY($1::uuid[])`, [
      [operatorOwnerId, operatorNotPlatformId],
    ])
    .catch(() => undefined);
  await Promise.allSettled([owned.end(), runtime.end()]);
}
