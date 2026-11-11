#!/usr/bin/env node
/** LOCAL ONLY. No DSN, production data, provider calls, TCP listeners or dependency installs. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Pool as PgPool } from "pg";
import type { AdminIdentity } from "../server/admin/types";
import type { NativeAction } from "../shared/parity";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
if (
  (args.length !== 4 && args.length !== 6) ||
  args[0] !== "--engine-bin" ||
  args[2] !== "--output-dir" ||
  !isAbsolute(args[1]!) ||
  !isAbsolute(args[3]!) ||
  args.some(arg => arg.includes("://")) ||
  (args.length === 6 &&
    (args[4] !== "--artifacts-dir" || !isAbsolute(args[5]!)))
) {
  throw new Error(
    "Only --engine-bin /absolute/pg17/bin --output-dir /absolute/NEW-directory [--artifacts-dir /absolute/private-artifacts] are accepted"
  );
}
const remediation =
  args[5] ?? resolve(root, "../remediation/circles-database-parity-20261111");
const bin = args[1]!;
const output = args[3]!;
assert(!existsSync(output), "Evidence directory must be NEW");
mkdirSync(output, { mode: 0o700 });
chmodSync(output, 0o700);
for (const key of Object.keys(process.env)) delete process.env[key];
const appId = "circles-admin-database-parity-fixture";
Object.assign(process.env, {
  PATH: "/usr/bin:/bin",
  HOME: tmpdir(),
  LANG: "C.UTF-8",
  MANUS_PROJECT_ID: appId,
  MANUS_JWT_SECRET:
    "database-parity-fixture-secret-no-production-or-provider-access",
});
const engineEnv = {
  ...process.env,
  LD_LIBRARY_PATH: [
    resolve(bin, "../../../x86_64-linux-gnu"),
    resolve(bin, "../../../aarch64-linux-gnu"),
  ].join(":"),
};
// No resources are allocated until the protected setup boundary below.
const cluster = join(tmpdir(), `circles-admin-rehearsal.${randomUUID()}`);
const data = join(cluster, "data");
const sqlPath = join(remediation, "native/native-app-binding.sql");
let payload = "";
let manifest: {
  sqlSha256: string;
  nativeLegacyFingerprints: { proname: string; body_md5: string }[];
};
const sha256 = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("hex");
const checks: string[] = [];
let owner: PgPool | undefined;
let runtime: PgPool | undefined;
let started = false;
const receipt: Record<string, unknown> = {
  scope: "synthetic-disposable-PG17-fixture-only",
  productionConnected: false,
  productionChanged: false,
  proposalSha256: null,
  startedAt: new Date().toISOString(),
  checks,
  sourceSha256: {},
};
function local(
  tool: string,
  arguments_: string[],
  input?: string,
  expectSuccess = true
) {
  const result = spawnSync(join(bin, tool), arguments_, {
    env: engineEnv,
    input,
    encoding: "utf8",
    timeout: 90000,
    maxBuffer: 8 * 1024 * 1024,
  });
  if (expectSuccess && (result.error || result.status !== 0))
    throw new Error(`Local ${tool} failed: ${result.stderr.slice(-6000)}`);
  return result;
}
function psql(sql: string, user = "postgres", expectSuccess = true) {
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
    sql,
    expectSuccess
  );
}
async function check(name: string, work: () => Promise<void> | void) {
  await work();
  checks.push(name);
  console.log(`PASS ${name}`);
}
function identifier(value: string) {
  return `"${value.replaceAll('"', '""')}"`;
}
async function metadata() {
  assert(owner);
  return (
    await owner.query(`SELECT jsonb_build_object(
    'functions',(SELECT jsonb_agg(to_jsonb(x) ORDER BY x.schema_name,x.proname,x.argtypes) FROM (SELECT n.nspname AS schema_name,p.proname,oidvectortypes(p.proargtypes) AS argtypes,p.prosrc,p.proowner,p.proacl,p.prosecdef,p.proconfig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('circles_admin','circles_app') LIMIT 128) x),
    'grants',(SELECT jsonb_agg(to_jsonb(x) ORDER BY x.schema_name,x.relname,x.attnum) FROM (SELECT n.nspname AS schema_name,c.relname,c.relowner,c.relacl,c.relrowsecurity,c.relforcerowsecurity,a.attnum,a.attacl FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped WHERE n.nspname IN ('circles_admin','circles_app') AND c.relkind='r' LIMIT 512) x),
    'policies',(SELECT jsonb_agg(to_jsonb(x) ORDER BY x.schemaname,x.tablename,x.policyname) FROM (SELECT schemaname,tablename,policyname,permissive,roles,cmd,qual,with_check FROM pg_policies WHERE schemaname IN ('circles_admin','circles_app') LIMIT 256) x),
    'edges',(SELECT jsonb_agg(to_jsonb(x) ORDER BY x.roleid,x.member,x.grantor) FROM (SELECT roleid,member,grantor,admin_option,inherit_option,set_option FROM pg_auth_members LIMIT 64) x)
  ) AS snapshot LIMIT 1`)
  ).rows[0]!.snapshot;
}
async function history() {
  assert(owner);
  return (
    await owner.query(`SELECT jsonb_build_object(
    'sessions',(SELECT jsonb_agg(to_jsonb(x) ORDER BY x.fingerprint) FROM (SELECT fingerprint,operator_id,app_id,expires_at,revoked_at,created_at,auth_provider FROM circles_admin.sessions LIMIT 64) x),
    'audit',(SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM (SELECT id,actor_operator_id,actor_name,actor_role,request_id,action,target_kind,target_id,note,created_at,request_digest,request_metadata FROM circles_admin.audit LIMIT 64) x)
  ) AS state LIMIT 1`)
  ).rows[0]!.state;
}
try {
  payload = readFileSync(sqlPath, "utf8");
  manifest = JSON.parse(
    readFileSync(join(remediation, "native/manifest.json"), "utf8")
  );
  assert.equal(
    sha256(payload),
    manifest.sqlSha256,
    "Exact proposal manifest hash must match"
  );
  receipt.proposalSha256 = sha256(payload);
  receipt.sourceSha256 = Object.fromEntries(
    [
      "server/admin/parity-service.ts",
      "server/admin/parity-capabilities.ts",
      "shared/mobile-schema.generated.ts",
      "server/admin/source-readiness.ts",
      "server/admin/runtime-boundary.ts",
    ].map(path => [path, sha256(readFileSync(join(root, path)))])
  );
  mkdirSync(cluster, { mode: 0o700 });
  chmodSync(cluster, 0o700);
  const version = local("postgres", ["--version"]).stdout.trim();
  receipt.postgresVersion = version;
  assert(/PostgreSQL\) 17\./.test(version), "PG17 only; no PG16 fallback");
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
    `-k ${cluster} -p 55439 -c listen_addresses= -c max_connections=32`,
    "start",
  ]);
  started = true;
  await check("private socket mode0700 and TCP disabled", () => {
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
  psql(
    readFileSync(
      join(
        root,
        "integration/prepared-maintenance-20261027/001_admin_trigger_search_paths.sql"
      ),
      "utf8"
    )
  );
  psql(
    readFileSync(
      join(
        root,
        "integration/prepared-maintenance-20261027/003_consolidate_duplicate_rls.sql"
      ),
      "utf8"
    )
  );
  // Explicit fixture-only reconstruction of current accepted live posture, not replay of old guarded migrations.
  const catalog = JSON.parse(
    readFileSync(join(remediation, "audit/catalog-data.json"), "utf8")
  ) as Record<string, Record<string, unknown>[]>;
  for (const row of catalog["89521cf1a86920d5d1da"]!)
    psql(
      `ALTER TABLE circles_app.${identifier(String(row.table_name))} FORCE ROW LEVEL SECURITY;`
    );
  psql(`ALTER TABLE circles_app.posts ADD CONSTRAINT circles_posts_id_circle_id_db17_key UNIQUE(id,"circleId");
    ALTER TABLE circles_app.circles ADD CONSTRAINT circles_pinned_post_same_circle_db17_fkey FOREIGN KEY("pinnedPostId",id) REFERENCES circles_app.posts(id,"circleId") ON DELETE SET NULL("pinnedPostId");
    CREATE SCHEMA circles_identity AUTHORIZATION postgres; REVOKE ALL ON SCHEMA circles_identity FROM PUBLIC,anon,authenticated,service_role;
    CREATE TABLE circles_identity.provider_links(provider_subject uuid PRIMARY KEY,user_id integer NOT NULL UNIQUE REFERENCES circles_app.users(id),created_at timestamptz NOT NULL DEFAULT clock_timestamp());
    ALTER TABLE circles_identity.provider_links ENABLE ROW LEVEL SECURITY; ALTER TABLE circles_identity.provider_links FORCE ROW LEVEL SECURITY;`);
  // Fixture-only installed catalog reconstruction; never replay or alter migration history.
  const inboxSourcePath = join(remediation, "audit/inbox-source-data.json");
  const inboxBytes = readFileSync(inboxSourcePath);
  assert.equal(
    sha256(inboxBytes),
    "e2f9337d7ce9b94ab833cb226482b306a7f06e6691ac68fae14b7b6429f9007c"
  );
  const inboxSource = JSON.parse(inboxBytes.toString()) as {
    columns: {
      table_name: string;
      column_name: string;
      formatted_type: string;
      default_expression: string;
      attnotnull: boolean;
    }[];
    trigger_function: {
      owner: string;
      proacl: string;
      proconfig: string[];
      prosecdef: boolean;
      body_md5: string;
      definition: string;
    }[];
  };
  assert.equal(inboxSource.columns.length, 2);
  for (const column of inboxSource.columns) {
    assert(["conversations", "messages"].includes(column.table_name));
    assert.equal(column.column_name, "inboxCreatedXid");
    assert.equal(column.formatted_type, "bigint");
    assert.equal(
      column.default_expression,
      "((pg_current_xact_id())::text)::bigint"
    );
    assert.equal(column.attnotnull, true);
    psql(
      `ALTER TABLE circles_app.${identifier(column.table_name)} ADD COLUMN "inboxCreatedXid" bigint NOT NULL DEFAULT ((pg_current_xact_id())::text)::bigint;`
    );
  }
  assert.equal(inboxSource.trigger_function.length, 1);
  const inboxFunction = inboxSource.trigger_function[0]!;
  assert.equal(inboxFunction.owner, "postgres");
  assert.equal(inboxFunction.proacl, "{postgres=X/postgres}");
  assert.deepEqual(inboxFunction.proconfig, ["search_path=pg_catalog"]);
  assert.equal(inboxFunction.prosecdef, false);
  assert.equal(inboxFunction.body_md5, "74170e819017dc1a54b6d075593b7787");
  const literalBody = inboxFunction.definition.match(
    /AS \$function\$([\s\S]*?)\$function\$/
  )?.[1];
  assert(literalBody);
  assert.equal(
    createHash("md5").update(literalBody).digest("hex"),
    inboxFunction.body_md5
  );
  psql(inboxFunction.definition);
  psql(
    "REVOKE ALL ON FUNCTION circles_app.keep_inbox_created_xid() FROM PUBLIC,anon,authenticated,service_role,circles_app_runtime,circles_admin_runtime,circles_admin_native_executor;"
  );
  const extendedLatest = JSON.parse(
    readFileSync(join(remediation, "audit/extended-latest-data.json"), "utf8")
  ) as {
    triggers: {
      table_name: string;
      function_name: string;
      function_body_md5: string;
      definition: string;
    }[];
  };
  const inboxTriggers = extendedLatest.triggers.filter(
    t => t.function_name === "keep_inbox_created_xid"
  );
  assert.equal(inboxTriggers.length, 2);
  for (const trigger of inboxTriggers) {
    assert.equal(trigger.function_body_md5, inboxFunction.body_md5);
    assert.equal(
      trigger.definition,
      `CREATE TRIGGER ${trigger.table_name}_inbox_created_xid_trigger BEFORE INSERT OR UPDATE ON circles_app.${trigger.table_name} FOR EACH ROW EXECUTE FUNCTION circles_app.keep_inbox_created_xid()`
    );
    psql(trigger.definition + ";");
  }
  function installedInboxMetadata() {
    return JSON.parse(
      psql(
        `SELECT jsonb_build_object('body_md5',md5(p.prosrc),'owner',r.rolname,'acl',p.proacl::text,'config',p.proconfig,'securityDefiner',p.prosecdef,'triggers',(SELECT jsonb_agg(pg_get_triggerdef(t.oid) ORDER BY t.tgname) FROM pg_trigger t WHERE t.tgfoid=p.oid AND NOT t.tgisinternal)) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_roles r ON r.oid=p.proowner WHERE n.nspname='circles_app' AND p.proname='keep_inbox_created_xid' LIMIT 1`
      ).stdout.trim()
    );
  }
  const inboxBefore = installedInboxMetadata();
  assert.deepEqual(inboxBefore, {
    body_md5: inboxFunction.body_md5,
    owner: "postgres",
    acl: "{postgres=X/postgres}",
    config: ["search_path=pg_catalog"],
    securityDefiner: false,
    triggers: inboxTriggers.map(t => t.definition).sort(),
  });
  receipt.inboxSourceSha256 = sha256(inboxBytes);
  receipt.inboxMigration = {
    name: "circles_inbox_snapshot_and_health_20261111",
    version: "20261111152959",
    provenance:
      "Reviewed read-only installed catalog; fixture-only reconstruction",
  };
  const { Pool } = await import("pg");
  const options = {
    host: cluster,
    port: 55439,
    database: "postgres",
    max: 3,
    connectionTimeoutMillis: 8000,
    statement_timeout: 8000,
  };
  owner = new Pool({ ...options, user: "postgres" });
  runtime = new Pool({ ...options, user: "circles_admin_runtime" });
  const currentIndexes = new Set(
    (
      await owner.query(
        `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='circles_app' AND c.relkind='i' LIMIT 128`
      )
    ).rows.map(row => String(row.relname))
  );
  // Skip ONLY four exact approved retirements during historical actual-catalog
  // reconstruction. Never derive a happy fixture from the expected schema.
  const retiredNames = [
    "circles_app_comments_author_id_fk_idx",
    "circles_app_messages_author_id_fk_idx",
    "circles_app_moderation_cases_subject_user_id_fk_idx",
    "circles_app_reports_reporter_id_fk_idx",
  ];
  const approvedCleanupSha256 =
    "2ab04797521dd353c52a93dee9ca1bdf5c695191904f3464916e8eca2e82a5a5";
  const cleanupInput = JSON.parse(
    readFileSync(
      join(remediation, "installation/cleanup-apply-input.json"),
      "utf8"
    )
  ) as { name: string; query: string };
  assert.equal(sha256(cleanupInput.query), approvedCleanupSha256);
  assert.equal(cleanupInput.name, "circles_app_duplicate_fk_indexes_20261111");
  assert.equal(
    JSON.parse(
      readFileSync(
        join(remediation, "installation/cleanup-apply-result.json"),
        "utf8"
      )
    ).success,
    true
  );
  const { MOBILE_SCHEMA } = await import("../shared/mobile-schema.generated");
  assert.equal(
    MOBILE_SCHEMA.metadataCapture.indexCleanup.approvedSqlSha256,
    approvedCleanupSha256
  );
  assert.equal(MOBILE_SCHEMA.metadataCapture.indexCleanup.applySuccess, true);
  assert.deepEqual(
    [...MOBILE_SCHEMA.metadataCapture.indexCleanup.retiredIndexNames],
    retiredNames
  );
  const capturedRetired = JSON.parse(
    String.raw`[{"is_ready":true,"is_valid":true,"is_unique":false,"definition":"CREATE INDEX circles_app_comments_author_id_fk_idx ON circles_app.comments USING btree (\"authorId\")","index_name":"circles_app_comments_author_id_fk_idx","table_name":"comments","constraint_backed":false},{"is_ready":true,"is_valid":true,"is_unique":false,"definition":"CREATE INDEX circles_app_messages_author_id_fk_idx ON circles_app.messages USING btree (\"authorId\")","index_name":"circles_app_messages_author_id_fk_idx","table_name":"messages","constraint_backed":false},{"is_ready":true,"is_valid":true,"is_unique":false,"definition":"CREATE INDEX circles_app_moderation_cases_subject_user_id_fk_idx ON circles_app.\"moderationCases\" USING btree (\"subjectUserId\")","index_name":"circles_app_moderation_cases_subject_user_id_fk_idx","table_name":"moderationCases","constraint_backed":false},{"is_ready":true,"is_valid":true,"is_unique":false,"definition":"CREATE INDEX circles_app_reports_reporter_id_fk_idx ON circles_app.reports USING btree (\"reporterId\")","index_name":"circles_app_reports_reporter_id_fk_idx","table_name":"reports","constraint_backed":false}]`
  ) as Record<string, unknown>[];
  const historicalIndexes = catalog["04c367b303ce19c27c95"]!;
  assert.equal(historicalIndexes.length, 83);
  assert.deepEqual(
    historicalIndexes.filter(i => retiredNames.includes(String(i.index_name))),
    capturedRetired.map(
      ({ is_valid: _valid, is_ready: _ready, ...definition }) => definition
    )
  );
  const actualPreCleanupBytes = readFileSync(
    join(remediation, "installation/post-native-catalog-data.json")
  );
  assert.equal(
    sha256(actualPreCleanupBytes),
    "05c032fed9c82cb80bfc698c64c886bf124ead5eba04e5091366c68ab63a636c"
  );
  const actualPreCleanup = JSON.parse(
    actualPreCleanupBytes.toString()
  ) as Record<string, Record<string, unknown>[]>;
  assert.deepEqual(
    actualPreCleanup["857c98bf87b691c21230"]!.filter(i =>
      retiredNames.includes(String(i.index_name))
    ),
    capturedRetired
  );
  for (const index of historicalIndexes) {
    if (retiredNames.includes(String(index.index_name))) {
      assert.equal(index.constraint_backed, false);
      assert.equal(index.is_unique, false);
      const actual = capturedRetired.find(
        i => i.index_name === index.index_name
      )!;
      assert.equal(actual.is_valid, true);
      assert.equal(actual.is_ready, true);
      assert(
        !currentIndexes.has(String(index.index_name)),
        "Retired duplicate unexpectedly exists in base fixture"
      );
      continue;
    }
    if (!currentIndexes.has(String(index.index_name)))
      psql(`${String(index.definition)};`);
  }
  const installedIndexes = (
    await owner.query(
      `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='circles_app' AND c.relkind='i' ORDER BY c.relname LIMIT 128`
    )
  ).rows.map(r => String(r.relname));
  assert.equal(installedIndexes.length, 79);
  assert.deepEqual(
    installedIndexes,
    historicalIndexes
      .filter(i => !retiredNames.includes(String(i.index_name)))
      .map(i => String(i.index_name))
      .sort()
  );
  receipt.indexCleanup = {
    approvedSqlSha256: approvedCleanupSha256,
    retiredIndexNames: retiredNames,
    historicalIndexCount: 83,
    fixtureIndexCount: 79,
    provenance:
      "Exact actual historical capture minus successful approved cleanup only",
  };
  for (const row of (
    await owner.query(
      `SELECT c.relname,con.conname FROM pg_constraint con JOIN pg_class c ON c.oid=con.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='circles_app' AND NOT con.convalidated LIMIT 128`
    )
  ).rows)
    psql(
      `ALTER TABLE circles_app.${identifier(String(row.relname))} VALIDATE CONSTRAINT ${identifier(String(row.conname))};`
    );
  const { sourceParityStatus, executeNativeAction, loadDataPage } =
    await import("../server/admin/parity-service");
  const { clearSourceReadinessCache } = await import(
    "../server/admin/source-readiness"
  );
  const { createDurableAdminSession, fingerprintSessionId } = await import(
    "../server/admin/store"
  );
  const { legacyNativeBaselineIssues } = await import(
    "./prepared-maintenance-legacy-native-catalog"
  );
  const operatorId = randomUUID();
  await owner.query(`INSERT INTO circles_app.users(id,"openId",name,role) VALUES(9001,'parity-fixture-owner','Parity Owner','admin'),(9002,'parity-fixture-user','Parity Target','user'),(9003,'parity-fixture-pending','Pending Target','user');
    INSERT INTO circles_app.profiles("userId",name,handle,bio,avatar) VALUES(9002,'Parity Target','parity_target','Original biography','');
    INSERT INTO circles_app.circles(id,"ownerId",name,description,category,privacy,"welcomeMessage",rules) VALUES(9001,9001,'Parity Fixture','Synthetic','Books','public','Original','[]'),(9002,9001,'Foreign Fixture','Synthetic','Books','private','','[]');
    INSERT INTO circles_app.memberships("circleId","userId",role) VALUES(9001,9001,'owner'),(9001,9002,'member'),(9001,9003,'pending');
    INSERT INTO circles_app.posts(id,"authorId","circleId",text,"mediaType") VALUES(9001,9002,9001,'Remove fixture','text'),(9002,9002,9002,'Foreign fixture','text');
    INSERT INTO circles_app.comments("postId","authorId",text) VALUES(9001,9002,'Cascade fixture');
    INSERT INTO circles_app."moderationCases"(id,"circleId","postId","sourcePostId","subjectUserId","reportCount",reasons) VALUES(9001,9001,9001,9001,9002,1,'[]');
    INSERT INTO circles_app.streams(id,"hostId",title,status) VALUES(9001,9002,'Parity stream','live');
    INSERT INTO circles_app."activeHostLeases"("hostId","streamId","lastHeartbeatAt") VALUES(9002,9001,now());
    INSERT INTO circles_app."liveSignals"("streamId","fromId",kind,payload) VALUES(9001,9002,'offer','synthetic-only');`);
  await owner.query(
    `INSERT INTO circles_admin.operators(id,name,email,open_id,role) VALUES($1::uuid,'Parity Owner','parity@example.invalid','parity-fixture-owner','owner')`,
    [operatorId]
  );
  const actor: AdminIdentity = {
    id: "9001",
    operatorId,
    name: "Parity Owner",
    email: "parity@example.invalid",
    openId: "parity-fixture-owner",
    role: "owner",
    isPlatformAdmin: true,
    sessionFingerprint: fingerprintSessionId(randomUUID()),
    expiresAt: new Date(Date.now() + 3600000),
  };
  await createDurableAdminSession(runtime, {
    fingerprint: actor.sessionFingerprint,
    operatorId,
    appId,
    expiresAt: actor.expiresAt,
  });
  const foreignFingerprint = fingerprintSessionId(randomUUID());
  await createDurableAdminSession(runtime, {
    fingerprint: foreignFingerprint,
    operatorId,
    appId: "foreign-app-fixture",
    expiresAt: actor.expiresAt,
  });
  await owner.query(
    `INSERT INTO circles_admin.audit(id,actor_operator_id,actor_name,actor_role,request_id,action,target_kind,target_id,note) VALUES($1::uuid,$2::uuid,'Parity Owner','owner',$1::uuid,'fixture.history','fixture','preserve','Preserved synthetic history')`,
    [randomUUID(), operatorId]
  );
  await check(
    "accepted legacy installation exact body fingerprints and sealed legacy interfaces",
    async () => {
      assert.deepEqual(await legacyNativeBaselineIssues(owner!), []);
      const rows = (
        await owner!.query(
          `SELECT p.proname,md5(p.prosrc) AS body_md5 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='circles_admin' AND p.proname LIKE 'native\\_%' ESCAPE '\\' ORDER BY p.proname LIMIT 64`
        )
      ).rows;
      assert.deepEqual(
        rows,
        [...manifest.nativeLegacyFingerprints]
          .map(({ proname, body_md5 }) => ({ proname, body_md5 }))
          .sort((a, b) => (a.proname < b.proname ? -1 : 1))
      );
    }
  );
  await check(
    "current FORCE=true/validated/extra-schema baseline uses actual backend readiness and is native-unready",
    async () => {
      const status = await sourceParityStatus(runtime!, actor);
      receipt.baselineReadiness = status;
      assert.equal(status.ready, true, status.issues.join("; "));
      assert.equal(status.sourceWritesReady, false);
      const expected = manifest.nativeLegacyFingerprints
        .filter(f => f.proname !== "native_append_audit")
        .map(f => `${f.proname}: required signature is missing or overloaded`);
      expected.push("Native executor owns an unexpected callable helper");
      assert.deepEqual([...status.issues].sort(), expected.sort());
    }
  );
  const beforeMismatch = await metadata();
  await check(
    "intentional body fingerprint mismatch fails closed and whole transaction rolls back",
    async () => {
      const wrong = payload.replace(
        manifest.nativeLegacyFingerprints.find(
          f => f.proname === "native_require_actor"
        )!.body_md5,
        "0".repeat(32)
      );
      const rejected = psql(wrong, "postgres", false);
      assert.notEqual(rejected.status, 0);
      assert.match(
        rejected.stderr,
        /exact body\/metadata fingerprint guard failed/
      );
      assert.deepEqual(await metadata(), beforeMismatch);
    }
  );
  const preservedHistory = await history();
  const overflowTable = "circles_admin.__fixture_native_inventory_overflow";
  const overflowDDL = `CREATE TABLE ${overflowTable} (${Array.from(
    { length: 1025 },
    (_, i) => `column_${i} integer`
  ).join(",")})`;
  await check(
    "preflight metadata overflow is explicitly rejected before native DDL",
    async () => {
      await owner!.query(overflowDDL);
      try {
        const rejected = psql(payload, "postgres", false);
        assert.notEqual(rejected.status, 0);
        assert.match(
          rejected.stderr,
          /Native catalog preservation cap overflow: column_relation_records/
        );
      } finally {
        await owner!.query(`DROP TABLE ${overflowTable}`);
      }
      assert.deepEqual(await metadata(), beforeMismatch);
      assert.deepEqual(await history(), preservedHistory);
    }
  );
  await check(
    "postflight metadata overflow rejects and rolls back every native change",
    async () => {
      const interrupted = payload.replace(
        "DO $native_catalog_postflight$",
        `${overflowDDL};\nDO $native_catalog_postflight$`
      );
      assert.notEqual(interrupted, payload);
      const rejected = psql(interrupted, "postgres", false);
      assert.notEqual(rejected.status, 0);
      assert.match(
        rejected.stderr,
        /Native catalog preservation cap overflow: column_relation_records/
      );
      assert.equal(
        (
          await owner!.query(
            `SELECT to_regclass('${overflowTable}') AS name LIMIT 1`
          )
        ).rows[0].name,
        null
      );
      assert.deepEqual(await metadata(), beforeMismatch);
      assert.deepEqual(await history(), preservedHistory);
    }
  );
  await check(
    "intentional failure after successor DDL rolls back every routine/grant and preserves history",
    async () => {
      const interrupted = payload.replace(
        "COMMIT;",
        "DO $fixture_rollback$ BEGIN RAISE EXCEPTION 'INTENTIONAL_POSTFLIGHT_ROLLBACK'; END; $fixture_rollback$; COMMIT;"
      );
      const rejected = psql(interrupted, "postgres", false);
      assert.notEqual(rejected.status, 0);
      assert.match(rejected.stderr, /INTENTIONAL_POSTFLIGHT_ROLLBACK/);
      assert.deepEqual(await metadata(), beforeMismatch);
      assert.deepEqual(await history(), preservedHistory);
    }
  );
  await check(
    "NEW exact guarded successor applies with no legacy overloads and preserves private ACL/RLS/policies/history",
    async () => {
      psql(payload);
      const after = await metadata();
      assert.deepEqual(after.grants, beforeMismatch.grants);
      assert.deepEqual(after.policies, beforeMismatch.policies);
      assert.deepEqual(after.edges, beforeMismatch.edges);
      assert.deepEqual(await history(), preservedHistory);
      const beforeAppend = beforeMismatch.functions.find(
        (f: Record<string, unknown>) => f.proname === "native_append_audit"
      );
      assert.deepEqual(
        after.functions.find(
          (f: Record<string, unknown>) => f.proname === "native_append_audit"
        ),
        beforeAppend
      );
      clearSourceReadinessCache(runtime!);
      const status = await sourceParityStatus(runtime!, actor);
      receipt.successorReadiness = status;
      assert.equal(status.ready, true, status.issues.join("; "));
      assert.equal(status.sourceWritesReady, true, status.issues.join("; "));
      assert.deepEqual(status.issues, []);
      assert.deepEqual(installedInboxMetadata(), inboxBefore);
    }
  );
  await check(
    "reviewed inbox insert stamping and immutable creation value survive successor on both private tables",
    async () => {
      const conversation = (
        await owner!.query(
          `INSERT INTO circles_app.conversations(kind,"directKey","inboxCreatedXid") VALUES('direct','parity-inbox-fixture',-1) RETURNING id,"inboxCreatedXid",pg_current_xact_id()::text AS xid`
        )
      ).rows[0]!;
      assert.equal(conversation.inboxCreatedXid, conversation.xid);
      const updatedConversation = (
        await owner!.query(
          `UPDATE circles_app.conversations SET "inboxCreatedXid"=-2 WHERE id=$1 RETURNING "inboxCreatedXid"`,
          [conversation.id]
        )
      ).rows[0]!;
      assert.equal(
        updatedConversation.inboxCreatedXid,
        conversation.inboxCreatedXid
      );
      await owner!.query(
        `INSERT INTO circles_app."conversationParticipants"("conversationId","userId") VALUES($1,9002)`,
        [conversation.id]
      );
      const message = (
        await owner!.query(
          `INSERT INTO circles_app.messages("conversationId","authorId",text,"inboxCreatedXid") VALUES($1,9002,'Synthetic inbox stamp',-1) RETURNING id,"inboxCreatedXid",pg_current_xact_id()::text AS xid`,
          [conversation.id]
        )
      ).rows[0]!;
      assert.equal(message.inboxCreatedXid, message.xid);
      const updatedMessage = (
        await owner!.query(
          `UPDATE circles_app.messages SET "inboxCreatedXid"=-2 WHERE id=$1 RETURNING "inboxCreatedXid"`,
          [message.id]
        )
      ).rows[0]!;
      assert.equal(updatedMessage.inboxCreatedXid, message.inboxCreatedXid);
      assert.deepEqual(installedInboxMetadata(), inboxBefore);
      receipt.inboxPreservation = {
        exactFunctionAclBodyAndBindings: true,
        insertStampingBothTables: true,
        updatePreservesCreationValueBothTables: true,
      };
    }
  );
  await check(
    "replay safely refuses changed baseline with no catalog/history effects",
    async () => {
      const before = await metadata();
      const rejected = psql(payload, "postgres", false);
      assert.notEqual(rejected.status, 0);
      assert.match(
        rejected.stderr,
        /exact body\/metadata fingerprint guard failed/
      );
      assert.deepEqual(await metadata(), before);
      assert.deepEqual(await history(), preservedHistory);
    }
  );
  const run = (
    action: NativeAction,
    requestId = randomUUID(),
    identity = actor
  ) => executeNativeAction(runtime!, identity, action, requestId);
  const home: NativeAction = {
    type: "circle.home",
    circleId: "9001",
    value: { welcomeMessage: "Rehearsed Home", rules: ["Be kind"] },
    note: "Local source parity fixture",
  };
  await check(
    "wrong-app native SQL and backend session both denied without effects",
    async () => {
      const before = await history();
      await assert.rejects(
        runtime!.query(
          `SELECT circles_admin.native_circle_home($1::uuid,$2,$3,$4,$5::uuid,$6,$7,9001,$8,$9::jsonb)`,
          [
            operatorId,
            actor.openId,
            actor.sessionFingerprint,
            "wrong-app-fixture",
            randomUUID(),
            "a".repeat(64),
            home.note,
            "unsafe",
            "[]",
          ]
        ),
        /NATIVE_FORBIDDEN/
      );
      await assert.rejects(
        run(home, randomUUID(), {
          ...actor,
          sessionFingerprint: foreignFingerprint,
        }),
        (error: unknown) => (error as { status?: number }).status === 403
      );
      assert.deepEqual(await history(), before);
    }
  );
  await check(
    "home write/read and replay call real runtime source; changed replay payload conflicts",
    async () => {
      const requestId = randomUUID();
      assert.equal((await run(home, requestId)).idempotent, false);
      assert.equal((await run(home, requestId)).idempotent, true);
      await assert.rejects(
        run(
          { ...home, value: { ...home.value, welcomeMessage: "Different" } },
          requestId
        ),
        (error: unknown) => (error as { status?: number }).status === 409
      );
      const page = await loadDataPage(runtime!, actor, {
        table: "circles",
        scope: "9001",
        limit: "25",
      });
      assert.equal(page.rows[0]!.welcomeMessage, "Rehearsed Home");
    }
  );
  await check(
    "cached catalog cannot grant stale session or cached owner-role authority",
    async () => {
      await sourceParityStatus(runtime!, actor);
      await owner!.query(
        `UPDATE circles_admin.sessions SET revoked_at=now() WHERE fingerprint=$1`,
        [actor.sessionFingerprint]
      );
      const before = await history();
      await assert.rejects(
        run(home),
        (error: unknown) => (error as { status?: number }).status === 403
      );
      assert.deepEqual(await history(), before);
      // New fixture session, never undo a durable revocation.
      actor.sessionFingerprint = fingerprintSessionId(randomUUID());
      await createDurableAdminSession(runtime!, {
        fingerprint: actor.sessionFingerprint,
        operatorId,
        appId,
        expiresAt: actor.expiresAt,
      });
      // A distinct non-owner operator exercises cached role lies. The protected
      // owner must never be demoted, even inside a synthetic fixture.
      const deniedOperatorId = randomUUID();
      const deniedActor: AdminIdentity = {
        ...actor,
        id: "9004",
        operatorId: deniedOperatorId,
        openId: "parity-fixture-stored-analyst",
        sessionFingerprint: fingerprintSessionId(randomUUID()),
      };
      await owner!.query(
        `INSERT INTO circles_app.users(id,"openId",name,role) VALUES(9004,'parity-fixture-stored-analyst','Stored Analyst','user');
         INSERT INTO circles_app.memberships("circleId","userId",role) VALUES(9001,9004,'moderator');`
      );
      await owner!.query(
        `INSERT INTO circles_admin.operators(id,name,email,open_id,role) VALUES($1::uuid,'Stored Analyst','analyst@example.invalid','parity-fixture-stored-analyst','analyst')`,
        [deniedOperatorId]
      );
      await createDurableAdminSession(runtime!, {
        fingerprint: deniedActor.sessionFingerprint,
        operatorId: deniedOperatorId,
        appId,
        expiresAt: deniedActor.expiresAt,
      });
      const deniedBefore = await history();
      await assert.rejects(
        run(home, randomUUID(), deniedActor),
        (error: unknown) => (error as { status?: number }).status === 403
      );
      assert.deepEqual(await history(), deniedBefore);
      await check(
        "cached catalog and previous receipt cannot authorize revoked circle membership",
        async () => {
          await owner!.query(
            `UPDATE circles_admin.operators SET role='moderator' WHERE id=$1::uuid`,
            [deniedOperatorId]
          );
          const resourceRequestId = randomUUID();
          await run(home, resourceRequestId, deniedActor);
          await sourceParityStatus(runtime!, deniedActor);
          await owner!.query(
            `UPDATE circles_app.memberships SET role='member' WHERE "circleId"=9001 AND "userId"=9004`
          );
          const resourceBefore = await history();
          await assert.rejects(
            run(home, resourceRequestId, deniedActor),
            (error: unknown) => (error as { status?: number }).status === 403
          );
          assert.deepEqual(await history(), resourceBefore);
        }
      );
    }
  );
  await check(
    "profile correction preserves onboarding/media fields",
    async () => {
      const before = (
        await owner!.query(
          `SELECT interests,"onboardingStep","onboardingCompletedAt",avatar,cover FROM circles_app.profiles WHERE "userId"=9002 LIMIT 1`
        )
      ).rows;
      await run({
        type: "profile.correct",
        id: "9002",
        value: {
          name: "Rehearsed",
          handle: "rehearsed_target",
          bio: "Corrected",
        },
        note: "Local profile correction fixture",
      });
      assert.deepEqual(
        (
          await owner!.query(
            `SELECT interests,"onboardingStep","onboardingCompletedAt",avatar,cover FROM circles_app.profiles WHERE "userId"=9002 LIMIT 1`
          )
        ).rows,
        before
      );
    }
  );
  await check(
    "pin same-parent authority and independent Home fields",
    async () => {
      await assert.rejects(
        run({
          type: "circle.pin",
          circleId: "9001",
          value: "9002",
          note: "Foreign pin denied fixture",
        })
      );
      await run({
        type: "circle.pin",
        circleId: "9001",
        value: "9001",
        note: "Local pin fixture",
      });
      assert.equal(
        (
          await owner!.query(
            `SELECT "welcomeMessage" FROM circles_app.circles WHERE id=9001 LIMIT 1`
          )
        ).rows[0]!.welcomeMessage,
        "Rehearsed Home"
      );
    }
  );
  await check(
    "membership approval, notification idempotency, role change and remove",
    async () => {
      const approval: NativeAction = {
        type: "membership.approve",
        circleId: "9001",
        userId: "9003",
        note: "Local membership approval fixture",
      };
      const requestId = randomUUID();
      await run(approval, requestId);
      await run(approval, requestId);
      assert.equal(
        (
          await owner!.query(
            `SELECT count(*)::int AS n FROM circles_app."activityItems" WHERE "recipientId"=9003 AND kind='membership_approved' LIMIT 1`
          )
        ).rows[0]!.n,
        1
      );
      await run({
        type: "membership.role",
        circleId: "9001",
        userId: "9003",
        value: "moderator",
        note: "Local role fixture",
      });
      await run({
        type: "membership.remove",
        circleId: "9001",
        userId: "9003",
        note: "Local removal fixture",
      });
      assert.equal(
        (
          await owner!.query(
            `SELECT count(*)::int AS n FROM circles_app.memberships WHERE "circleId"=9001 AND "userId"=9003 LIMIT 1`
          )
        ).rows[0]!.n,
        0
      );
    }
  );
  await check(
    "moderation remove keeps final action/history, clears same-circle pin and cascades",
    async () => {
      const action: NativeAction = {
        type: "moderation.resolve",
        circleId: "9001",
        id: "9001",
        value: "remove",
        note: "",
      };
      const requestId = randomUUID();
      await run(action, requestId);
      assert.equal((await run(action, requestId)).idempotent, true);
      const row = (
        await owner!.query(
          `SELECT c.status,c."postId",a.note,(SELECT count(*)::int FROM circles_app.posts WHERE id=9001) AS posts,(SELECT count(*)::int FROM circles_app.comments WHERE "postId"=9001) AS comments,(SELECT "pinnedPostId" FROM circles_app.circles WHERE id=9001) AS pin FROM circles_app."moderationCases" c JOIN circles_app."moderationActions" a ON a."caseId"=c.id WHERE c.id=9001 LIMIT 1`
        )
      ).rows[0]!;
      assert.deepEqual(row, {
        status: "removed",
        postId: null,
        note: "",
        posts: 0,
        comments: 0,
        pin: null,
      });
    }
  );
  await check(
    "force end uses real source lease/signal cleanup with replay-safe audit",
    async () => {
      const action: NativeAction = {
        type: "stream.forceEnd",
        id: "9001",
        note: "Local force end fixture",
      };
      const requestId = randomUUID();
      await run(action, requestId);
      assert.equal((await run(action, requestId)).idempotent, true);
      const row = (
        await owner!.query(
          `SELECT s.status,l."streamId",l."lastHeartbeatAt",(SELECT count(*)::int FROM circles_app."liveSignals" WHERE "streamId"=9001) AS signals FROM circles_app.streams s JOIN circles_app."activeHostLeases" l ON l."hostId"=s."hostId" WHERE s.id=9001 LIMIT 1`
        )
      ).rows[0]!;
      assert.deepEqual(row, {
        status: "ended",
        streamId: null,
        lastHeartbeatAt: null,
        signals: 0,
      });
    }
  );
  await check(
    "audit immutable and private source/runtime raw writes remain sealed",
    async () => {
      for (const command of [
        "UPDATE circles_admin.audit SET note=note",
        "DELETE FROM circles_admin.audit",
        "TRUNCATE circles_admin.audit",
      ]) {
        await assert.rejects(owner!.query(command), /immutable/);
        await assert.rejects(runtime!.query(command), /permission denied/);
      }
      await assert.rejects(
        runtime!.query(`SELECT text FROM circles_app.messages LIMIT 1`),
        /permission denied/
      );
      await assert.rejects(
        runtime!.query(
          `UPDATE circles_app.users SET role='admin' WHERE id=9002`
        ),
        /permission denied/
      );
      const audits = (
        await owner!.query(
          `SELECT action,count(*)::int AS n FROM circles_admin.audit WHERE actor_operator_id=$1::uuid GROUP BY action ORDER BY action LIMIT 32`,
          [operatorId]
        )
      ).rows;
      assert.equal(
        audits.reduce((n, row) => n + Number(row.n), 0),
        9
      );
      receipt.nativeAuditCounts = audits;
    }
  );
  await check(
    "existing actual RLS session-app boundary fixture passes on NEW successor",
    () => {
      const result = spawnSync(
        process.execPath,
        [
          join(root, "node_modules/tsx/dist/cli.mjs"),
          join(root, "scripts/rehearse-session-app-boundary.ts"),
        ],
        {
          env: { ...process.env, REHEARSAL_SOCKET: cluster },
          cwd: root,
          encoding: "utf8",
          timeout: 90000,
        }
      );
      writeFileSync(
        join(output, "session-app-boundary.log"),
        result.stdout + result.stderr
      );
      assert.equal(result.status, 0, result.stderr);
    }
  );
  receipt.passed = true;
} catch (error) {
  receipt.passed = false;
  receipt.error =
    error instanceof Error ? error.message : "Local rehearsal failure";
  console.error(receipt.error);
  process.exitCode = 1;
} finally {
  const closed = await Promise.allSettled([owner?.end(), runtime?.end()]);
  const serverPresent = started || existsSync(join(data, "postmaster.pid"));
  const stop = serverPresent
    ? local("pg_ctl", ["-D", data, "-m", "fast", "stop"], undefined, false)
    : undefined;
  const forcedStop =
    serverPresent && stop?.status !== 0
      ? local(
          "pg_ctl",
          ["-D", data, "-m", "immediate", "stop"],
          undefined,
          false
        )
      : undefined;
  const stopped =
    !serverPresent || stop?.status === 0 || forcedStop?.status === 0;
  let deletionError: unknown;
  if (stopped) {
    try {
      rmSync(cluster, { recursive: true, force: true });
    } catch (error) {
      deletionError = error;
    }
  }
  receipt.cleanup = {
    poolsClosed: closed.every(r => r.status === "fulfilled"),
    cleanShutdown: !serverPresent || stop?.status === 0,
    clusterDeleted: !existsSync(cluster),
  };
  receipt.finishedAt = new Date().toISOString();
  receipt.testCount = checks.length;
  try {
    const capturedSource = Object.entries(
      receipt.sourceSha256 as Record<string, string>
    );
    receipt.sourceUnchangedAtEnd =
      capturedSource.length === 5 &&
      capturedSource.every(
        ([path, hash]) => sha256(readFileSync(join(root, path))) === hash
      );
  } catch {
    receipt.sourceUnchangedAtEnd = false;
  }
  const cleanup = receipt.cleanup as Record<string, boolean>;
  receipt.passed =
    receipt.passed === true &&
    Object.values(cleanup).every(value => value === true) &&
    receipt.sourceUnchangedAtEnd === true;
  if (!receipt.passed) {
    process.exitCode = 1;
    receipt.error ??=
      deletionError instanceof Error
        ? deletionError.message
        : "Fixture assertions, resource cleanup or source-stability checks failed";
  }
  if (!stopped) receipt.retainedCluster = cluster;
  receipt.limitations = [
    "Synthetic fixture proof only, never live readiness or production application.",
    "No HTTP/browser/native device/provider authentication test.",
    "Saved metadata reconstructed only within isolated fixture; application rows are synthetic.",
  ];
  writeFileSync(
    join(output, "results.json"),
    JSON.stringify(receipt, null, 2) + "\n"
  );
  console.log(
    JSON.stringify({
      passed: receipt.passed,
      testCount: checks.length,
      cleanup: receipt.cleanup,
      error: receipt.error ?? null,
    })
  );
}
