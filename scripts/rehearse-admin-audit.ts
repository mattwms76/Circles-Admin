import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";

/** A session fingerprint is a 64-character lowercase hex digest (sessions_fingerprint_check). */
const fingerprint = (label: string) =>
  createHash("sha256")
    .update(label + randomUUID())
    .digest("hex");
import { Pool, type PoolClient } from "pg";

/**
 * Audit rehearsal for the two migrations the other rehearsals never apply: shared saved views
 * (0008) and session retention (0007). These checks run the real policies and the real purge
 * against a disposable PostgreSQL 17 cluster. They do not inspect migration text.
 */
const socket = process.env.REHEARSAL_SOCKET;
if (!socket?.startsWith("/tmp/circles-admin-rehearsal.")) {
  throw new Error("Only a disposable audit rehearsal socket is accepted.");
}
const options = {
  host: socket,
  port: 55439,
  database: "postgres",
  connectionTimeoutMillis: 8_000,
};
const owner = new Pool({ ...options, user: "postgres", max: 2 });
const runtime = new Pool({ ...options, user: "circles_admin_runtime", max: 2 });
const alice = randomUUID();
const bob = randomUUID();
let passed = 0;

async function check(label: string, work: () => Promise<void>) {
  await work();
  passed++;
  console.log(`PASS ${label}`);
}

/** Runs work as the runtime role with the operator GUC set, as the app does per request. */
async function asOperator<T>(
  operatorId: string,
  work: (c: PoolClient) => Promise<T>
): Promise<T> {
  const client = await runtime.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "SELECT pg_catalog.set_config('circles_admin.operator_id', $1, true)",
      [operatorId]
    );
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

try {
  await owner.query(
    `INSERT INTO circles_admin.operators (id, name, email, open_id, role) VALUES
       ($1, 'Alice', 'a@example.test', $3, 'moderator'), ($2, 'Bob', 'b@example.test', $4, 'moderator')`,
    [alice, bob, `a-${alice}`, `b-${bob}`]
  );
  const privateView = randomUUID();
  const sharedView = randomUUID();
  await owner.query(
    `INSERT INTO circles_admin.saved_views (id, owner_operator_id, name, table_name, shared) VALUES
       ($1, $3, 'Alice private', 'reports', false),
       ($2, $3, 'Alice shared', 'reports', true)`,
    [privateView, sharedView, alice]
  );

  await check(
    "another operator sees a shared view but not a private one",
    async () => {
      const rows = await asOperator(bob, c =>
        c
          .query(
            "SELECT id FROM circles_admin.saved_views WHERE table_name = 'reports'"
          )
          .then(r => r.rows)
      );
      const ids = rows.map(r => r.id);
      assert.ok(ids.includes(sharedView), "shared view should be visible");
      assert.ok(
        !ids.includes(privateView),
        "private view must not leak to another operator"
      );
    }
  );

  await check(
    "an operator cannot insert a view owned by someone else",
    async () => {
      await assert.rejects(
        asOperator(bob, c =>
          c.query(
            `INSERT INTO circles_admin.saved_views (id, owner_operator_id, name, table_name, shared)
           VALUES ($1, $2, 'forged', 'reports', true)`,
            [randomUUID(), alice]
          )
        ),
        /row-level security/
      );
    }
  );

  await check(
    "an operator cannot update or delete another operator's view",
    async () => {
      const updated = await asOperator(bob, c =>
        c.query(
          "UPDATE circles_admin.saved_views SET name = 'hijacked' WHERE id = $1",
          [privateView]
        )
      );
      assert.equal(updated.rowCount, 0, "update must affect no rows");
      const deleted = await asOperator(bob, c =>
        c.query("DELETE FROM circles_admin.saved_views WHERE id = $1", [
          privateView,
        ])
      );
      assert.equal(deleted.rowCount, 0, "delete must affect no rows");
      const still = await owner.query(
        "SELECT name FROM circles_admin.saved_views WHERE id = $1",
        [privateView]
      );
      assert.equal(still.rows[0]?.name, "Alice private");
    }
  );

  await check(
    "the purge keeps a live session that was never revoked",
    async () => {
      const live = fingerprint("live");
      await owner.query(
        `INSERT INTO circles_admin.sessions (fingerprint, operator_id, app_id, expires_at, created_at)
       VALUES ($1, $2, 'rehearsal', now() + interval '1 day', now() - interval '400 days')`,
        [live, alice]
      );
      await owner.query("SELECT circles_admin.prune_admin_sessions(30)");
      const row = await owner.query(
        "SELECT 1 FROM circles_admin.sessions WHERE fingerprint = $1",
        [live]
      );
      assert.equal(row.rowCount, 1, "a live session must survive retention");
    }
  );

  await check(
    "the purge removes a session expired beyond the retention window",
    async () => {
      const old = fingerprint("old");
      await owner.query(
        `INSERT INTO circles_admin.sessions (fingerprint, operator_id, app_id, expires_at, created_at)
       VALUES ($1, $2, 'rehearsal', now() - interval '60 days', now() - interval '90 days')`,
        [old, alice]
      );
      await owner.query("SELECT circles_admin.prune_admin_sessions(30)");
      const row = await owner.query(
        "SELECT 1 FROM circles_admin.sessions WHERE fingerprint = $1",
        [old]
      );
      assert.equal(
        row.rowCount,
        0,
        "a session expired beyond retention must be removed"
      );
    }
  );

  await check(
    "retention refuses an out-of-range window instead of purging everything",
    async () => {
      await assert.rejects(
        owner.query("SELECT circles_admin.prune_admin_sessions(0)"),
        /between 1 and 3650/
      );
      await assert.rejects(
        owner.query("SELECT circles_admin.prune_admin_sessions(NULL)"),
        /between 1 and 3650/
      );
    }
  );

  await check("the runtime role cannot run the purge directly", async () => {
    await assert.rejects(
      runtime.query("SELECT circles_admin.prune_admin_sessions(30)"),
      /permission denied/
    );
  });

  await check(
    "the audit log cannot be altered, even by the schema owner",
    async () => {
      await owner.query(
        `INSERT INTO circles_admin.audit (id, actor_operator_id, actor_name, actor_role, request_id, action, target_kind, target_id, note)
       VALUES ($1, $2, 'Alice', 'moderator', $3, 'report.resolve', 'report', '1', 'rehearsal')`,
        [randomUUID(), alice, randomUUID()]
      );
      await assert.rejects(
        owner.query("UPDATE circles_admin.audit SET note = 'rewritten'"),
        /append|immutable|not allowed|audit/i
      );
      await assert.rejects(
        owner.query("DELETE FROM circles_admin.audit"),
        /append|immutable|not allowed|audit/i
      );
    }
  );

  await check(
    "every foreign key in the admin schema has a covering index",
    async () => {
      const { rows } = await owner.query(`
      SELECT c.conname, c.conrelid::regclass::text AS table_name
        FROM pg_constraint c
        JOIN pg_namespace n ON n.oid = c.connamespace
       WHERE c.contype = 'f' AND n.nspname = 'circles_admin'
         AND NOT EXISTS (
           SELECT 1 FROM pg_index i
            WHERE i.indrelid = c.conrelid
              AND (i.indkey::int2[])[0:cardinality(c.conkey)-1] = c.conkey::int2[]
         )`);
      // Known exceptions, tracked as audit finding DB-1 (no index on these operator references).
      // They are pinned exactly: any other uncovered key, or a fix that lands without updating this
      // list, fails the rehearsal.
      const known = [
        "entity_state_updated_by_fkey",
        "review_handoffs_assignee_operator_id_fkey",
        "settings_updated_by_fkey",
        "report_reviews_reviewer_operator_id_fkey",
      ];
      const uncovered = rows.map(r => r.conname).sort();
      assert.deepEqual(
        uncovered,
        known.sort(),
        `uncovered foreign keys changed: ${JSON.stringify(uncovered)}`
      );
    }
  );

  console.log(`Admin audit rehearsal completed: ${passed} checks passed.`);
} catch (error) {
  console.error("Admin audit rehearsal failed", error);
  process.exitCode = 1;
} finally {
  await owner
    .query(
      "DELETE FROM circles_admin.saved_views WHERE owner_operator_id = ANY($1::uuid[])",
      [[alice, bob]]
    )
    .catch(() => undefined);
  await owner
    .query("DELETE FROM circles_admin.operators WHERE id = ANY($1::uuid[])", [
      [alice, bob],
    ])
    .catch(() => undefined);
  await Promise.allSettled([owner.end(), runtime.end()]);
}
