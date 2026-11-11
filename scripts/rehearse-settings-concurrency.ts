#!/usr/bin/env node
/**
 * LOCAL ONLY: starts its own temporary PostgreSQL 16/17 cluster on a private
 * Unix socket (TCP disabled). Never accepts a DSN or uses deployment env.
 * Usage: scripts/rehearse-settings-concurrency.sh --engine-bin /absolute/pg/bin
 *        --output-dir /absolute/NEW-private-results-directory
 * Requires existing pg/tsx dependencies and unpacked or installed engine tools.
 * No package installation, migration application, provider calls or retries.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Pool as PgPool, PoolClient } from "pg";
import type { AdminAction, PlatformSettings } from "../shared/admin";
import type {
  AdminIdentity,
  AdminTransactionalPool,
  QueryResult,
} from "../server/admin/types";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
if (
  args.length !== 4 ||
  args[0] !== "--engine-bin" ||
  args[2] !== "--output-dir" ||
  !isAbsolute(args[1]) ||
  !isAbsolute(args[3])
) {
  throw new Error(
    "Usage: --engine-bin /absolute/pg/bin --output-dir /absolute/NEW-private-results-directory; no DSN options are accepted"
  );
}
const bin = args[1];
const output = args[3];
assert(!existsSync(output), "Output must be a new directory");
mkdirSync(output, { mode: 0o700 });
chmodSync(output, 0o700);
// Delete rather than filter: no environment-provided connection or credential survives.
for (const key of Object.keys(process.env)) delete process.env[key];
Object.assign(process.env, {
  PATH: "/usr/bin:/bin",
  HOME: tmpdir(),
  LANG: "C.UTF-8",
  MANUS_PROJECT_ID: "settings-concurrency-fixture",
});
const engineEnv = {
  ...process.env,
  LD_LIBRARY_PATH: [
    resolve(bin, "../../../aarch64-linux-gnu"),
    resolve(bin, "../../../x86_64-linux-gnu"),
  ].join(":"),
};
const cluster = mkdtempSync(join(tmpdir(), "circles-settings-pg-"));
chmodSync(cluster, 0o700);
const data = join(cluster, "data");
let started = false;
let owner: PgPool | undefined;
let runtime: PgPool | undefined;
let failure: unknown;
const tests: { name: string; passed: boolean }[] = [];
const nativeCodes: string[] = [];
const overlapEvidence: {
  initialRowPresent: boolean;
  isolation: string;
  advisoryBlocked: boolean;
  settingsRowLockStatementExecuted: boolean;
  serializationCode: string;
}[] = [];
const receipt = {
  scope: "disposable-local-only-postgresql-settings-concurrency",
  startedAt: new Date().toISOString(),
  postgresVersion: "",
  sourceSha256: createHash("sha256")
    .update(readFileSync(join(root, "server/admin/service.ts")))
    .digest("hex"),
  tests,
  overlapEvidence,
  cleanup: {
    poolsClosed: false,
    cleanShutdown: false,
    clusterDeleted: false,
    tcpDisabled: true,
  },
  limitations: [
    "PostgreSQL 16 is accepted only when PG17 is unavailable in existing package repositories; not PG17 engine proof.",
    "Four-table production-equivalent control-plane subset only; no production migrations, source data, provider authentication or complete security-schema certification.",
    "Calls actual executeAdminAction/loadAdminSnapshot source through real pg clients; timing gates only, no SQL/result/lock mocks.",
    "Lost POST acknowledgement is simulated at the caller boundary after actual database commit, not an HTTP/browser/native transport test.",
    "Value-based protection does not detect A-to-B-to-A history.",
  ],
  passed: false,
  testCount: 0,
};
function engine(tool: string, arguments_: string[]) {
  const result = spawnSync(join(bin, tool), arguments_, {
    env: engineEnv,
    encoding: "utf8",
    timeout: 30000,
  });
  if (result.error || result.status !== 0)
    throw new Error(
      `Local engine ${tool} failed (exit ${result.status}); inspect private engine log`
    );
  return result.stdout.trim();
}
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(r => {
    resolve = r;
  });
  return { promise, resolve };
}
const delay = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
async function bounded<T>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("Local gate timed out")),
          10000
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
async function check(name: string, run: () => Promise<void>) {
  try {
    await run();
    tests.push({ name, passed: true });
    console.log(`PASS ${name}`);
  } catch (error) {
    tests.push({ name, passed: false });
    throw error;
  }
}

try {
  receipt.postgresVersion = engine("postgres", ["--version"]);
  assert(
    /PostgreSQL\) (16|17)\./.test(receipt.postgresVersion),
    "Only reviewed PG16/17 engines are allowed"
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
    `-k ${cluster} -p 55483 -h '' -c unix_socket_permissions=0700`,
    "-w",
    "start",
  ]);
  started = true;
  const { Pool } = await import("pg");
  const { executeAdminAction, loadAdminSnapshot, AdminServiceError } =
    await import("../server/admin/service");
  const options = {
    host: cluster,
    port: 55483,
    database: "postgres",
    password: "",
    ssl: false as const,
    max: 6,
    connectionTimeoutMillis: 3000,
    statement_timeout: 12000,
    lock_timeout: 10000,
    idle_in_transaction_session_timeout: 15000,
  };
  owner = new Pool({ ...options, user: "fixture_owner" });
  // Extract ONLY the exact four table/index DDL, never execute a migration.
  const migration = readFileSync(
    join(root, "drizzle/migrations/0001_circles_admin_schema.sql"),
    "utf8"
  );
  const ddl = migration.slice(
    migration.indexOf("CREATE TABLE IF NOT EXISTS circles_admin.operators"),
    migration.indexOf("INSERT INTO circles_admin.settings")
  );
  assert(
    ddl.includes("CHECK (singleton)") &&
      ddl.includes("UNIQUE (actor_operator_id, request_id)")
  );
  await owner.query(`CREATE SCHEMA circles_admin; ${ddl}
    CREATE ROLE circles_admin_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
    GRANT USAGE ON SCHEMA circles_admin TO circles_admin_runtime;
    GRANT SELECT, INSERT, UPDATE ON circles_admin.operators, circles_admin.settings TO circles_admin_runtime;
    GRANT SELECT (fingerprint, operator_id, app_id, expires_at, revoked_at), UPDATE (revoked_at) ON circles_admin.sessions TO circles_admin_runtime;
    GRANT SELECT, INSERT ON circles_admin.audit TO circles_admin_runtime;`);
  // Production-equivalent policies for the exercised SELECT/lock/settings/audit paths.
  for (const table of ["operators", "sessions", "audit", "settings"]) {
    await owner.query(`ALTER TABLE circles_admin.${table} ENABLE ROW LEVEL SECURITY; ALTER TABLE circles_admin.${table} FORCE ROW LEVEL SECURITY;
      CREATE POLICY fixture_select ON circles_admin.${table} FOR SELECT TO circles_admin_runtime USING (true);`);
  }
  await owner.query(`CREATE POLICY fixture_update ON circles_admin.operators FOR UPDATE TO circles_admin_runtime USING (true) WITH CHECK (true);
    CREATE POLICY fixture_update ON circles_admin.sessions FOR UPDATE TO circles_admin_runtime USING (true) WITH CHECK (true);
    CREATE POLICY fixture_insert ON circles_admin.settings FOR INSERT TO circles_admin_runtime WITH CHECK (true);
    CREATE POLICY fixture_update ON circles_admin.settings FOR UPDATE TO circles_admin_runtime USING (true) WITH CHECK (true);
    CREATE POLICY fixture_insert ON circles_admin.audit FOR INSERT TO circles_admin_runtime WITH CHECK (EXISTS (SELECT 1 FROM circles_admin.operators o WHERE o.id = actor_operator_id AND o.status = 'active' AND o.role = actor_role));
    CREATE FUNCTION circles_admin.reject_audit_mutation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'audit is immutable'; END $$;
    CREATE TRIGGER fixture_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON circles_admin.audit FOR EACH STATEMENT EXECUTE FUNCTION circles_admin.reject_audit_mutation();`);
  runtime = new Pool({ ...options, user: "circles_admin_runtime" });
  const actors: AdminIdentity[] = [1, 2].map(n => ({
    id: `fixture-actor-${n}`,
    operatorId: randomUUID(),
    openId: `fixture-settings-${n}`,
    name: `Fixture ${n}`,
    email: `fixture-${n}@example.invalid`,
    role: "admin",
    isPlatformAdmin: true,
    sessionFingerprint: String(n).repeat(64),
    expiresAt: new Date(Date.now() + 3600000),
  }));
  for (const actor of actors) {
    await owner.query(
      "INSERT INTO circles_admin.operators (id,name,email,open_id,role) VALUES ($1,$2,$3,$4,'admin')",
      [actor.operatorId, actor.name, actor.email, actor.openId]
    );
    await owner.query(
      "INSERT INTO circles_admin.sessions (fingerprint,operator_id,app_id,expires_at) VALUES ($1,$2,$3,$4)",
      [
        actor.sessionFingerprint,
        actor.operatorId,
        process.env.MANUS_PROJECT_ID,
        actor.expiresAt,
      ]
    );
  }
  const pool = runtime as unknown as AdminTransactionalPool;
  const baseline: PlatformSettings = {
    appName: "Circles",
    supportEmail: "",
    description: "",
    registrationsOpen: true,
    circleCreationEnabled: true,
    liveStreamingEnabled: true,
    maintenanceMode: false,
    maxUploadMb: 20,
    reportThreshold: 3,
  };
  const desired = {
    ...baseline,
    appName: "Fixture B",
    supportEmail: "settings@example.invalid",
    description: "First deliberate save",
  };
  function action(
    expected: PlatformSettings,
    value: PlatformSettings
  ): AdminAction {
    return {
      type: "settings.update",
      expectedSettings: expected,
      value,
      note: "Disposable concurrency fixture",
    };
  }
  async function reset(present: boolean) {
    // Immutable audit is never reset. Each check measures its committed delta.
    await owner!.query("DELETE FROM circles_admin.settings");
    if (present)
      await owner!.query(
        "INSERT INTO circles_admin.settings (singleton,value) VALUES (true,$1::jsonb)",
        [JSON.stringify(baseline)]
      );
  }
  async function state() {
    const result = await owner!.query(
      "SELECT (SELECT count(*)::int FROM circles_admin.audit) AS audit_count, (SELECT count(*)::int FROM circles_admin.settings) AS settings_count, (SELECT value FROM circles_admin.settings WHERE singleton=true LIMIT 1) AS value, (SELECT xmin::text FROM circles_admin.settings WHERE singleton=true LIMIT 1) AS row_version LIMIT 1"
    );
    return result.rows[0];
  }
  async function conflict(promise: Promise<unknown>) {
    await assert.rejects(
      promise,
      error => error instanceof AdminServiceError && error.status === 409
    );
  }
  await check(
    "two authorized operators read baseline A; first B commits; stale A rejects without settings/audit write",
    async () => {
      await reset(true);
      const reads = await Promise.all(
        actors.map(actor => loadAdminSnapshot(pool, actor))
      );
      reads.forEach(read => assert.deepEqual(read.settings, baseline));
      const before = await state();
      await executeAdminAction(
        pool,
        actors[0],
        action(reads[0].settings, desired),
        randomUUID(),
        false
      );
      const committed = await state();
      assert.equal(committed.audit_count, before.audit_count + 1);
      assert.deepEqual(committed.value, desired);
      await conflict(
        executeAdminAction(
          pool,
          actors[1],
          action(reads[1].settings, { ...baseline, appName: "Rejected C" }),
          randomUUID(),
          false
        )
      );
      assert.deepEqual(await state(), committed);
    }
  );
  async function overlap(present: boolean) {
    await reset(present);
    const before = await state();
    const reads = await Promise.all(
      actors.map(actor => loadAdminSnapshot(pool, actor))
    );
    reads.forEach(read => assert.deepEqual(read.settings, baseline));
    const held = deferred();
    const release = deferred();
    const secondLockSent = deferred();
    const pids: number[] = [];
    let isolation = "";
    let settingsRowLockStatementExecuted = false;
    function observedPool(first: boolean): AdminTransactionalPool {
      return {
        query: pool.query.bind(pool),
        async connect() {
          const client: PoolClient = await runtime!.connect();
          const pid = Number(
            (await client.query("SELECT pg_backend_pid() AS pid LIMIT 1"))
              .rows[0].pid
          );
          pids[first ? 0 : 1] = pid;
          return {
            release: () => client.release(),
            async query<Row extends Record<string, unknown>>(
              sql: string,
              values?: readonly unknown[]
            ): Promise<QueryResult<Row>> {
              if (!first && sql.includes("pg_advisory_xact_lock"))
                secondLockSent.resolve();
              try {
                const result = await client.query<Row>(
                  sql,
                  values ? [...values] : undefined
                );
                if (first && sql === "BEGIN ISOLATION LEVEL SERIALIZABLE")
                  isolation = String(
                    (await client.query("SHOW transaction_isolation")).rows[0]
                      .transaction_isolation
                  );
                if (
                  first &&
                  sql.includes("SELECT value FROM circles_admin.settings") &&
                  sql.includes("FOR UPDATE")
                ) {
                  settingsRowLockStatementExecuted = true;
                  held.resolve();
                  await bounded(release.promise);
                }
                return result;
              } catch (error) {
                if (error && typeof error === "object" && "code" in error)
                  nativeCodes.push(String(error.code));
                throw error;
              }
            },
          };
        },
      };
    }
    const first = executeAdminAction(
      observedPool(true),
      actors[0],
      action(reads[0].settings, desired),
      randomUUID(),
      false
    );
    const firstResult = first.then(
      value => ({ value }),
      error => ({ error })
    );
    let secondResult: Promise<{ value?: unknown; error?: unknown }> | undefined;
    try {
      await bounded(held.promise);
      assert.equal(isolation, "serializable");
      const locks = await owner!.query(
        "SELECT locktype, mode FROM pg_locks WHERE pid=$1 AND granted AND (locktype='advisory' OR relation='circles_admin.settings'::regclass) LIMIT 20",
        [pids[0]]
      );
      assert(locks.rows.some(r => r.locktype === "advisory"));
      assert(locks.rows.some(r => r.mode === "RowShareLock"));
      const codeStart = nativeCodes.length;
      secondResult = executeAdminAction(
        observedPool(false),
        actors[1],
        action(reads[1].settings, { ...baseline, appName: "Rejected overlap" }),
        randomUUID(),
        false
      ).then(
        value => ({ value }),
        error => ({ error })
      );
      await bounded(secondLockSent.promise);
      let blocked = false;
      for (let n = 0; n < 100; n++) {
        const observed = await owner!.query(
          "SELECT wait_event_type, wait_event, $2::int = ANY(pg_blocking_pids(pid)) AS blocked_by_first FROM pg_stat_activity WHERE pid=$1 LIMIT 1",
          [pids[1], pids[0]]
        );
        const row = observed.rows[0];
        if (
          row?.wait_event_type === "Lock" &&
          row.wait_event === "advisory" &&
          row.blocked_by_first === true
        ) {
          blocked = true;
          break;
        }
        await delay(20);
      }
      assert(
        blocked,
        "Second transaction must actually block on the first advisory lock"
      );
      release.resolve();
      const one = await bounded(firstResult);
      assert(!("error" in one), "First overlapping writer must commit");
      const two = await bounded(secondResult);
      assert(
        two.error instanceof AdminServiceError && two.error.status === 409
      );
      assert(
        nativeCodes.slice(codeStart).includes("40001"),
        "Real PostgreSQL serialization failure must be translated to 409"
      );
      const after = await state();
      assert.equal(after.audit_count, before.audit_count + 1);
      assert.equal(after.settings_count, 1);
      assert.deepEqual(after.value, desired);
      overlapEvidence.push({
        initialRowPresent: present,
        isolation,
        advisoryBlocked: blocked,
        settingsRowLockStatementExecuted,
        serializationCode: "40001",
      });
    } finally {
      release.resolve();
      await bounded(firstResult);
      if (secondResult) await bounded(secondResult);
    }
  }
  await check(
    "gated existing-row overlap proves SERIALIZABLE plus real advisory/settings row locks and 40001-to-409",
    () => overlap(true)
  );
  await check(
    "gated absent singleton insert contention commits exactly one settings row/audit and rejects second 409",
    () => overlap(false)
  );
  await check(
    "lost acknowledgement then identical and changed request-ID replay reject409; actual snapshot reconciles",
    async () => {
      await reset(true);
      const before = await state();
      const requestId = randomUUID();
      await assert.rejects(
        (async () => {
          await executeAdminAction(
            pool,
            actors[0],
            action(baseline, desired),
            requestId,
            false
          );
          throw new Error("Simulated lost POST acknowledgement");
        })(),
        /Simulated lost POST acknowledgement/
      );
      const committed = await state();
      assert.equal(committed.audit_count, before.audit_count + 1);
      await conflict(
        executeAdminAction(
          pool,
          actors[0],
          action(baseline, desired),
          requestId,
          false
        )
      );
      await conflict(
        executeAdminAction(
          pool,
          actors[0],
          action(desired, { ...desired, appName: "Changed replay" }),
          requestId,
          false
        )
      );
      assert.deepEqual(await state(), committed);
      assert.deepEqual(
        (await loadAdminSnapshot(pool, actors[0])).settings,
        desired
      );
      assert.deepEqual(
        (await loadAdminSnapshot(pool, actors[1])).settings,
        desired
      );
    }
  );
  for (const [key, value] of Object.entries({
    registrationsOpen: false,
    circleCreationEnabled: false,
    liveStreamingEnabled: false,
    maintenanceMode: true,
    maxUploadMb: 19,
    reportThreshold: 4,
  })) {
    await check(
      `locked setting ${key} remains rejected even with enforcement flag true`,
      async () => {
        await reset(true);
        const before = await state();
        await conflict(
          executeAdminAction(
            pool,
            actors[0],
            action(baseline, { ...baseline, [key]: value }),
            randomUUID(),
            true
          )
        );
        assert.deepEqual(await state(), before);
      }
    );
  }
  await check("incorrect fixture session cannot write", async () => {
    const before = await state();
    await assert.rejects(
      executeAdminAction(
        pool,
        { ...actors[1], sessionFingerprint: "f".repeat(64) },
        action(baseline, desired),
        randomUUID(),
        false
      ),
      error => error instanceof AdminServiceError && error.status === 401
    );
    assert.deepEqual(await state(), before);
  });
  receipt.passed = true;
} catch (error) {
  failure = error;
  console.error(
    error instanceof Error ? error.message : "Local rehearsal failed"
  );
} finally {
  try {
    await Promise.all([runtime?.end(), owner?.end()]);
    receipt.cleanup.poolsClosed = true;
  } catch {
    failure ??= new Error("Local pool cleanup failed");
    receipt.passed = false;
  }
  if (started) {
    try {
      engine("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"]);
      receipt.cleanup.cleanShutdown = true;
    } catch {
      receipt.passed = false;
      failure ??= new Error("Local cluster shutdown failed");
    }
  } else
    receipt.cleanup.cleanShutdown = !existsSync(join(data, "postmaster.pid"));
  // Never delete a still-running data directory; preserve exact cleanup failure.
  if (receipt.cleanup.cleanShutdown) {
    rmSync(cluster, { recursive: true, force: true });
    receipt.cleanup.clusterDeleted = !existsSync(cluster);
  }
  receipt.testCount = tests.filter(test => test.passed).length;
  writeFileSync(
    join(output, "results.json"),
    JSON.stringify(
      {
        ...receipt,
        finishedAt: new Date().toISOString(),
        failure:
          failure instanceof Error
            ? failure.message
            : failure
              ? "Local failure"
              : null,
      },
      null,
      2
    ) + "\n",
    { mode: 0o600 }
  );
}
if (failure) process.exitCode = 1;
else
  console.log(
    `Completed ${receipt.testCount} real PostgreSQL checks; clean shutdown=${receipt.cleanup.cleanShutdown}; cluster deleted=${receipt.cleanup.clusterDeleted}`
  );
