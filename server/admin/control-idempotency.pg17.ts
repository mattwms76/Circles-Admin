#!/usr/bin/env node
/** LOCAL ONLY: existing PG17 binaries, synthetic fixtures, private Unix socket. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import type { Pool } from "pg";
import type { AdminAction, PlatformSettings } from "../../shared/admin";
import type { AdminIdentity, AdminTransactionalPool } from "./types";

const [bin, output, ...extra] = process.argv.slice(2);
assert(
  bin && output && isAbsolute(bin) && isAbsolute(output) && !extra.length,
  "Usage: tsx server/admin/control-idempotency.pg17.ts /absolute/pg17/bin /absolute/NEW-output; no DSN accepted"
);
assert(!existsSync(output), "Output must be new");
const root = resolve(import.meta.dirname, "../..");
const source = join(root, "server/admin/service.ts");
const helper = join(root, "server/admin/control-request-digest.ts");
for (const key of Object.keys(process.env)) delete process.env[key];
Object.assign(process.env, {
  PATH: "/usr/bin:/bin",
  HOME: tmpdir(),
  LANG: "C.UTF-8",
  MANUS_PROJECT_ID: "control-idempotency-local-fixture",
});
const engineEnv = {
  ...process.env,
  LD_LIBRARY_PATH: [
    resolve(bin, "../../../aarch64-linux-gnu"),
    resolve(bin, "../../../x86_64-linux-gnu"),
  ].join(":"),
};
mkdirSync(output, { mode: 0o700 });
const cluster = mkdtempSync(join(tmpdir(), "circles-idempotency-pg17-"));
const data = join(cluster, "data");
let started = false;
let owner: Pool | undefined;
let runtime: Pool | undefined;
let failure: unknown;
const tests: string[] = [];
const receipt = {
  scope: "synthetic-local-control-plane-subset-no-provider-or-production",
  postgresVersion: "",
  serviceSha256: createHash("sha256")
    .update(readFileSync(source))
    .digest("hex"),
  helperSha256: createHash("sha256").update(readFileSync(helper)).digest("hex"),
  tests,
  passed: false,
  cleanup: {
    poolsClosed: false,
    cleanShutdown: false,
    clusterDeleted: false,
    tcpDisabled: true,
  },
};
function engine(tool: string, args: string[]) {
  const result = spawnSync(join(bin, tool), args, {
    env: engineEnv,
    encoding: "utf8",
    timeout: 30000,
  });
  assert(
    !result.error && result.status === 0,
    `Local ${tool} failed; inspect private fixture log`
  );
  return result.stdout.trim();
}
async function check(name: string, run: () => Promise<void>) {
  await run();
  tests.push(name);
  console.log(`PASS ${name}`);
}
try {
  receipt.postgresVersion = engine("postgres", ["--version"]);
  assert(
    /PostgreSQL\) 17\./.test(receipt.postgresVersion),
    "Real PG17 required"
  );
  engine("initdb", [
    "-D",
    data,
    "-U",
    "fixture_owner",
    "--auth-local=trust",
    "--auth-host=reject",
    "--no-locale",
    "--encoding=UTF8",
  ]);
  engine("pg_ctl", [
    "-D",
    data,
    "-l",
    join(cluster, "engine.log"),
    "-o",
    `-k ${cluster} -p 55484 -h '' -c unix_socket_permissions=0700`,
    "-w",
    "start",
  ]);
  started = true;
  const { Pool: PgPool } = await import("pg");
  const { executeAdminAction } = await import("./service");
  const { controlPlaneRequestBinding } = await import(
    "./control-request-digest"
  );
  const { parseActionRequest } = await import("./validation");
  const options = {
    host: cluster,
    port: 55484,
    database: "postgres",
    password: "",
    ssl: false as const,
    max: 3,
    connectionTimeoutMillis: 3000,
    statement_timeout: 8000,
    lock_timeout: 5000,
    idle_in_transaction_session_timeout: 10000,
  };
  owner = new PgPool({ ...options, user: "fixture_owner" });
  const migration = readFileSync(
    join(root, "drizzle/migrations/0001_circles_admin_schema.sql"),
    "utf8"
  );
  const ddl = migration.slice(
    migration.indexOf("CREATE TABLE IF NOT EXISTS circles_admin.operators"),
    migration.indexOf("INSERT INTO circles_admin.settings")
  );
  assert(ddl.includes("UNIQUE (actor_operator_id, request_id)"));
  // Exact existing audit column/check snippet only; no migration or native SQL is executed.
  const parity = readFileSync(
    join(root, "integration/circles-admin-parity-grants.sql"),
    "utf8"
  );
  const columns = parity.slice(
    parity.indexOf("ALTER TABLE circles_admin.audit"),
    parity.indexOf("-- The parity role cannot retain table-level source CRUD")
  );
  assert(
    columns.includes("request_digest char(64)") &&
      columns.includes("$audit_check$;")
  );
  await owner.query(`CREATE SCHEMA circles_admin; ${ddl} ${columns}
    CREATE SCHEMA circles_app; CREATE TABLE circles_app.users (id integer PRIMARY KEY, "openId" text NOT NULL UNIQUE);
    CREATE ROLE circles_admin_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
    GRANT USAGE ON SCHEMA circles_admin, circles_app TO circles_admin_runtime;
    GRANT SELECT, INSERT, UPDATE ON circles_admin.operators, circles_admin.settings TO circles_admin_runtime;
    GRANT SELECT (fingerprint, operator_id, app_id, expires_at, revoked_at), UPDATE (revoked_at) ON circles_admin.sessions TO circles_admin_runtime;
    GRANT SELECT, INSERT ON circles_admin.audit TO circles_admin_runtime;
    GRANT SELECT ON circles_app.users TO circles_admin_runtime;`);
  for (const table of ["operators", "sessions", "audit", "settings"]) {
    await owner.query(`ALTER TABLE circles_admin.${table} ENABLE ROW LEVEL SECURITY; ALTER TABLE circles_admin.${table} FORCE ROW LEVEL SECURITY;
      CREATE POLICY fixture_select ON circles_admin.${table} FOR SELECT TO circles_admin_runtime USING (true);`);
  }
  await owner.query(`CREATE POLICY fixture_update ON circles_admin.operators FOR UPDATE TO circles_admin_runtime USING (true) WITH CHECK (true);
    CREATE POLICY fixture_insert ON circles_admin.operators FOR INSERT TO circles_admin_runtime WITH CHECK (true);
    CREATE POLICY fixture_update ON circles_admin.sessions FOR UPDATE TO circles_admin_runtime USING (true) WITH CHECK (true);
    CREATE POLICY fixture_insert ON circles_admin.settings FOR INSERT TO circles_admin_runtime WITH CHECK (true);
    CREATE POLICY fixture_update ON circles_admin.settings FOR UPDATE TO circles_admin_runtime USING (true) WITH CHECK (true);
    CREATE POLICY fixture_insert ON circles_admin.audit FOR INSERT TO circles_admin_runtime WITH CHECK (EXISTS (SELECT 1 FROM circles_admin.operators o WHERE o.id = actor_operator_id AND o.status = 'active' AND o.role = actor_role));
    CREATE FUNCTION circles_admin.reject_audit_mutation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'audit is immutable'; END $$;
    CREATE TRIGGER fixture_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON circles_admin.audit FOR EACH STATEMENT EXECUTE FUNCTION circles_admin.reject_audit_mutation();`);
  runtime = new PgPool({ ...options, user: "circles_admin_runtime" });
  const pool = runtime as unknown as AdminTransactionalPool;
  const actor: AdminIdentity = {
    id: "1",
    operatorId: randomUUID(),
    name: "Fixture Owner",
    email: "owner@example.test",
    role: "owner",
    openId: "owner-source",
    isPlatformAdmin: true,
    sessionFingerprint: "a".repeat(64),
    expiresAt: new Date(Date.now() + 60000),
  };
  const target = randomUUID();
  await owner.query(
    `INSERT INTO circles_admin.operators (id,name,email,open_id,role) VALUES ($1,'Fixture Owner','owner@example.test','owner-source','owner'), ($2,'Operator','operator@example.test','operator-source','analyst')`,
    [actor.operatorId, target]
  );
  await owner.query(
    `INSERT INTO circles_admin.sessions (fingerprint,operator_id,app_id,expires_at) VALUES ($1,$2,$3,now()+interval '1 hour')`,
    [actor.sessionFingerprint, actor.operatorId, process.env.MANUS_PROJECT_ID]
  );
  await owner.query(
    `INSERT INTO circles_admin.sessions (fingerprint,operator_id,app_id,expires_at) VALUES ($1,$2,$3,now()+interval '1 hour')`,
    ["b".repeat(64), target, process.env.MANUS_PROJECT_ID]
  );
  await owner.query(
    `INSERT INTO circles_app.users VALUES (1,'operator-source'), (2,'new-source')`
  );
  const settings: PlatformSettings = {
    appName: "Circles",
    supportEmail: "support@example.test",
    description: "Configuration",
    registrationsOpen: true,
    circleCreationEnabled: true,
    liveStreamingEnabled: true,
    maintenanceMode: false,
    maxUploadMb: 20,
    reportThreshold: 3,
  };
  await owner.query(
    `INSERT INTO circles_admin.settings(singleton,value) VALUES(true,$1::jsonb)`,
    [JSON.stringify(settings)]
  );
  const save: Extract<AdminAction, { type: "operator.save" }> = {
    type: "operator.save",
    id: target,
    value: {
      name: "Renamed Operator",
      email: "operator@example.test",
      openId: "operator-source",
      role: "analyst",
    },
    note: "Reviewed local change",
  };
  const requestId = randomUUID();
  const auditRows = async () =>
    (
      await owner!.query(
        `SELECT id::text, request_id::text, action, target_kind, target_id, note, request_digest, request_metadata FROM circles_admin.audit ORDER BY created_at,id LIMIT 100`
      )
    ).rows;
  const state = async () =>
    JSON.stringify({
      audit: await auditRows(),
      operators: (
        await owner!.query(
          `SELECT id::text,name,email,role,status FROM circles_admin.operators ORDER BY id LIMIT 100`
        )
      ).rows,
      sessions: (
        await owner!.query(
          `SELECT operator_id::text, revoked_at FROM circles_admin.sessions ORDER BY operator_id LIMIT 100`
        )
      ).rows,
      settings: (
        await owner!.query(`SELECT value FROM circles_admin.settings LIMIT 1`)
      ).rows,
    });
  const refuse = async (action: AdminAction, id = requestId) => {
    const before = await state();
    await assert.rejects(
      executeAdminAction(pool, actor, action, id, false),
      (error: unknown) =>
        typeof error === "object" &&
        error !== null &&
        "status" in error &&
        error.status === 409
    );
    assert.equal(
      await state(),
      before,
      "409 must preserve audit/operators/sessions/settings"
    );
  };
  await check(
    "real settings/operator transactions store existing digest columns and privacy-safe metadata",
    async () => {
      const result = await executeAdminAction(
        pool,
        actor,
        save,
        requestId,
        false
      );
      assert.equal(result.idempotent, false);
      const rows = await auditRows();
      assert.equal(rows.length, 1);
      assert.equal(
        rows[0].request_digest,
        controlPlaneRequestBinding(save).digest
      );
      assert.deepEqual(
        rows[0].request_metadata,
        controlPlaneRequestBinding(save).metadata
      );
    }
  );
  await check(
    "normalized semantic retry succeeds without duplicate audit or operator mutation",
    async () => {
      const action = parseActionRequest(
        {
          ...save,
          id: target.toUpperCase(),
          note: ` ${save.note} `,
          value: {
            role: "analyst",
            openId: " operator-source ",
            name: " Renamed Operator ",
            email: " OPERATOR@example.test ",
          },
        },
        requestId
      ).action;
      const before = await state();
      assert.equal(
        (await executeAdminAction(pool, actor, action, requestId, false))
          .idempotent,
        true
      );
      assert.equal(await state(), before);
    }
  );
  await check(
    "changed name/email/openId/role/target/action/note retries return409 with zero mutation",
    async () => {
      for (const action of [
        { ...save, value: { ...save.value, name: "Other" } },
        { ...save, value: { ...save.value, email: "other@example.test" } },
        { ...save, value: { ...save.value, openId: "other-source" } },
        { ...save, value: { ...save.value, role: "moderator" as const } },
        { ...save, id: randomUUID() },
        { ...save, note: "Other reason" },
        { type: "operator.revoke" as const, id: target, note: save.note },
      ])
        await refuse(action);
    }
  );
  await check(
    "create request binds new target, then returns original generated UUID on exact retry",
    async () => {
      const action: AdminAction = {
        type: "operator.save",
        value: { ...save.value, openId: "new-source" },
        note: "Reviewed new operator",
      };
      const id = randomUUID();
      const result = await executeAdminAction(pool, actor, action, id, false);
      const before = await state();
      const retry = await executeAdminAction(pool, actor, action, id, false);
      assert.equal(retry.targetId, result.targetId);
      assert.equal(retry.idempotent, true);
      assert.equal(await state(), before);
      await refuse({ ...action, id: result.targetId }, id);
    }
  );
  await check(
    "revoke stores digest and exact retry cannot duplicate session/audit changes",
    async () => {
      const action: AdminAction = {
        type: "operator.revoke",
        id: target,
        note: "Reviewed revocation",
      };
      const id = randomUUID();
      await executeAdminAction(pool, actor, action, id, false);
      const before = await state();
      assert.equal(
        (await executeAdminAction(pool, actor, action, id, false)).idempotent,
        true
      );
      assert.equal(await state(), before);
      await refuse({ ...action, note: "Changed revoke reason" }, id);
    }
  );
  await check(
    "immutable legacy null-digest requests fail409 without backfill",
    async () => {
      const id = randomUUID();
      await owner!.query(
        `INSERT INTO circles_admin.audit (id,actor_operator_id,actor_name,actor_role,request_id,action,target_kind,target_id,note) VALUES ($1,$2,'Fixture Owner','owner',$3,'operator.save','operator',$4,$5)`,
        [randomUUID(), actor.operatorId, id, target, save.note]
      );
      await refuse(save, id);
    }
  );
  await check(
    "settings metadata is bound but every reused requestID still fails409",
    async () => {
      const action: AdminAction = {
        type: "settings.update",
        value: { ...settings, appName: "New Circles" },
        expectedSettings: settings,
        note: "Reviewed branding",
      };
      const id = randomUUID();
      await executeAdminAction(pool, actor, action, id, false);
      const row = (await auditRows()).find(row => row.request_id === id)!;
      assert.equal(
        row.request_digest,
        controlPlaneRequestBinding(action).digest
      );
      assert.deepEqual(
        row.request_metadata,
        controlPlaneRequestBinding(action).metadata
      );
      await refuse(action, id);
      await refuse({ ...action, note: "Changed settings reason" }, id);
      await refuse(
        { type: "operator.revoke", id: target, note: "Cross action" },
        id
      );
    }
  );
  await check(
    "expected baseline strings remain exact and append-only audit blocks owner and runtime edits",
    async () => {
      const action: AdminAction = {
        type: "settings.update",
        value: { ...settings, appName: "Other" },
        expectedSettings: { ...settings, appName: " New Circles " },
        note: "Bad baseline",
      };
      await refuse(action, randomUUID());
      const before = await state();
      await assert.rejects(
        owner!.query(
          `UPDATE circles_admin.audit SET request_digest = $1 WHERE request_id=$2`,
          ["b".repeat(64), requestId]
        ),
        /immutable/
      );
      await assert.rejects(
        runtime!.query(`DELETE FROM circles_admin.audit WHERE request_id=$1`, [
          requestId,
        ]),
        /permission denied/
      );
      assert.equal(await state(), before);
    }
  );
  assert.equal(
    receipt.serviceSha256,
    createHash("sha256").update(readFileSync(source)).digest("hex")
  );
  receipt.passed = true;
} catch (error) {
  failure = error;
} finally {
  try {
    await runtime?.end();
    await owner?.end();
    receipt.cleanup.poolsClosed = true;
  } catch (error) {
    failure ??= error;
  }
  if (started) {
    try {
      engine("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"]);
      receipt.cleanup.cleanShutdown = true;
    } catch (error) {
      failure ??= error;
    }
  }
  if (!started || receipt.cleanup.cleanShutdown) {
    rmSync(cluster, { recursive: true, force: true });
    receipt.cleanup.clusterDeleted = !existsSync(cluster);
  }
  receipt.passed =
    receipt.passed && !failure && Object.values(receipt.cleanup).every(Boolean);
  writeFileSync(
    join(output, "receipt.json"),
    JSON.stringify(receipt, null, 2) + "\n"
  );
}
if (failure) throw failure;
assert(receipt.passed, "Rehearsal or cleanup failed");
