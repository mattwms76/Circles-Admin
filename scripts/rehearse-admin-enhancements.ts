// Author: Grok
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { loadAuditExport } from "../server/admin/audit-export";
import {
  loadSessionPosture,
  revokeOtherSessions,
} from "../server/admin/session-controls";
import {
  createDurableAdminSession,
  fingerprintSessionId,
} from "../server/admin/store";
import type {
  AdminIdentity,
  AdminTransactionalPool,
} from "../server/admin/types";

const socket = process.env.REHEARSAL_SOCKET;
if (!socket?.startsWith("/tmp/circles-admin-rehearsal."))
  throw new Error("Only a disposable Unix-socket fixture is accepted");
const appId = process.env.CIRCLES_ADMIN_APP_ID ?? "";
if (process.env.REHEARSE_APP_BOUND_NATIVE !== "1" || !appId) {
  throw new Error(
    "The enhancement rehearsal requires the app-bound PostgreSQL 17 fixture."
  );
}
// Fixed synthetic cursor-encryption secret, only after the disposable-socket guard.
process.env.CIRCLES_ADMIN_SESSION_SECRET =
  "enhancement-rehearsal-secret-no-provider-or-production-access";

const options = {
  host: socket,
  port: 55439,
  database: "postgres",
  max: 2,
  connectionTimeoutMillis: 8000,
  statement_timeout: 8000,
};
const owner = new Pool({ ...options, user: "postgres" });
const runtime = new Pool({ ...options, user: "circles_admin_runtime" });
const authOwner = new Pool({ ...options, user: "supabase_admin", max: 1 });
let passed = 0;
async function check(label: string, work: () => Promise<void>) {
  await work();
  passed++;
  console.log(`PASS ${label}`);
}
const expiresAt = new Date(Date.now() + 3600000);
const authUserId = randomUUID();
const providerSessionId = randomUUID();
async function actorFor(
  role: "admin" | "moderator" | "analyst"
): Promise<AdminIdentity> {
  const operatorId = randomUUID();
  const openId = `enh-${role}-${randomUUID()}`;
  const source = await owner.query(
    `INSERT INTO circles_app.users("openId",name,role) VALUES($1,$2,'user') RETURNING id`,
    [openId, `Synthetic ${role}`]
  );
  await owner.query(
    `INSERT INTO circles_admin.operators(id,name,email,open_id,role) VALUES($1,$2,$3,$4,$5)`,
    [operatorId, `Synthetic ${role}`, `${role}@example.invalid`, openId, role]
  );
  const sessionFingerprint = fingerprintSessionId(randomUUID());
  await createDurableAdminSession(runtime, {
    fingerprint: sessionFingerprint,
    operatorId,
    appId,
    expiresAt,
  });
  return {
    id: String(source.rows[0].id),
    operatorId,
    openId,
    name: `Synthetic ${role}`,
    email: `${role}@example.invalid`,
    role,
    isPlatformAdmin: false,
    sessionFingerprint,
    expiresAt,
  };
}
try {
  // Synchronize the source sequence because previous fixtures use explicit IDs.
  await owner.query(
    `SELECT setval(pg_get_serial_sequence('circles_app.users','id'),(SELECT max(id) FROM circles_app.users),true)`
  );
  const admin = await actorFor("admin");
  const moderator = await actorFor("moderator");
  const analyst = await actorFor("analyst");
  const sibling = fingerprintSessionId(randomUUID());
  await createDurableAdminSession(runtime, {
    fingerprint: sibling,
    operatorId: admin.operatorId,
    appId,
    expiresAt,
  });
  await owner.query(
    `INSERT INTO circles_admin.audit(id,actor_operator_id,actor_name,actor_role,request_id,action,target_kind,target_id,note,created_at)
    SELECT md5('enh-audit-'||g)::uuid,$1,'Synthetic admin','admin',md5('enh-request-'||g)::uuid,'fixture.review','post',g::text,'=SUM(A1:A2)',TIMESTAMPTZ '2026-01-01 00:00:00+00'+g*INTERVAL '1 microsecond' FROM generate_series(1,235) g`,
    [admin.operatorId]
  );
  const request = {
    start: "2026-01-01T00:00:00.000Z",
    end: "2026-01-02T00:00:00.000Z",
    action: "fixture.review",
    cap: 150,
  };
  await check(
    "bounded stable-cursor audit export enforces total cap and appends immutable outcomes",
    async () => {
      const first = await loadAuditExport(runtime, admin, request);
      assert.equal(first.entries.length, 100);
      assert(first.nextCursor);
      const second = await loadAuditExport(runtime, admin, {
        ...request,
        cursor: first.nextCursor,
      });
      assert.equal(second.entries.length, 50);
      assert.equal(second.nextCursor, null);
      assert.equal(second.truncated, true);
      assert.equal(
        new Set([...first.entries, ...second.entries].map(row => row.id)).size,
        150
      );
      const rows = await owner.query(
        `SELECT count(*)::int AS count FROM circles_admin.audit WHERE actor_operator_id=$1 AND action='audit.export'`,
        [admin.operatorId]
      );
      assert.equal(rows.rows[0].count, 2);
      await assert.rejects(
        loadAuditExport(runtime, admin, {
          ...request,
          cap: 1000,
          cursor: first.nextCursor,
        }),
        error => (error as { status: number }).status === 400
      );
    }
  );
  await check(
    "moderator and analyst cannot export raw audit or access team posture",
    async () => {
      for (const actor of [moderator, analyst]) {
        await assert.rejects(
          loadAuditExport(runtime, actor, request),
          error => (error as { status: number }).status === 403
        );
        await assert.rejects(
          loadSessionPosture(runtime, actor, { team: "1" }),
          error => (error as { status: number }).status === 403
        );
      }
      const posture = await loadSessionPosture(runtime, admin, { team: "1" });
      assert(posture.team);
      assert(!JSON.stringify(posture).includes(admin.sessionFingerprint));
      assert(!JSON.stringify(posture).includes("operatorId"));
    }
  );
  await check(
    "actual team cursor is confidential, stable and bound to the current durable session",
    async () => {
      const ids = Array.from({ length: 110 }, () => randomUUID());
      const openIds = ids.map(id => `posture-${id}`);
      await owner.query(
        `INSERT INTO circles_app.users ("openId",name,role) SELECT value,'Synthetic posture operator','user' FROM unnest($1::text[]) value`,
        [openIds]
      );
      await owner.query(
        `INSERT INTO circles_admin.operators(id,name,email,open_id,role) SELECT id,'Synthetic posture operator',open_id||'@example.invalid',open_id,'analyst' FROM unnest($1::uuid[],$2::text[]) AS entry(id,open_id)`,
        [ids, openIds]
      );
      const first = await loadSessionPosture(runtime, admin, { team: "1" });
      assert.equal(first.team?.operators.length, 100);
      const cursor = first.team?.nextCursor;
      assert(cursor);
      const raw = Buffer.from(cursor, "base64url").toString("utf8");
      for (const id of ids) assert(!raw.includes(id));
      const next = await loadSessionPosture(runtime, admin, {
        team: "1",
        cursor,
      });
      assert(
        next.team &&
          next.team.operators.length > 0 &&
          next.team.operators.length <= 100
      );
      const bytes = Buffer.from(cursor, "base64url");
      bytes[bytes.length - 1] ^= 1;
      await assert.rejects(
        loadSessionPosture(runtime, admin, {
          team: "1",
          cursor: bytes.toString("base64url"),
        }),
        error => (error as { status: number }).status === 400
      );
      await assert.rejects(
        loadSessionPosture(
          runtime,
          { ...admin, sessionFingerprint: sibling },
          { team: "1", cursor }
        ),
        error => (error as { status: number }).status === 400
      );
    }
  );
  await check(
    "audit failure rolls back sibling session revocation atomically",
    async () => {
      const failPool: AdminTransactionalPool = {
        query: runtime.query.bind(runtime),
        connect: async () => {
          const client = await runtime.connect();
          return {
            query: async (sql, values) => {
              if (sql.includes("INSERT INTO circles_admin.audit"))
                throw new Error("Synthetic audit unavailable");
              return client.query(sql, values as unknown[]);
            },
            release: () => client.release(),
          };
        },
      };
      await assert.rejects(
        revokeOtherSessions(failPool, admin),
        /Synthetic audit unavailable/
      );
      const state = await owner.query(
        `SELECT revoked_at FROM circles_admin.sessions WHERE fingerprint=$1 LIMIT 1`,
        [sibling]
      );
      assert.equal(state.rows[0].revoked_at, null);
    }
  );
  await check(
    "self-only revoke others retains current and foreign sessions",
    async () => {
      const result = await revokeOtherSessions(runtime, admin);
      assert.equal(result.revokedSessionCount, 1);
      assert.equal(result.currentSessionPreserved, true);
      const current = await loadSessionPosture(runtime, admin);
      assert.equal(current.self.otherActiveSessionCount, 0);
      await loadSessionPosture(runtime, moderator);
    }
  );
  await check(
    "provider-bound sibling revocation preserves immutable binding and provider-link loss fails closed",
    async () => {
      const bound = fingerprintSessionId(randomUUID());
      const foreign = fingerprintSessionId(randomUUID());
      await authOwner.query(`INSERT INTO auth.users(id) VALUES($1)`, [
        authUserId,
      ]);
      await authOwner.query(
        `INSERT INTO auth.sessions(id,user_id,aal,not_after) VALUES($1,$2,'aal2',$3)`,
        [providerSessionId, authUserId, expiresAt]
      );
      await owner.query(
        `INSERT INTO circles_admin.auth_subjects(auth_user_id,operator_id) VALUES($1,$2)`,
        [authUserId, admin.operatorId]
      );
      for (const fp of [bound, foreign]) {
        await createDurableAdminSession(runtime, {
          fingerprint: fp,
          operatorId: admin.operatorId,
          appId,
          expiresAt,
        });
        await runtime.query(
          `SELECT circles_admin.bind_supabase_session($1,$2::uuid,$3::uuid,$4::timestamptz)`,
          [fp, authUserId, providerSessionId, expiresAt]
        );
      }
      const boundActor = { ...admin, sessionFingerprint: bound };
      const outcome = await revokeOtherSessions(runtime, boundActor);
      assert.equal(outcome.revokedSessionCount, 2);
      await loadSessionPosture(runtime, boundActor);
      const binding = await owner.query(
        `SELECT count(*)::int AS count FROM circles_admin.supabase_sessions WHERE fingerprint = ANY($1::text[])`,
        [[bound, foreign]]
      );
      assert.equal(binding.rows[0].count, 2);
      await owner.query(
        `UPDATE circles_admin.auth_subjects SET status='revoked' WHERE auth_user_id=$1`,
        [authUserId]
      );
      await assert.rejects(
        loadSessionPosture(runtime, boundActor),
        error => (error as { status: number }).status === 403
      );
      await assert.rejects(
        revokeOtherSessions(runtime, boundActor),
        error => (error as { status: number }).status === 403
      );
    }
  );
  console.log(
    `Completed ${passed} actual PostgreSQL export/session enhancement checks; fixture connections only.`
  );
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await Promise.allSettled([owner.end(), runtime.end(), authOwner.end()]);
}
