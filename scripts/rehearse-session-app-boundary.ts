// Author: Grok
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { Pool } from "pg";
import type { SessionTeamOperatorPosture } from "../shared/enhancements/sessions";
import {
  loadSessionPosture,
  revokeOtherSessions,
} from "../server/admin/session-controls";
import type { AdminIdentity } from "../server/admin/types";

const socket = process.env.REHEARSAL_SOCKET;
if (!socket?.startsWith("/tmp/circles-admin-rehearsal."))
  throw new Error("Only a disposable Unix-socket fixture is accepted");

const APP_ID = "circles-admin-session-boundary-rehearsal";
const FOREIGN_APP_ID = "foreign-session-boundary-rehearsal";
process.env.CIRCLES_ADMIN_APP_ID = APP_ID;
process.env.CIRCLES_ADMIN_SESSION_SECRET =
  "session-app-boundary-rehearsal-secret-no-provider-or-production-access";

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

const CURRENT_FINGERPRINT = createHash("sha256")
  .update(randomUUID())
  .digest("hex");
const OWN_APP_SIBLING_FINGERPRINT = createHash("sha256")
  .update(randomUUID())
  .digest("hex");
const FOREIGN_APP_CURRENT_FINGERPRINT = createHash("sha256")
  .update(randomUUID())
  .digest("hex");
const FOREIGN_APP_ONLY_FINGERPRINT = createHash("sha256")
  .update(randomUUID())
  .digest("hex");
const ACTOR_OPERATOR_ID = randomUUID();
const FOREIGN_ONLY_OPERATOR_ID = randomUUID();
const ZERO_OWN_APP_OPERATOR_ID = randomUUID();
const expiresAt = new Date(Date.now() + 60 * 60 * 1000);

let passed = 0;
async function check(label: string, work: () => Promise<void>) {
  await work();
  passed++;
  console.log(`PASS ${label}`);
}

async function createOperator(input: {
  id: string;
  name: string;
  openId: string;
  role: "admin";
}): Promise<AdminIdentity> {
  const source = await owner.query(
    `INSERT INTO circles_app.users("openId",name,role)
     VALUES ($1,$2,'user')
     RETURNING id`,
    [input.openId, input.name]
  );
  await owner.query(
    `INSERT INTO circles_admin.operators(id,name,email,open_id,role)
     VALUES ($1::uuid,$2,$3,$4,$5)`,
    [
      input.id,
      input.name,
      `${input.openId}@example.invalid`,
      input.openId,
      input.role,
    ]
  );
  return {
    id: String(source.rows[0]?.id),
    operatorId: input.id,
    name: input.name,
    email: `${input.openId}@example.invalid`,
    openId: input.openId,
    role: input.role,
    isPlatformAdmin: false,
    sessionFingerprint: CURRENT_FINGERPRINT,
    expiresAt,
  };
}

async function insertSession(input: {
  fingerprint: string;
  operatorId: string;
  appId: string;
}) {
  await runtime.query(
    `INSERT INTO circles_admin.sessions(fingerprint,operator_id,app_id,expires_at)
     VALUES ($1,$2::uuid,$3,$4)`,
    [input.fingerprint, input.operatorId, input.appId, expiresAt]
  );
}

try {
  await check(
    "forced RLS is enabled on the disposable sessions fixture",
    async () => {
      const result = await owner.query(
        `SELECT c.relrowsecurity AS rls, c.relforcerowsecurity AS force_rls
       FROM pg_catalog.pg_class c
       WHERE c.oid = 'circles_admin.sessions'::regclass`
      );
      assert.deepEqual(result.rows[0], { rls: true, force_rls: true });
    }
  );

  const actor = await createOperator({
    id: ACTOR_OPERATOR_ID,
    name: "Session app-boundary administrator",
    openId: "session-app-boundary-actor",
    role: "admin",
  });
  const foreignOnly = await createOperator({
    id: FOREIGN_ONLY_OPERATOR_ID,
    name: "Session foreign-app-only administrator",
    openId: "session-app-boundary-foreign-only",
    role: "admin",
  });
  const zeroOwnApp = await createOperator({
    id: ZERO_OWN_APP_OPERATOR_ID,
    name: "Session zero-own-app administrator",
    openId: "session-app-boundary-zero-own",
    role: "admin",
  });
  await insertSession({
    fingerprint: CURRENT_FINGERPRINT,
    operatorId: actor.operatorId,
    appId: APP_ID,
  });
  await insertSession({
    fingerprint: OWN_APP_SIBLING_FINGERPRINT,
    operatorId: actor.operatorId,
    appId: APP_ID,
  });
  await insertSession({
    fingerprint: FOREIGN_APP_CURRENT_FINGERPRINT,
    operatorId: actor.operatorId,
    appId: FOREIGN_APP_ID,
  });
  await insertSession({
    fingerprint: FOREIGN_APP_ONLY_FINGERPRINT,
    operatorId: foreignOnly.operatorId,
    appId: FOREIGN_APP_ID,
  });

  await check(
    "runtime RLS posture excludes foreign-app same-operator sessions and retains zero-own-app operators",
    async () => {
      const posture = await loadSessionPosture(runtime, actor, { team: true });
      assert.deepEqual(posture.self, {
        currentSessionExpiresAt: expiresAt.toISOString(),
        otherActiveSessionCount: 1,
        currentSessionPreserved: true,
      });
      assert(!JSON.stringify(posture).includes(CURRENT_FINGERPRINT));
      assert(!JSON.stringify(posture).includes(OWN_APP_SIBLING_FINGERPRINT));
      assert(
        !JSON.stringify(posture).includes(FOREIGN_APP_CURRENT_FINGERPRINT)
      );
      assert(!JSON.stringify(posture).includes(FOREIGN_APP_ONLY_FINGERPRINT));

      const team: SessionTeamOperatorPosture[] = posture.team?.operators ?? [];
      assert(team);
      assert.deepEqual(
        team.find(
          (operator: SessionTeamOperatorPosture) =>
            operator.operatorName === actor.name
        ),
        {
          operatorName: actor.name,
          role: "admin",
          activeSessionCount: 2,
          nextSessionExpiryAt: expiresAt.toISOString(),
        }
      );
      for (const operator of [foreignOnly, zeroOwnApp]) {
        assert.deepEqual(
          team.find(
            (entry: SessionTeamOperatorPosture) =>
              entry.operatorName === operator.name
          ),
          {
            operatorName: operator.name,
            role: "admin",
            activeSessionCount: 0,
            nextSessionExpiryAt: null,
          }
        );
      }
    }
  );

  await check(
    "a foreign-app current fingerprint is denied before an app-local revoke update",
    async () => {
      const foreignActor = {
        ...actor,
        sessionFingerprint: FOREIGN_APP_CURRENT_FINGERPRINT,
      };
      await assert.rejects(
        revokeOtherSessions(runtime, foreignActor),
        error => (error as { status?: number }).status === 403
      );
      const state = await owner.query(
        `SELECT fingerprint, revoked_at
         FROM circles_admin.sessions
         WHERE fingerprint = ANY($1::text[])
         ORDER BY fingerprint`,
        [
          [
            OWN_APP_SIBLING_FINGERPRINT,
            FOREIGN_APP_CURRENT_FINGERPRINT,
            FOREIGN_APP_ONLY_FINGERPRINT,
          ],
        ]
      );
      assert.equal(state.rowCount, 3);
      assert(state.rows.every(row => row.revoked_at === null));
    }
  );

  await check(
    "runtime RLS revokes only an own-app sibling and retains current and foreign-app sessions",
    async () => {
      const result = await revokeOtherSessions(runtime, actor);
      assert.deepEqual(result, {
        revokedSessionCount: 1,
        currentSessionPreserved: true,
      });
      const state = await owner.query(
        `SELECT fingerprint, revoked_at
         FROM circles_admin.sessions
         WHERE fingerprint = ANY($1::text[])
         ORDER BY fingerprint`,
        [
          [
            CURRENT_FINGERPRINT,
            OWN_APP_SIBLING_FINGERPRINT,
            FOREIGN_APP_CURRENT_FINGERPRINT,
            FOREIGN_APP_ONLY_FINGERPRINT,
          ],
        ]
      );
      const revokedAt = new Map(
        state.rows.map(row => [String(row.fingerprint), row.revoked_at])
      );
      assert.equal(revokedAt.get(CURRENT_FINGERPRINT), null);
      assert.notEqual(revokedAt.get(OWN_APP_SIBLING_FINGERPRINT), null);
      assert.equal(revokedAt.get(FOREIGN_APP_CURRENT_FINGERPRINT), null);
      assert.equal(revokedAt.get(FOREIGN_APP_ONLY_FINGERPRINT), null);
    }
  );

  console.log(
    `Completed ${passed} actual PostgreSQL/RLS app-bound session checks; fixture connections only.`
  );
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await Promise.allSettled([owner.end(), runtime.end()]);
}
