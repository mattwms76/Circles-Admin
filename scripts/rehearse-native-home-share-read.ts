#!/usr/bin/env node
/** SYNTHETIC LOCAL ONLY: no TCP, credentials, provider calls, or migration history replay. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import { nativeHomeReadAvailable } from "../server/admin/native-home-read-guard";
import { nativeCapabilityIssues } from "../server/admin/parity-capabilities";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
assert(
  args.length === 6 &&
    args[0] === "--engine-bin" &&
    args[2] === "--artifacts-dir" &&
    args[4] === "--output-dir"
);
const [bin, artifacts, output] = [args[1]!, args[3]!, args[5]!];
assert(
  [bin, artifacts, output].every(
    path => isAbsolute(path) && !path.includes("://")
  )
);
assert(!existsSync(output), "Output must be a new evidence directory");
mkdirSync(output, { mode: 0o700 });
for (const key of Object.keys(process.env)) delete process.env[key];
Object.assign(process.env, {
  PATH: "/usr/bin:/bin",
  HOME: "/tmp",
  LANG: "C.UTF-8",
});
const engineEnv = {
  ...process.env,
  LD_LIBRARY_PATH: [
    resolve(bin, "../../../x86_64-linux-gnu"),
    resolve(bin, "../../../aarch64-linux-gnu"),
  ].join(":"),
};
const cluster = join(tmpdir(), `circles-home-fixture.${randomUUID()}`);
const data = join(cluster, "data");
const checks: string[] = [];
let started = false;
let owner: Pool | undefined;
let runtime: Pool | undefined;
const sha = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("hex");
const sql = readFileSync(
  join(artifacts, "prepared-native-home-share-read.sql"),
  "utf8"
);
const manifest = JSON.parse(
  readFileSync(join(artifacts, "prepared-manifest.json"), "utf8")
);
assert.equal(sha(sql), manifest.sqlSha256);
const receipt: Record<string, unknown> = {
  scope: "synthetic-disposable-PG17-only",
  productionConnected: false,
  installedHistoryReplayed: false,
  checks,
  sqlSha256: sha(sql),
  sourceHashes: Object.fromEntries(
    [
      "server/admin/native-home-read-guard.ts",
      "server/admin/native-home-read-contract.ts",
      "server/admin/parity-capabilities.ts",
    ].map(path => [path, sha(readFileSync(join(root, path)))])
  ),
};
function local(
  tool: string,
  arguments_: string[],
  input?: string,
  success = true
) {
  const result = spawnSync(join(bin, tool), arguments_, {
    env: engineEnv,
    input,
    encoding: "utf8",
    timeout: 90000,
    maxBuffer: 8 * 1024 * 1024,
  });
  if (success)
    assert.equal(
      result.status,
      0,
      `Local ${tool}: ${result.stderr.slice(-5000)}`
    );
  return result;
}
function psql(text: string, user = "postgres", success = true) {
  return local(
    "psql",
    [
      "-X",
      "-h",
      cluster,
      "-p",
      "55441",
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
    text,
    success
  );
}
async function check(name: string, work: () => Promise<void> | void) {
  await work();
  checks.push(name);
  console.log(`PASS ${name}`);
}
async function snapshot() {
  return (
    await owner!.query(`SELECT jsonb_build_object(
    'functions',(SELECT jsonb_agg(to_jsonb(x) ORDER BY x.oid) FROM (SELECT p.oid,p.proname,p.prosrc,p.proowner,p.proacl,p.proconfig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('circles_admin','circles_app') ORDER BY p.oid LIMIT 128) x),
    'roles',(SELECT jsonb_agg(to_jsonb(x) ORDER BY x.oid) FROM (SELECT oid,rolname,rolsuper,rolcanlogin,rolcreaterole,rolbypassrls,rolinherit FROM pg_roles ORDER BY oid LIMIT 128) x),
    'edges',(SELECT jsonb_agg(to_jsonb(x) ORDER BY x.roleid,x.member) FROM (SELECT * FROM pg_auth_members ORDER BY roleid,member LIMIT 128) x),
    'sessions',(SELECT jsonb_agg(to_jsonb(x) ORDER BY x.fingerprint) FROM (SELECT fingerprint,operator_id,app_id,auth_provider,revoked_at,expires_at FROM circles_admin.sessions LIMIT 64) x),
    'audit',(SELECT count(*) FROM circles_admin.audit)
  ) AS value LIMIT 1`)
  ).rows[0]!.value;
}
try {
  mkdirSync(cluster, { mode: 0o700 });
  const version = local("postgres", ["--version"]).stdout.trim();
  assert.match(version, /PostgreSQL\) 17\./);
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
    `-k ${cluster} -p 55441 -c listen_addresses= -c max_connections=16`,
    "start",
  ]);
  started = true;
  psql(
    "CREATE ROLE postgres LOGIN NOSUPERUSER CREATEROLE BYPASSRLS INHERIT; ALTER DATABASE postgres OWNER TO postgres;",
    "fixture_superuser"
  );
  psql(
    "CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;"
  );
  psql(readFileSync(join(root, "fixtures/circles-current-schema.sql"), "utf8"));
  psql(readFileSync(join(root, "fixtures/supabase-auth.sql"), "utf8"));
  psql(
    readFileSync(
      join(root, "integration/circles-admin-security-install.sql"),
      "utf8"
    )
  );
  const setup = readFileSync(
    join(artifacts, "synthetic-current-native-definitions.sql"),
    "utf8"
  );
  // Drop fixture-only legacy signatures then recreate the exact installed individual bodies.
  // This is not execution of the installed guarded 93 SQL migration.
  psql(
    `DO $$ DECLARE f record; BEGIN FOR f IN SELECT p.oid::regprocedure AS signature FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='circles_admin' AND p.proname LIKE 'native\\_%' ESCAPE '\\' AND p.proname <> 'native_append_audit' LIMIT 32 LOOP EXECUTE 'DROP FUNCTION '||f.signature; END LOOP; END $$;\n` +
      setup,
    "fixture_superuser"
  );
  psql("ALTER TABLE circles_app.users FORCE ROW LEVEL SECURITY;");
  const options = {
    host: cluster,
    port: 55441,
    database: "postgres",
    max: 4,
    connectionTimeoutMillis: 5000,
    statement_timeout: 5000,
  };
  owner = new Pool({ ...options, user: "postgres" });
  runtime = new Pool({ ...options, user: "circles_admin_runtime" });
  owner.on("error", () => {
    receipt.poolError = true;
    process.exitCode = 1;
  });
  runtime.on("error", () => {
    receipt.poolError = true;
    process.exitCode = 1;
  });
  receipt.installer =
    "existing initdb fixture_superuser; postgres schema owner remains NOSUPERUSER, and all role grants are preserved";
  await check("private mode0700 socket and no TCP listener", async () => {
    assert.equal(
      (await owner!.query("SHOW listen_addresses")).rows[0]!.listen_addresses,
      ""
    );
  });
  const actor = randomUUID();
  const fp = "a".repeat(64);
  const app = "home-fixture-app";
  await owner.query(`INSERT INTO circles_app.users(id,"openId",name,role) VALUES(9101,'home-fixture-owner','Synthetic Owner','admin'),(9102,'home-fixture-member','Synthetic Member','user');
    INSERT INTO circles_app.circles(id,"ownerId",name,description,category,privacy,"welcomeMessage",rules) VALUES(9101,9101,'Synthetic Home','Synthetic','Books','private','Synthetic welcome','[]'),(9102,9101,'Foreign Home','Synthetic','Books','private','','[]');
    INSERT INTO circles_app.memberships("circleId","userId",role) VALUES(9101,9101,'owner'),(9101,9102,'member');`);
  await owner.query(
    `INSERT INTO circles_admin.operators(id,name,email,open_id,role,status) VALUES($1,'Synthetic Owner','home@example.invalid','home-fixture-owner','admin','active')`,
    [actor]
  );
  await owner.query(
    `INSERT INTO circles_admin.sessions(fingerprint,operator_id,app_id,expires_at) VALUES($1,$2,$3,now()+interval '1 hour')`,
    [fp, actor, app]
  );
  const values = [actor, "home-fixture-owner", fp, app, 9101];
  const homeRead =
    "SELECT circles_admin.native_circle_home_read($1::uuid,$2::text,$3::text,$4::text,$5::integer) AS home LIMIT 1";
  const scopeRead =
    "SELECT circles_admin.scoped_read_allowed($1::uuid,$2::text,$3::text,$4::text,'circle',$5::integer,'moderator') AS allowed LIMIT 1";
  await check(
    "stored actual UPDATE Home body fingerprint and optional guard false before preparation",
    async () => {
      const current = (
        await owner!.query(
          "SELECT md5(prosrc) AS body FROM pg_proc WHERE oid='circles_admin.native_circle_home_read(uuid,text,text,text,integer)'::regprocedure LIMIT 1"
        )
      ).rows[0]!.body;
      assert.equal(current, manifest.currentHomeBodyMd5);
      assert.equal(await nativeHomeReadAvailable(runtime!), false);
      assert.deepEqual(await nativeCapabilityIssues(runtime!), []);
      receipt.beforeOptionalHelperNativeWriteIssues = [];
    }
  );
  const before = await snapshot();
  await check(
    "intentional exact installed body mismatch rolls back with no catalog/history change",
    async () => {
      const rejected = psql(
        sql.replaceAll(manifest.currentHomeBodyMd5, "0".repeat(32)),
        "postgres",
        false
      );
      assert.notEqual(rejected.status, 0);
      assert.match(
        rejected.stderr,
        /exact installed native fingerprint mismatch/
      );
      assert.deepEqual(await snapshot(), before);
    }
  );
  await check(
    "unprivileged owner fails closed without any role elevation",
    async () => {
      const rejected = psql(sql, "postgres", false);
      assert.notEqual(rejected.status, 0);
      assert.match(rejected.stderr, /already privileged installer/);
      assert.deepEqual(await snapshot(), before);
    }
  );
  await check(
    "interruption after both function DDL statements completely rolls back",
    async () => {
      const interrupted = sql.replace(
        "DO $home_postflight$",
        "DO $$ BEGIN RAISE EXCEPTION 'fixture interrupt after Home DDL'; END $$;\nDO $home_postflight$"
      );
      assert.notEqual(interrupted, sql);
      const rejected = psql(interrupted, "fixture_superuser", false);
      assert.notEqual(rejected.status, 0);
      assert.match(rejected.stderr, /fixture interrupt after Home DDL/);
      assert.deepEqual(await snapshot(), before);
    }
  );
  await check(
    "exact prepared successor installs locally without role/grant/RLS relaxation",
    () => {
      psql(sql, "fixture_superuser");
    }
  );
  await check(
    "prepared guard true and unchanged write actor body",
    async () => {
      assert.equal(await nativeHomeReadAvailable(runtime!), true);
      assert.equal(
        (
          await owner!.query(
            "SELECT md5(prosrc) AS body FROM pg_proc WHERE oid='circles_admin.native_require_actor(uuid,text,text,text)'::regprocedure LIMIT 1"
          )
        ).rows[0]!.body,
        manifest.currentWriteActorBodyMd5
      );
      const after = await snapshot();
      assert.deepEqual(after.roles, before.roles);
      assert.deepEqual(after.edges, before.edges);
      assert.deepEqual(after.sessions, before.sessions);
      assert.equal(after.audit, before.audit);
      assert.deepEqual(
        after.functions.filter(
          (f: { proname: string }) =>
            ![
              "native_circle_home_read",
              "native_require_home_read_actor",
            ].includes(f.proname)
        ),
        before.functions.filter(
          (f: { proname: string }) => f.proname !== "native_circle_home_read"
        )
      );
    }
  );
  await check(
    "two simultaneous same-actor scoped Home readers finish without lock upgrade deadlock",
    async () => {
      const a = await runtime!.connect();
      const b = await runtime!.connect();
      try {
        await Promise.all([a.query("BEGIN"), b.query("BEGIN")]);
        assert((await a.query(scopeRead, values)).rows[0]!.allowed);
        assert((await b.query(scopeRead, values)).rows[0]!.allowed);
        const both = await Promise.all([
          a.query(homeRead, values),
          b.query(homeRead, values),
        ]);
        assert(
          both.every(
            result =>
              result.rows[0]!.home.welcomeMessage === "Synthetic welcome"
          )
        );
        await Promise.all([a.query("COMMIT"), b.query("COMMIT")]);
      } finally {
        await a.query("ROLLBACK");
        await b.query("ROLLBACK");
        a.release();
        b.release();
      }
    }
  );
  await check(
    "read rollback releases SHARE authority and leaves data/audit unchanged",
    async () => {
      const state = await snapshot();
      const reader = await runtime!.connect();
      const writer = await owner!.connect();
      try {
        await reader.query("BEGIN");
        await reader.query(homeRead, values);
        await reader.query("ROLLBACK");
        await writer.query("BEGIN; SET LOCAL lock_timeout='150ms'");
        await writer.query(
          "SELECT id FROM circles_app.circles WHERE id=9101 FOR UPDATE LIMIT 1"
        );
        await writer.query("ROLLBACK");
        assert.deepEqual(await snapshot(), state);
      } finally {
        await reader.query("ROLLBACK");
        await writer.query("ROLLBACK");
        reader.release();
        writer.release();
      }
    }
  );
  async function rejects(values_: unknown[], pattern = /NATIVE_FORBIDDEN/) {
    await assert.rejects(runtime!.query(homeRead, values_), pattern);
  }
  await check(
    "wrong app, fingerprint, openId and foreign/nonexistent circle exclusion",
    async () => {
      await rejects([actor, "home-fixture-owner", fp, "foreign-app", 9101]);
      await rejects([actor, "home-fixture-owner", "b".repeat(64), app, 9101]);
      await rejects([actor, "wrong-owner", fp, app, 9101]);
      await rejects([...values.slice(0, 4), 9102]);
      await rejects([...values.slice(0, 4), 99999], /NATIVE_NOT_FOUND/);
    }
  );
  await check(
    "demotion before read denies; reader-first operator/source/member demotion waits then is observed",
    async () => {
      for (const change of [
        [
          "UPDATE circles_admin.operators SET role='analyst' WHERE id=$1",
          [actor],
          "UPDATE circles_admin.operators SET role='admin' WHERE id=$1",
          [actor],
        ],
        [
          'UPDATE circles_app.memberships SET role=\'member\' WHERE "circleId"=9101 AND "userId"=9101',
          [],
          'UPDATE circles_app.memberships SET role=\'owner\' WHERE "circleId"=9101 AND "userId"=9101',
          [],
        ],
      ] as const) {
        const reader = await runtime!.connect();
        const writer = await owner!.connect();
        try {
          await reader.query("BEGIN");
          await reader.query(homeRead, values);
          await writer.query("BEGIN; SET LOCAL lock_timeout='150ms'");
          await assert.rejects(
            writer.query(change[0], [...change[1]]),
            /lock timeout/
          );
          await writer.query("ROLLBACK");
          await reader.query("COMMIT");
          await owner!.query(change[0], [...change[1]]);
          await rejects(values);
          await owner!.query(change[2], [...change[3]]);
        } finally {
          await reader.query("ROLLBACK");
          await writer.query("ROLLBACK");
          reader.release();
          writer.release();
        }
      }
      const reader = await runtime!.connect();
      const writer = await owner!.connect();
      try {
        await reader.query("BEGIN");
        await reader.query(homeRead, values);
        await writer.query("BEGIN; SET LOCAL lock_timeout='150ms'");
        await assert.rejects(
          writer.query(
            "UPDATE circles_app.users SET role='user' WHERE id=9101"
          ),
          /lock timeout/
        );
        await writer.query("ROLLBACK");
        await reader.query("COMMIT");
      } finally {
        await reader.query("ROLLBACK");
        await writer.query("ROLLBACK");
        reader.release();
        writer.release();
      }
    }
  );
  await check(
    "revoked, expired and provider-tagged sessions deny",
    async () => {
      for (const set of [
        "revoked_at=now()",
        "created_at=now()-interval '1 hour',expires_at=now()-interval '1 second'",
        "auth_provider='supabase'",
      ]) {
        await owner!.query(
          `UPDATE circles_admin.sessions SET ${set} WHERE fingerprint=$1`,
          [fp]
        );
        await rejects(values);
        await owner!.query(
          "UPDATE circles_admin.sessions SET revoked_at=NULL,expires_at=now()+interval '1 hour',auth_provider='manus' WHERE fingerprint=$1",
          [fp]
        );
      }
    }
  );
  await check(
    "internal helper inaccessible directly to runtime and source writes remain denied",
    async () => {
      await assert.rejects(
        runtime!.query(
          "SELECT * FROM circles_admin.native_require_home_read_actor($1,$2,$3,$4) LIMIT 1",
          values.slice(0, 4)
        ),
        /permission denied/
      );
      await assert.rejects(
        runtime!.query(
          "UPDATE circles_app.circles SET \"welcomeMessage\"='forbidden' WHERE id=9101"
        ),
        /permission denied/
      );
    }
  );
  await check(
    "absence does not create optional helper write readiness issue; installed helper is not an unknown callable",
    async () => {
      const issues = await nativeCapabilityIssues(runtime!);
      receipt.nativeCapabilityIssues = issues;
      assert(
        !issues.some(issue => issue.includes("native_require_home_read_actor"))
      );
      assert(
        !issues.includes("Native executor owns an unexpected callable helper")
      );
    }
  );
  await check(
    "already-applied successor replay refuses with complete rollback",
    async () => {
      const state = await snapshot();
      const rejected = psql(sql, "fixture_superuser", false);
      assert.notEqual(rejected.status, 0);
      assert.match(rejected.stderr, /already exists/);
      assert.deepEqual(await snapshot(), state);
    }
  );
  receipt.success = true;
} catch (error) {
  receipt.success = false;
  receipt.error = error instanceof Error ? error.message : String(error);
  console.error(receipt.error);
  process.exitCode = 1;
} finally {
  await runtime?.end();
  await owner?.end();
  if (started) {
    const shutdown = local(
      "pg_ctl",
      ["-D", data, "-m", "fast", "stop"],
      undefined,
      false
    );
    receipt.cleanShutdown = shutdown.status === 0;
    if (shutdown.status !== 0) process.exitCode = 1;
  }
  rmSync(cluster, { recursive: true, force: true });
  receipt.clusterRemoved = !existsSync(cluster);
  writeFileSync(
    join(output, "results.json"),
    JSON.stringify(receipt, null, 2) + "\n"
  );
}
