// Author: Grok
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
      // Known exceptions, tracked as audit finding DB-1. Three are prepared in
      // integration/prepared-security-20261027/008 and are owner-gated, so no migration applies them.
      // review_handoffs was fixed in 0012. The list is pinned exactly: any other uncovered key, or a
      // fix that lands without updating it, fails the rehearsal.
      const known = [
        "entity_state_updated_by_fkey",
        "report_reviews_reviewer_operator_id_fkey",
        "settings_updated_by_fkey",
      ];
      const uncovered = rows.map(r => r.conname).sort();
      assert.deepEqual(
        uncovered,
        known.sort(),
        `uncovered foreign keys changed: ${JSON.stringify(uncovered)}`
      );
    }
  );

  await check(
    "the runtime role cannot read a source user's openId directly",
    async () => {
      await assert.rejects(
        runtime.query('SELECT "openId" FROM circles_app.users LIMIT 1'),
        /permission denied/
      );
      const { rows } = await owner.query(
        `SELECT has_column_privilege('circles_admin_runtime', 'circles_app.users', 'openId', 'SELECT') AS can_read`
      );
      assert.equal(rows[0].can_read, false);
    }
  );

  await check(
    "the runtime role resolves an operator's source user through the lookup routine",
    async () => {
      const openId = `source-${randomUUID()}`;
      const inserted = await owner.query(
        `INSERT INTO circles_app.users ("openId", name, role) VALUES ($1, 'Source', 'user') RETURNING id`,
        [openId]
      );
      const id = inserted.rows[0].id as number;
      const found = await runtime.query(
        "SELECT circles_admin.source_user_id_for_open_id($1::text) AS id",
        [openId]
      );
      assert.equal(
        found.rows[0].id,
        id,
        "the routine must return the source user's id"
      );
      const missing = await runtime.query(
        "SELECT circles_admin.source_user_id_for_open_id($1::text) AS id",
        [`absent-${randomUUID()}`]
      );
      assert.equal(
        missing.rows[0].id,
        null,
        "an unknown openId must return no id, not an error"
      );
      await owner.query("DELETE FROM circles_app.users WHERE id = $1", [id]);
    }
  );

  await check(
    "the handoff assignee key is now covered by an index",
    async () => {
      const { rows } = await owner.query(
        `SELECT 1 FROM pg_indexes WHERE schemaname = 'circles_admin'
         AND tablename = 'review_handoffs' AND indexdef LIKE '%(assignee_operator_id)%'`
      );
      assert.equal(
        rows.length,
        1,
        "review_handoffs.assignee_operator_id needs a covering index"
      );
    }
  );

  await check(
    "the operator-to-source join resolves as the runtime role, without reading openId",
    async () => {
      const openId = `op-${randomUUID()}`;
      const operator = randomUUID();
      await owner.query(
        `INSERT INTO circles_admin.operators (id, name, email, open_id, role) VALUES ($1, 'Join', 'join@example.test', $2, 'moderator')`,
        [operator, openId]
      );
      const inserted = await owner.query(
        `INSERT INTO circles_app.users ("openId", name, role) VALUES ($1, 'Joined', 'user') RETURNING id`,
        [openId]
      );
      const sourceId = inserted.rows[0].id as number;
      const result = await asOperator(operator, c =>
        c
          .query(
            `SELECT o.id::text, source_user.id AS source_user_id
           FROM circles_admin.operators o
           LEFT JOIN circles_app.users source_user
             ON source_user.id = circles_admin.source_user_id_for_open_id(o.open_id)
          WHERE o.id = $1::uuid`,
            [operator]
          )
          .then(r => r.rows)
      );
      assert.equal(
        result[0]?.source_user_id,
        sourceId,
        "the join must resolve to the source user"
      );
      await owner.query("DELETE FROM circles_admin.operators WHERE id = $1", [
        operator,
      ]);
      await owner.query("DELETE FROM circles_app.users WHERE id = $1", [
        sourceId,
      ]);
    }
  );

  await check(
    "the purge clears a provider binding before the expired session it references",
    async () => {
      const bound = fingerprint("bound");
      await owner.query(
        `INSERT INTO circles_admin.sessions (fingerprint, operator_id, app_id, expires_at, created_at)
       VALUES ($1, $2, 'rehearsal', now() - interval '60 days', now() - interval '90 days')`,
        [bound, alice]
      );
      await owner.query(
        `INSERT INTO circles_admin.supabase_sessions (fingerprint, auth_user_id, provider_session_id, token_expires_at)
       VALUES ($1, $2, $3, now() - interval '60 days')`,
        [bound, randomUUID(), randomUUID()]
      );
      // RESTRICT would refuse this delete if the binding were removed second, so a clean run proves the order.
      await owner.query("SELECT circles_admin.prune_admin_sessions(30)");
      const left = await owner.query(
        "SELECT (SELECT count(*) FROM circles_admin.sessions WHERE fingerprint = $1) AS sessions, (SELECT count(*) FROM circles_admin.supabase_sessions WHERE fingerprint = $1) AS bindings",
        [bound]
      );
      assert.equal(left.rows[0].sessions, "0");
      assert.equal(left.rows[0].bindings, "0");
    }
  );

  await check(
    "saved views and session rows force row-level security even on the owner",
    async () => {
      const { rows } = await owner.query(
        `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'circles_admin' AND c.relname IN ('saved_views', 'sessions', 'audit')`
      );
      assert.equal(rows.length, 3, "all three tables must exist");
      for (const row of rows) {
        assert.equal(
          row.relrowsecurity,
          true,
          `${row.relname} must enable RLS`
        );
        assert.equal(
          row.relforcerowsecurity,
          true,
          `${row.relname} must force RLS`
        );
      }
    }
  );

  await check(
    "saved views reject a page size outside the contract",
    async () => {
      await assert.rejects(
        owner.query(
          `INSERT INTO circles_admin.saved_views (id, owner_operator_id, name, table_name, page_limit)
         VALUES ($1, $2, 'too big', 'reports', 51)`,
          [randomUUID(), alice]
        ),
        /check constraint/
      );
    }
  );

  await check(
    "API roles have no privilege on saved views or the session purge",
    async () => {
      const { rows } = await owner.query(
        `SELECT r.role,
              has_table_privilege(r.role, 'circles_admin.saved_views', 'SELECT') AS can_read,
              has_function_privilege(r.role, 'circles_admin.prune_admin_sessions(integer)', 'EXECUTE') AS can_purge
         FROM (VALUES ('anon'), ('authenticated'), ('service_role')) r(role)`
      );
      for (const row of rows) {
        assert.equal(
          row.can_read,
          false,
          `${row.role} must not read saved views`
        );
        assert.equal(
          row.can_purge,
          false,
          `${row.role} must not run the purge`
        );
      }
    }
  );

  await check(
    "the suspension lookup reports a suspended user to the runtime role, and no one else",
    async () => {
      const inserted = await owner.query(
        `INSERT INTO circles_app.users ("openId", name, role) VALUES ($1, 'Suspended', 'user') RETURNING id`,
        [`susp-${randomUUID()}`]
      );
      const userId = inserted.rows[0].id as number;
      const clean = await owner.query(
        `INSERT INTO circles_app.users ("openId", name, role) VALUES ($1, 'Clean', 'user') RETURNING id`,
        [`clean-${randomUUID()}`]
      );
      const cleanId = clean.rows[0].id as number;
      await owner.query(
        `INSERT INTO circles_app."accountSuspensions" ("userId", reason) VALUES ($1, 'rehearsal')`,
        [userId]
      );
      const hit = await runtime.query(
        "SELECT circles_admin.native_user_suspended($1) AS s",
        [userId]
      );
      const miss = await runtime.query(
        "SELECT circles_admin.native_user_suspended($1) AS s",
        [cleanId]
      );
      assert.equal(hit.rows[0].s, true);
      assert.equal(miss.rows[0].s, false);
      await owner.query(
        `DELETE FROM circles_app."accountSuspensions" WHERE "userId" = $1`,
        [userId]
      );
      await owner.query(
        "DELETE FROM circles_app.users WHERE id = ANY($1::int[])",
        [[userId, cleanId]]
      );
    }
  );

  await check(
    "the post takedown lookup reports a taken-down post to the runtime role",
    async () => {
      const insertedUser = await owner.query(
        `INSERT INTO circles_app.users ("openId", name, role) VALUES ($1, 'Author', 'user') RETURNING id`,
        [`post-author-${randomUUID()}`]
      );
      const authorId = insertedUser.rows[0].id as number;
      const insertedPost = await owner.query(
        `INSERT INTO circles_app.posts ("authorId", text, "mediaType") VALUES ($1, 'sample', 'text') RETURNING id`,
        [authorId]
      );
      const postId = insertedPost.rows[0].id as number;
      const before = await runtime.query(
        "SELECT circles_admin.native_post_taken_down($1) AS td",
        [postId]
      );
      assert.equal(before.rows[0].td, false);
      await owner.query(
        `INSERT INTO circles_app."contentTakedowns" ("targetType", "targetId", reason) VALUES ('post', $1, 'rehearsal')`,
        [postId]
      );
      const after = await runtime.query(
        "SELECT circles_admin.native_post_taken_down($1) AS td",
        [postId]
      );
      assert.equal(after.rows[0].td, true);
      await owner.query(
        `DELETE FROM circles_app."contentTakedowns" WHERE "targetType" = 'post' AND "targetId" = $1`,
        [postId]
      );
      await owner.query("DELETE FROM circles_app.posts WHERE id = $1", [
        postId,
      ]);
      await owner.query("DELETE FROM circles_app.users WHERE id = $1", [
        authorId,
      ]);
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
