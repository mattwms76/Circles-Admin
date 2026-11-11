#!/usr/bin/env node
/** Synthetic local PG17 only; no installed native SQL replay or native actions. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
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
import { Pool, type PoolClient } from "pg";
import { loadDataPage } from "./parity-service";
import { cachedSourceReadiness } from "./source-readiness";
import { unscopedReadAuthorityAvailable } from "./unscoped-read-authority";
import type {
  AdminIdentity,
  AdminTransactionalPool,
  QueryResult,
} from "./types";

const args = process.argv.slice(2);
assert(
  args.length === 6 &&
    args[0] === "--engine-bin" &&
    args[2] === "--output-dir" &&
    args[4] === "--prepared-sql" &&
    isAbsolute(args[1]!) &&
    isAbsolute(args[3]!) &&
    isAbsolute(args[5]!)
);
assert(!args.some(arg => arg.includes("://")), "No network targets accepted");
const bin = args[1]!;
const output = args[3]!;
assert(!existsSync(output), "Evidence directory must be NEW");
for (const name of ["postgres", "initdb", "pg_ctl", "psql"])
  assert(existsSync(join(bin, name)));
// Clear inherited provider/database/signing variables, not merely known names.
for (const key of Object.keys(process.env)) delete process.env[key];
const appId = "authority-synthetic-pg17";
Object.assign(process.env, {
  PATH: "/usr/bin:/bin",
  HOME: tmpdir(),
  LANG: "C.UTF-8",
  MANUS_PROJECT_ID: appId,
});
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const engineEnv = {
  ...process.env,
  LD_LIBRARY_PATH: [
    resolve(bin, "../../../aarch64-linux-gnu"),
    resolve(bin, "../../../x86_64-linux-gnu"),
  ].join(":"),
};
const cluster = mkdtempSync(join(tmpdir(), "circles-authority-pg17."));
const data = join(cluster, "data");
mkdirSync(output, { mode: 0o700 });
const sqlPath = args[5]!;
const sql = readFileSync(sqlPath, "utf8");
const sha256 = (bytes: string | Buffer) =>
  createHash("sha256").update(bytes).digest("hex");
const checks: string[] = [];
const receipt: Record<string, unknown> = {
  scope: "synthetic-local-PG17-only",
  preparedSqlSha256: sha256(sql),
  productionAccessed: false,
  nativeActionsCalled: false,
  installedSQL93Replayed: false,
  installedIndexSQL2abReplayed: false,
  structuralReadinessSeam:
    "per-read fixture cache ready=true; real runtime helper, authority, projections and counts; not a native/catalog readiness proof",
  checks,
};
let started = false;
let owner: Pool | undefined;
let runtime: Pool | undefined;
function local(
  tool: string,
  arguments_: string[],
  input?: string,
  expected = true
) {
  const result = spawnSync(join(bin, tool), arguments_, {
    env: engineEnv,
    input,
    encoding: "utf8",
    timeout: 60000,
    maxBuffer: 8 * 1024 * 1024,
  });
  if (expected)
    assert(
      result.status === 0 && !result.error,
      `${tool} failed: ${result.stderr.slice(-3000)}`
    );
  return result;
}
function psql(input: string, user = "postgres", expected = true) {
  return local(
    "psql",
    [
      "-X",
      "-h",
      cluster,
      "-p",
      "55439",
      "-U",
      user,
      "-d",
      "postgres",
      "-v",
      "ON_ERROR_STOP=1",
      "-q",
      "-t",
      "-A",
    ],
    input,
    expected
  );
}
async function check(label: string, work: () => Promise<void> | void) {
  await work();
  checks.push(label);
  console.log(`PASS ${label}`);
}
const operatorId = "b8589257-97e2-4f01-951b-c41bba158f67";
const openId = "authority-synthetic-reader";
const fingerprint = "b".repeat(64);
const actor: AdminIdentity = {
  id: "901",
  operatorId,
  openId,
  role: "admin",
  name: "Synthetic",
  email: "synthetic@example.invalid",
  isPlatformAdmin: true,
  sessionFingerprint: fingerprint,
  expiresAt: new Date(Date.now() + 3600000),
};
function gate() {
  let reach!: () => void;
  let release!: () => void;
  const reached = new Promise<void>(resolve => {
    reach = resolve;
  });
  const released = new Promise<void>(resolve => {
    release = resolve;
  });
  return { reached, released, reach, release };
}
async function bounded<T>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("Interleaving gate timed out")),
          5000
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
async function waitForLock(pid: number) {
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline) {
    const result = await owner!.query(
      "SELECT wait_event_type, cardinality(pg_catalog.pg_blocking_pids(pid)) AS blockers FROM pg_catalog.pg_stat_activity WHERE pid=$1 LIMIT 1",
      [pid]
    );
    if (
      result.rows[0]?.wait_event_type === "Lock" &&
      Number(result.rows[0]?.blockers) > 0
    )
      return;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error("Expected a real PostgreSQL lock wait");
}
type Scenario = {
  table: string;
  projection: string;
  count: string;
  mutation: string;
  denied: boolean;
  private: boolean;
};
const scenarios: Scenario[] = [
  {
    table: "posts",
    projection: 'SELECT p.id, p."authorId"',
    count: "SELECT count(*)::int AS total FROM circles_app.posts",
    mutation: "UPDATE circles_app.users SET role='user' WHERE id=901",
    denied: false,
    private: true,
  },
  {
    table: "streams",
    projection: "SELECT s.id, s.title",
    count: "SELECT count(*)::int AS total FROM circles_app.streams",
    mutation: "UPDATE circles_app.users SET role='user' WHERE id=901",
    denied: false,
    private: true,
  },
  {
    table: "users",
    projection: "SELECT u.id",
    count: "SELECT count(*)::int AS total\n         FROM circles_app.users",
    mutation: `UPDATE circles_admin.operators SET role='analyst' WHERE id='${operatorId}'`,
    denied: true,
    private: false,
  },
  {
    table: "profiles",
    projection: 'SELECT p."userId"',
    count: "SELECT count(*)::int AS total FROM circles_app.profiles",
    mutation: `UPDATE circles_admin.sessions SET revoked_at=now() WHERE fingerprint='${fingerprint}'`,
    denied: true,
    private: false,
  },
];
async function restore() {
  await owner!.query(`UPDATE circles_app.users SET role='admin' WHERE id=901;
    UPDATE circles_admin.operators SET role='admin',status='active' WHERE id='${operatorId}';
    UPDATE circles_admin.sessions SET revoked_at=NULL WHERE fingerprint='${fingerprint}';`);
}
function load(
  scenario: Scenario,
  boundary?: { needle: string; gate: ReturnType<typeof gate> },
  trackPid?: (pid: number) => void
) {
  let connected = false;
  let projectionSeen = false;
  const pool: AdminTransactionalPool = {
    query: async (text, values) => {
      assert(!connected, "Final reads must not resume through pool.query");
      return runtime!.query(text, values as unknown[]) as Promise<never>;
    },
    connect: async () => {
      connected = true;
      const client = await runtime!.connect();
      if (trackPid)
        trackPid(
          Number(
            (await client.query("SELECT pg_backend_pid() AS pid LIMIT 1"))
              .rows[0].pid
          )
        );
      return {
        query: async <R extends Record<string, unknown>>(
          text: string,
          values?: readonly unknown[]
        ): Promise<QueryResult<R>> => {
          if (text.includes(scenario.projection)) projectionSeen = true;
          if (boundary && text.includes(boundary.needle)) {
            boundary.gate.reach();
            await bounded(boundary.gate.released);
          }
          return client.query(text, values as unknown[]) as Promise<
            QueryResult<R>
          >;
        },
        release: () => client.release(),
      };
    },
  };
  // Only structural catalog readiness is synthetic. No authority is cached.
  void cachedSourceReadiness(pool, async () => ({ ready: true }));
  return {
    pending: loadDataPage(pool, actor, { table: scenario.table, limit: 20 }),
    projectionSeen: () => projectionSeen,
  };
}
async function expectAfterMutation(scenario: Scenario) {
  const probe = load(scenario);
  if (scenario.denied) {
    await assert.rejects(
      probe.pending,
      (error: { status?: number }) => error.status === 403
    );
    assert.equal(probe.projectionSeen(), false);
  } else {
    const page = await probe.pending;
    assert.equal(page.total, 0);
    assert.deepEqual(page.rows, []);
  }
}
async function readerFirst(scenario: Scenario, stage: "projection" | "count") {
  await restore();
  const boundary = gate();
  const probe = load(scenario, {
    needle: stage === "projection" ? scenario.projection : scenario.count,
    gate: boundary,
  });
  const writer = await owner!.connect();
  let mutation: Promise<unknown> | undefined;
  try {
    await bounded(boundary.reached);
    await writer.query("BEGIN; SET LOCAL lock_timeout='8s'");
    const pid = Number(
      (await writer.query("SELECT pg_backend_pid() AS pid LIMIT 1")).rows[0].pid
    );
    mutation = writer.query(scenario.mutation);
    await waitForLock(pid);
    boundary.release();
    const page = await probe.pending;
    assert(
      page.rows.length > 0 && Number(page.total) > 0,
      "Reader must complete projection AND count while authority held"
    );
    if (scenario.private) assert.equal(page.total, 1);
    await mutation;
    await writer.query("COMMIT");
    await expectAfterMutation(scenario);
  } finally {
    boundary.release();
    await probe.pending.catch(() => undefined);
    await mutation?.catch(() => undefined);
    await writer.query("ROLLBACK").catch(() => undefined);
    writer.release();
  }
}
async function writerFirst(scenario: Scenario) {
  await restore();
  const writer = await owner!.connect();
  let pending: Promise<unknown> | undefined;
  try {
    await writer.query("BEGIN; SET LOCAL lock_timeout='8s'");
    await writer.query(scenario.mutation);
    let resolvePid!: (pid: number) => void;
    const readerPid = new Promise<number>(resolve => {
      resolvePid = resolve;
    });
    const probe = load(scenario, undefined, resolvePid);
    pending = probe.pending;
    // Attach a rejection handler before the writer commits a revocation.
    void pending.catch(() => undefined);
    await waitForLock(await bounded(readerPid));
    await writer.query("COMMIT");
    if (scenario.denied) {
      await assert.rejects(
        probe.pending,
        (error: { status?: number }) => error.status === 403
      );
      assert.equal(probe.projectionSeen(), false);
    } else {
      const page = await probe.pending;
      assert.equal(page.total, 0);
      assert.deepEqual(page.rows, []);
    }
  } finally {
    await writer.query("ROLLBACK").catch(() => undefined);
    await pending?.catch(() => undefined);
    writer.release();
  }
}
async function catalog(client: PoolClient) {
  return (
    await client.query(`SELECT jsonb_build_object(
    'policies',(SELECT jsonb_agg(to_jsonb(p) ORDER BY schemaname,tablename,policyname) FROM (SELECT schemaname,tablename,policyname,permissive,roles,cmd,qual,with_check FROM pg_catalog.pg_policies WHERE schemaname IN ('circles_admin','circles_app') LIMIT 256) p),
    'grants',(SELECT jsonb_agg(to_jsonb(r) ORDER BY nspname,relname,attnum) FROM (SELECT n.nspname,c.relname,c.relacl,a.attnum,a.attacl FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped WHERE n.nspname IN ('circles_admin','circles_app') AND c.relkind='r' LIMIT 512) r)
    ) AS facts LIMIT 1`)
  ).rows[0].facts;
}
try {
  const version = local("postgres", ["--version"]).stdout.trim();
  assert(/PostgreSQL\) 17\./.test(version));
  receipt.postgresVersion = version;
  local("initdb", [
    "-D",
    data,
    "-U",
    "fixture_superuser",
    "--auth=trust",
    "--no-locale",
    "--encoding=UTF8",
  ]);
  local("pg_ctl", [
    "-D",
    data,
    "-l",
    join(cluster, "server.log"),
    "-o",
    `-k ${cluster} -p 55439 -c listen_addresses= -c max_connections=16`,
    "start",
  ]);
  started = true;
  await check("Unix socket only; no TCP listener", () => {
    assert.equal(
      psql("SHOW listen_addresses", "fixture_superuser").stdout.trim(),
      ""
    );
  });
  psql(
    "CREATE ROLE postgres LOGIN NOSUPERUSER CREATEROLE BYPASSRLS INHERIT; ALTER DATABASE postgres OWNER TO postgres; GRANT pg_read_all_stats TO postgres;",
    "fixture_superuser"
  );
  psql(
    "CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;"
  );
  psql(readFileSync(join(root, "fixtures/circles-current-schema.sql"), "utf8"));
  psql(readFileSync(join(root, "fixtures/supabase-auth.sql"), "utf8"));
  const installer = readFileSync(
    join(root, "integration/circles-admin-security-install.sql")
  );
  assert.equal(
    sha256(installer),
    "db5ba7c69e8b4e403359c8721c2aa7791e0b79c21245d82d2fae37855c5a44e5"
  );
  psql(installer.toString());
  const options = {
    host: cluster,
    port: 55439,
    database: "postgres",
    connectionTimeoutMillis: 5000,
    max: 3,
  };
  owner = new Pool({ ...options, user: "postgres" });
  runtime = new Pool({ ...options, user: "circles_admin_runtime" });
  const client = await owner.connect();
  try {
    const before = await catalog(client);
    await check(
      "exact PREPARED SQL installs; table grants and original source/admin policies unchanged",
      async () => {
        await client.query(sql);
        assert.deepEqual(await catalog(client), before);
      }
    );
    await check("replay refuses existing helper without replacing it", () => {
      const result = psql(sql, "postgres", false);
      assert.notEqual(result.status, 0);
      assert(result.stderr.includes("already exists"));
    });
  } finally {
    client.release();
  }
  await check("runtime accepts exact new helper capability", async () => {
    assert.equal(await unscopedReadAuthorityAvailable(runtime!), true);
  });
  await check("runtime still cannot directly lock source users", async () => {
    await assert.rejects(
      runtime!.query("SELECT id FROM circles_app.users LIMIT 1 FOR SHARE")
    );
  });
  await check("public caller cannot execute helper", () => {
    assert.notEqual(
      psql(
        "SET ROLE anon; SELECT circles_admin.unscoped_read_allowed(NULL,NULL,NULL,NULL)",
        "postgres",
        false
      ).status,
      0
    );
  });
  await owner.query(`INSERT INTO circles_app.users (id,"openId",name,role) VALUES (901,'${openId}','Synthetic reader','admin'),(902,'synthetic-subject','Synthetic subject','user');
    INSERT INTO circles_app.profiles (id,"userId",name,handle,bio,avatar) VALUES (901,901,'Synthetic reader','authority_reader','Synthetic only',''),(902,902,'Synthetic subject','authority_subject','Synthetic only','');
    INSERT INTO circles_app.circles (id,"ownerId",name,description,category,privacy) VALUES (903,902,'Private fixture','Only synthetic','Test','private');
    INSERT INTO circles_app.posts (id,"authorId","circleId",text,"mediaType") VALUES (904,902,903,'Private fixture post','text');
    INSERT INTO circles_app.streams (id,"hostId",title,"circleId",status) VALUES (905,902,'Private fixture stream',903,'live');
    INSERT INTO circles_admin.operators (id,name,email,open_id,role) VALUES ('${operatorId}','Synthetic reader','synthetic@example.invalid','${openId}','admin');
    INSERT INTO circles_admin.sessions (fingerprint,operator_id,app_id,expires_at) VALUES ('${fingerprint}','${operatorId}','${appId}',now()+interval '1 hour');`);
  for (const scenario of scenarios) {
    await check(
      `writer-first ${scenario.table}: lock wait then current authority/flags deny private projection/count`,
      () => writerFirst(scenario)
    );
    for (const stage of ["projection", "count"] as const)
      await check(
        `reader-first ${scenario.table}: demotion/revocation blocks through final ${stage}, next read loses authority`,
        () => readerFirst(scenario, stage)
      );
  }
  await restore();
  await check("wrong app is denied by the helper", async () => {
    const result = await runtime!.query(
      "SELECT circles_admin.unscoped_read_allowed($1,$2,$3,$4) AS allowed LIMIT 1",
      [operatorId, openId, fingerprint, "wrong-app"]
    );
    assert.equal(result.rows[0].allowed, false);
  });
  await check(
    "unlinked Manus operator keeps original public unscoped directory policy",
    async () => {
      await owner!.query(
        `UPDATE circles_admin.operators SET open_id='unlinked-synthetic' WHERE id='${operatorId}'`
      );
      const pool: AdminTransactionalPool = runtime!;
      void cachedSourceReadiness(pool, async () => ({ ready: true }));
      const result = await loadDataPage(
        pool,
        { ...actor, openId: "unlinked-synthetic" },
        { table: "profiles" }
      );
      assert(result.rows.length > 0);
    }
  );
  receipt.ok = true;
} catch (error) {
  receipt.ok = false;
  receipt.error =
    error instanceof Error ? error.message : "Synthetic rehearsal failed";
  process.exitCode = 1;
  console.error(receipt.error);
} finally {
  await Promise.allSettled([owner?.end(), runtime?.end()]);
  if (started) {
    const stopped = local(
      "pg_ctl",
      ["-D", data, "-m", "fast", "stop"],
      undefined,
      false
    );
    receipt.cleanShutdown = stopped.status === 0;
    if (stopped.status !== 0) process.exitCode = 1;
  }
  if (receipt.cleanShutdown === true || !started)
    rmSync(cluster, { recursive: true, force: true });
  receipt.clusterRemoved = !existsSync(cluster);
  if (!receipt.clusterRemoved) process.exitCode = 1;
  receipt.sourceSha256 = Object.fromEntries(
    [
      "server/admin/parity-service.ts",
      "server/admin/unscoped-read-authority.ts",
      "server/admin/unscoped-read-authority.pg17.ts",
    ].map(path => [path, sha256(readFileSync(join(root, path)))])
  );
  writeFileSync(
    join(output, "receipt.json"),
    JSON.stringify(receipt, null, 2) + "\n"
  );
  console.log(
    `Authority PG17 rehearsal: ${checks.length} groups, cleanup=${receipt.clusterRemoved}, ok=${receipt.ok}`
  );
}
