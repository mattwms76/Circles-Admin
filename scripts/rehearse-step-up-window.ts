// Author: Grok
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import {
  consumeStepUpWindow,
  grantStepUpWindow,
  STEP_UP_WINDOW_USES,
} from "../server/admin/step-up";
import {
  createDurableAdminSession,
  fingerprintSessionId,
} from "../server/admin/store";

const socket = process.env.REHEARSAL_SOCKET;
if (!socket?.startsWith("/tmp/circles-admin-rehearsal.")) {
  throw new Error("Only a disposable step-up rehearsal socket is accepted.");
}

const portText = process.env.REHEARSAL_PORT ?? "55439";
const port = Number(portText);
if (
  !Number.isInteger(port) ||
  port < 1 ||
  port > 65535 ||
  String(port) !== portText
) {
  throw new Error("Only a canonical disposable rehearsal port is accepted.");
}

const options = {
  host: socket,
  port,
  database: "postgres",
  connectionTimeoutMillis: 8_000,
};
const owner = new Pool({ ...options, user: "postgres", max: 2 });
const runtime = new Pool({ ...options, user: "circles_admin_runtime", max: 4 });
const operatorId = randomUUID();
const openId = `window-${randomUUID()}`;
const sessionA = fingerprintSessionId(randomUUID());
const sessionB = fingerprintSessionId(randomUUID());
let passed = 0;

async function check(label: string, work: () => Promise<void>): Promise<void> {
  await work();
  passed++;
  console.log(`PASS ${label}`);
}

try {
  await owner.query(
    `INSERT INTO circles_admin.operators (id, name, email, open_id, role)
     VALUES ($1::uuid, 'Window owner', $2, $2, 'admin')`,
    [operatorId, `${openId}@example.test`]
  );
  for (const fingerprint of [sessionA, sessionB]) {
    await createDurableAdminSession(runtime, {
      fingerprint,
      operatorId,
      appId: "circles-admin-step-up-rehearsal",
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    });
  }

  await check(
    "runtime role can use the window table, and nothing more",
    async () => {
      const row = (
        await owner.query(
          `SELECT has_table_privilege('circles_admin_runtime', 'circles_admin.step_up_windows', 'SELECT,INSERT,UPDATE,DELETE') AS crud,
                has_table_privilege('circles_admin_runtime', 'circles_admin.step_up_windows', 'TRUNCATE') AS truncate,
                has_table_privilege('anon', 'circles_admin.step_up_windows', 'SELECT') AS anon_read,
                has_table_privilege('authenticated', 'circles_admin.step_up_windows', 'SELECT') AS authenticated_read`
        )
      ).rows[0];
      assert.equal(row.crud, true);
      assert.equal(row.truncate, false);
      assert.equal(row.anon_read, false);
      assert.equal(row.authenticated_read, false);
    }
  );

  await check(
    "a granted window covers exactly its uses, then stops",
    async () => {
      await grantStepUpWindow(runtime, operatorId, sessionA);
      for (let i = 0; i < STEP_UP_WINDOW_USES; i++) {
        assert.equal(
          await consumeStepUpWindow(runtime, operatorId, sessionA),
          true
        );
      }
      assert.equal(
        await consumeStepUpWindow(runtime, operatorId, sessionA),
        false
      );
    }
  );

  await check(
    "a window belongs to its session: another session cannot spend it",
    async () => {
      await grantStepUpWindow(runtime, operatorId, sessionA);
      assert.equal(
        await consumeStepUpWindow(runtime, operatorId, sessionB),
        false
      );
      assert.equal(
        await consumeStepUpWindow(runtime, operatorId, sessionA),
        true
      );
    }
  );

  await check("an expired window covers nothing", async () => {
    await grantStepUpWindow(runtime, operatorId, sessionA);
    await owner.query(
      `UPDATE circles_admin.step_up_windows SET expires_at = now() - interval '1 second'
        WHERE operator_id = $1::uuid AND session_fingerprint = $2`,
      [operatorId, sessionA]
    );
    assert.equal(
      await consumeStepUpWindow(runtime, operatorId, sessionA),
      false
    );
  });

  await check(
    "two racing requests cannot both spend the last use",
    async () => {
      await grantStepUpWindow(runtime, operatorId, sessionA);
      await owner.query(
        `UPDATE circles_admin.step_up_windows SET uses_remaining = 1
        WHERE operator_id = $1::uuid AND session_fingerprint = $2`,
        [operatorId, sessionA]
      );
      const results = await Promise.all(
        Array.from({ length: 6 }, () =>
          consumeStepUpWindow(runtime, operatorId, sessionA)
        )
      );
      assert.equal(results.filter(Boolean).length, 1);
    }
  );

  await check(
    "a new verified step-up replaces the old window rather than stacking",
    async () => {
      await grantStepUpWindow(runtime, operatorId, sessionA);
      await consumeStepUpWindow(runtime, operatorId, sessionA);
      await grantStepUpWindow(runtime, operatorId, sessionA);
      const rows = await owner.query(
        `SELECT count(*)::int AS total, max(uses_remaining)::int AS uses
         FROM circles_admin.step_up_windows
        WHERE operator_id = $1::uuid AND session_fingerprint = $2`,
        [operatorId, sessionA]
      );
      assert.equal(rows.rows[0]?.total, 1);
      assert.equal(rows.rows[0]?.uses, STEP_UP_WINDOW_USES);
    }
  );

  await check(
    "concurrent verifications leave exactly one window with one set of uses",
    async () => {
      await Promise.all(
        Array.from({ length: 8 }, () =>
          grantStepUpWindow(runtime, operatorId, sessionA)
        )
      );
      const rows = await owner.query(
        `SELECT count(*)::int AS total, max(uses_remaining)::int AS uses
         FROM circles_admin.step_up_windows
        WHERE operator_id = $1::uuid AND session_fingerprint = $2`,
        [operatorId, sessionA]
      );
      assert.equal(rows.rows[0]?.total, 1);
      assert.equal(rows.rows[0]?.uses, STEP_UP_WINDOW_USES);
    }
  );

  console.log(`Step-up window rehearsal completed: ${passed} checks passed.`);
} catch (error) {
  console.error("Step-up window rehearsal failed", error);
  process.exitCode = 1;
} finally {
  await owner
    .query(`DELETE FROM circles_admin.operators WHERE id = $1::uuid`, [
      operatorId,
    ])
    .catch(() => undefined);
  await Promise.allSettled([owner.end(), runtime.end()]);
}
