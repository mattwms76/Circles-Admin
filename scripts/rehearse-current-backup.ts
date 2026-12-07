// Author: Grok
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Pool } from "pg";
import { MOBILE_SCHEMA } from "../shared/mobile-schema.generated";
import {
  executeNativeAction,
  sourceParityStatus,
} from "../server/admin/parity-service";
import { nativeCapabilityIssues } from "../server/admin/parity-capabilities";
import { AdminServiceError } from "../server/admin/service";
import {
  consumeStepUpWindow,
  grantStepUpWindow,
} from "../server/admin/step-up";
import {
  createDurableAdminSession,
  findActiveOperator,
  findDurableAdminSession,
  fingerprintSessionId,
  revokeDurableAdminSessions,
} from "../server/admin/store";
import type { AdminIdentity } from "../server/admin/types";

// Opt-in phases ONLY under the owning Python runner. No URL/DSN or CLI target.
const kind = process.env.G29_KIND;
const socket = process.env.G29_SOCKET;
assert(kind === "source" || kind === "restore");
assert(
  socket &&
    new RegExp(`^/tmp/circles-g29-${kind}\\.[A-Za-z0-9_-]+$`).test(socket)
);
assert.equal(realpathSync(socket), socket);
assert.equal(statSync(socket).mode & 0o777, 0o700);
const pid = readFileSync(path.join(socket, ".g29-owned"), "utf8").trim();
assert(/^[1-9][0-9]*$/.test(pid));
assert.equal(pid, process.env.G29_OWNER_PID);
process.kill(Number(pid), 0);
assert.equal(process.env.G29_PORT, kind === "source" ? "55529" : "55530");
assert.equal(process.env.G29_SUPERUSER, "fixture_superuser");
const database = process.env.G29_DATABASE;
assert.equal(
  database,
  kind === "source" ? "postgres" : `g29_${process.env.G29_MANIFEST}_restore`
);
assert(["base", "hold"].includes(process.env.G29_MANIFEST ?? ""));
assert.equal(process.env.CIRCLES_ADMIN_APP_ID, "circles-admin-rehearsal");
for (const key of Object.keys(process.env)) {
  assert(
    !/^(DATABASE_URL|CIRCLES_ADMIN_DATABASE_URL|PGPASSWORD|PGHOST|PGSERVICE|NODE_OPTIONS|LD_PRELOAD)$/.test(
      key
    )
  );
}
const evidence = process.env.G29_EVIDENCE;
assert(
  evidence && path.isAbsolute(evidence) && realpathSync(evidence) === evidence
);
assert.equal(statSync(evidence).mode & 0o777, 0o700);
const phase = process.env.G29_PHASE;
assert(
  ["prepare-base", "prepare-hold", "verify-base", "verify-hold"].includes(
    phase ?? ""
  )
);
assert.equal(phase!.startsWith("prepare"), kind === "source");
const appId = "circles-admin-rehearsal";
const options = {
  host: socket,
  port: Number(process.env.G29_PORT),
  database,
  max: 1,
  connectionTimeoutMillis: 5000,
  statement_timeout: 8000,
  query_timeout: 10000,
  options: "-c lock_timeout=2000",
};
const owner = new Pool({ ...options, user: "postgres" });
const runtime = new Pool({ ...options, user: "circles_admin_runtime" });
const admin = new Pool({ ...options, user: process.env.G29_SUPERUSER });
const provider = new Pool({ ...options, user: "supabase_admin" });
const pools = [owner, runtime, admin, provider];
const quote = (value: string) => `"${value.replaceAll('"', '""')}"`;
const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const statePath = path.join(evidence, "synthetic-state.json");
let passed = 0;
async function check(label: string, work: () => Promise<void>) {
  await work();
  console.log(`PASS ${++passed}: ${label}`);
}
const roleNames = [
  "fixture_superuser",
  "postgres",
  "anon",
  "authenticated",
  "service_role",
  "supabase_admin",
  "circles_app_runtime",
  "circles_admin_runtime",
  "circles_admin_native_executor",
];
const schemas = ["circles_app", "circles_admin", "auth"];
function acl(expression: string, ownerExpression: string, objectType: string) {
  return `(SELECT COALESCE(jsonb_agg(jsonb_build_object('grantee',CASE WHEN x.grantee=0 THEN 'PUBLIC' ELSE x.grantee::regrole::text END,
    'grantor',x.grantor::regrole::text,'privilege',x.privilege_type,'grantable',x.is_grantable)
    ORDER BY x.grantee::regrole::text,x.grantor::regrole::text,x.privilege_type,x.is_grantable),'[]'::jsonb)
    FROM aclexplode(COALESCE(${expression},acldefault('${objectType}',${ownerExpression}))) x)`;
}
function canonicalTextArray(value: string | null): string | null {
  return (
    value
      ?.replace(
        /\(\(ARRAY\[((?:'[a-z_]+'::character varying(?:, )?)+)\]\)::text\[\]\)/g,
        (_match: string, list: string) =>
          `(ARRAY[${list.replaceAll("::character varying", "::text")}])`
      )
      .replace(
        /ARRAY\[((?:\('[a-z_]+'::character varying\)::text(?:, )?)+)\]/g,
        (_match: string, list: string) =>
          `ARRAY[${list.replace(/\('([a-z_]+)'::character varying\)::text/g, "'$1'::text")}]`
      ) ?? null
  );
}

async function catalog() {
  // OID-independent snapshots; bounded to this fixed synthetic schema inventory.
  const result: Record<string, unknown> = {};
  const queries = {
    roles: `SELECT rolname,rolcanlogin,rolsuper,rolcreaterole,rolcreatedb,rolinherit,rolbypassrls,rolreplication,rolconnlimit,rolconfig FROM pg_roles WHERE rolname=ANY($1::text[]) ORDER BY rolname LIMIT 32`,
    memberships: `SELECT r.rolname AS role,m.rolname AS member,g.rolname AS grantor,a.admin_option,a.inherit_option,a.set_option FROM pg_auth_members a JOIN pg_roles r ON r.oid=a.roleid JOIN pg_roles m ON m.oid=a.member JOIN pg_roles g ON g.oid=a.grantor WHERE r.rolname=ANY($1::text[]) AND m.rolname=ANY($1::text[]) ORDER BY r.rolname,m.rolname,g.rolname LIMIT 128`,
    schemas: `SELECT n.nspname,n.nspowner::regrole::text AS owner,${acl("n.nspacl", "n.nspowner", "n")} AS acl FROM pg_namespace n WHERE n.nspname=ANY($1::text[]) ORDER BY n.nspname LIMIT 4`,
    relations: `SELECT n.nspname,c.relname,c.relkind,c.relowner::regrole::text AS owner,c.relrowsecurity,c.relforcerowsecurity,${acl("c.relacl", "c.relowner", "r")} AS acl FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=ANY($1::text[]) AND c.relkind IN ('r','p','S','v') ORDER BY n.nspname,c.relname LIMIT 256`,
    columns: `SELECT n.nspname,c.relname,a.attname,a.attnum,format_type(a.atttypid,a.atttypmod) AS type,a.attnotnull,a.attidentity,a.attgenerated,pg_get_expr(d.adbin,d.adrelid) AS default_expr,${acl("a.attacl", "c.relowner", "c")} AS acl FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE n.nspname=ANY($1::text[]) AND c.relkind IN ('r','p') AND a.attnum>0 AND NOT a.attisdropped ORDER BY n.nspname,c.relname,a.attnum LIMIT 1024`,
    constraints: `SELECT n.nspname,c.relname,k.conname,k.contype,k.convalidated,k.condeferrable,k.condeferred,pg_get_constraintdef(k.oid,false) AS definition FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=ANY($1::text[]) ORDER BY n.nspname,c.relname,k.conname LIMIT 512`,
    indexes: `SELECT n.nspname,t.relname AS table_name,c.relname AS index_name,i.indisvalid,i.indisready,i.indisunique,pg_get_indexdef(i.indexrelid) AS definition FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid JOIN pg_class t ON t.oid=i.indrelid JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname=ANY($1::text[]) ORDER BY n.nspname,t.relname,c.relname LIMIT 512`,
    policies: `SELECT n.nspname,c.relname,p.polname,p.polpermissive,p.polcmd,ARRAY(SELECT CASE WHEN r=0 THEN 'PUBLIC' ELSE r::regrole::text END FROM unnest(p.polroles) r ORDER BY r::regrole::text) AS roles,pg_get_expr(p.polqual,p.polrelid) AS qual,pg_get_expr(p.polwithcheck,p.polrelid) AS with_check FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=ANY($1::text[]) ORDER BY n.nspname,c.relname,p.polname LIMIT 512`,
    triggers: `SELECT n.nspname,c.relname,t.tgname,t.tgenabled,pg_get_triggerdef(t.oid,false) AS definition FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=ANY($1::text[]) AND NOT t.tgisinternal ORDER BY n.nspname,c.relname,t.tgname LIMIT 128`,
    routines: `SELECT n.nspname,p.proname,pg_get_function_identity_arguments(p.oid) AS arguments,p.proowner::regrole::text AS owner,p.prosecdef,p.proconfig,pg_get_functiondef(p.oid) AS definition,${acl("p.proacl", "p.proowner", "f")} AS acl FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname=ANY($1::text[]) AND p.prokind='f' ORDER BY n.nspname,p.proname,pg_get_function_identity_arguments(p.oid) LIMIT 128`,
    defaults: `SELECT n.nspname,d.defaclrole::regrole::text AS owner,d.defaclobjtype,d.defaclacl::text AS acl FROM pg_default_acl d JOIN pg_namespace n ON n.oid=d.defaclnamespace WHERE n.nspname=ANY($1::text[]) ORDER BY n.nspname,d.defaclrole::regrole::text,d.defaclobjtype LIMIT 32`,
    enums: `SELECT n.nspname,t.typname,e.enumlabel,e.enumsortorder FROM pg_enum e JOIN pg_type t ON t.oid=e.enumtypid JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname=ANY($1::text[]) ORDER BY n.nspname,t.typname,e.enumsortorder LIMIT 64`,
  };
  for (const [label, sql] of Object.entries(queries)) {
    const rows = (
      await admin.query(sql, [
        label === "roles" || label === "memberships" ? roleNames : schemas,
      ])
    ).rows;
    if (label === "constraints") {
      // PG17 reparses a varchar[] -> text[] literal CHECK as per-element text
      // casts during restore. Canonicalize ONLY those two equivalent forms;
      // never erase arbitrary casts, NOT VALID, FK actions or expressions.
      for (const row of rows)
        if (row.nspname === "circles_admin" && row.contype === "c") {
          row.definition = canonicalTextArray(row.definition);
        }
    }
    if (label === "policies")
      for (const row of rows)
        if (row.nspname === "circles_admin") {
          row.qual = canonicalTextArray(row.qual);
          row.with_check = canonicalTextArray(row.with_check);
        }
    result[label] = rows;
  }
  return result;
}
async function dataSnapshot() {
  const tables = (
    await admin.query(
      `SELECT n.nspname,c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=ANY($1::text[]) AND c.relkind='r' ORDER BY n.nspname,c.relname LIMIT 64`,
      [schemas]
    )
  ).rows;
  assert(tables.length >= 40 && tables.length < 64);
  const result: Record<string, { count: number; hash: string }> = {};
  for (const table of tables) {
    const relation = `${quote(table.nspname)}.${quote(table.relname)}`;
    const rows = (
      await admin.query(
        `SELECT to_jsonb(t)::text AS row FROM ${relation} t ORDER BY to_jsonb(t)::text LIMIT 101`
      )
    ).rows;
    assert(rows.length <= 100, "Synthetic row budget exceeded");
    // Only this intentionally transient table is excluded from the dump.
    result[relation] = {
      count: table.relname === "step_up_windows" ? 0 : rows.length,
      hash: digest(
        JSON.stringify(table.relname === "step_up_windows" ? [] : rows)
      ),
    };
  }
  const sequences = (
    await admin.query(
      `SELECT n.nspname,c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=ANY($1::text[]) AND c.relkind='S' ORDER BY n.nspname,c.relname LIMIT 64`,
      [schemas]
    )
  ).rows;
  for (const sequence of sequences) {
    const relation = `${quote(sequence.nspname)}.${quote(sequence.relname)}`;
    const rows = (
      await admin.query(
        `SELECT last_value::text,is_called FROM ${relation} LIMIT 1`
      )
    ).rows;
    result[relation] = {
      count: rows.length,
      hash: digest(JSON.stringify(rows)),
    };
  }
  return result;
}
async function saveSnapshot(name: string) {
  writeFileSync(
    path.join(evidence!, `${name}-snapshot.json`),
    JSON.stringify(
      { catalog: await catalog(), data: await dataSnapshot() },
      null,
      2
    ) + "\n"
  );
}
async function compareSnapshot(name: string) {
  const expected = JSON.parse(
    readFileSync(path.join(evidence!, `${name}-snapshot.json`), "utf8")
  );
  const actualCatalog = await catalog();
  for (const [key, value] of Object.entries(expected.catalog))
    assert.deepEqual(
      actualCatalog[key],
      value,
      `Restored ${key} metadata mismatch`
    );
  const actualData = await dataSnapshot();
  assert.deepEqual(
    actualData,
    expected.data,
    "Restored rows/sequences differ outside intentional step-up exclusion"
  );
  writeFileSync(
    path.join(evidence!, `${name}-fidelity.json`),
    JSON.stringify(
      {
        catalogGroups: Object.keys(actualCatalog).length,
        tableAndSequenceGroups: Object.keys(actualData).length,
        rows: Object.values(actualData).reduce((n, t) => n + t.count, 0),
        passed: true,
      },
      null,
      2
    ) + "\n"
  );
}

type Fixture = {
  actor: AdminIdentity;
  revokedOperator: string;
  ghostOperator: string;
  authUser: string;
  providerSession: string;
  missingProviderSession: string;
  live: string;
  revoked: string;
  expired: string;
  foreign: string;
  providerLive: string;
  providerMissing: string;
  keepRequest: string;
  removeRequest: string;
};
function fixture(): Fixture {
  return JSON.parse(readFileSync(statePath, "utf8"));
}
const keepAction = {
  type: "moderation.resolve" as const,
  id: "29030",
  circleId: "29010",
  value: "keep" as const,
  note: "Synthetic evidence reviewed",
};
async function resolve(
  f: Fixture,
  caseId: number,
  binding = appId,
  fingerprint = f.live,
  request: string = randomUUID()
) {
  await runtime.query(
    `SELECT circles_admin.native_moderation_resolve($1::uuid,$2::text,$3::text,$4::text,$5::uuid,$6::text,$7::text,$8::int,$9::int,$10::text) LIMIT 1`,
    [
      f.actor.operatorId,
      f.actor.openId,
      fingerprint,
      binding,
      request,
      digest(`remove:${caseId}`),
      "Synthetic evidence reviewed",
      29010,
      caseId,
      "remove",
    ]
  );
}
async function restore(f: Fixture, postId: number, fingerprint = f.live) {
  await runtime.query(
    `SELECT circles_admin.native_post_restore($1::uuid,$2::text,$3::text,$4::text,$5::uuid,$6::text,$7::text,$8::int) LIMIT 1`,
    [
      f.actor.operatorId,
      f.actor.openId,
      fingerprint,
      appId,
      randomUUID(),
      digest(`restore:${postId}`),
      "Synthetic appeal reviewed",
      postId,
    ]
  );
}
async function hold(postId: number) {
  return (
    await runtime.query(
      `SELECT circles_admin.native_post_removal_hold($1::int) AS hold LIMIT 1`,
      [postId]
    )
  ).rows[0].hold;
}
async function posture() {
  assert.deepEqual(await nativeCapabilityIssues(runtime), []);
  const roles = (
    await owner.query(
      `SELECT rolname,rolcanlogin,rolsuper,rolcreaterole,rolcreatedb,rolinherit,rolbypassrls,rolreplication FROM pg_roles WHERE rolname IN ('circles_admin_runtime','circles_admin_native_executor') ORDER BY rolname LIMIT 2`
    )
  ).rows;
  assert.equal(roles.length, 2);
  for (const role of roles) {
    assert.equal(role.rolcanlogin, role.rolname === "circles_admin_runtime");
    for (const field of [
      "rolsuper",
      "rolcreaterole",
      "rolcreatedb",
      "rolinherit",
      "rolbypassrls",
      "rolreplication",
    ])
      assert.equal(role[field], false);
  }
  const boundary = (
    await owner.query(`SELECT pg_has_role('circles_admin_runtime','circles_admin_native_executor','SET') AS runtime_set,
    pg_has_role('circles_admin_runtime','circles_admin_native_executor','MEMBER') AS runtime_member,
    pg_has_role('postgres','circles_admin_native_executor','SET') AS owner_set,
    has_schema_privilege('circles_admin_native_executor','circles_admin','CREATE') AS executor_create LIMIT 1`)
  ).rows[0];
  assert.deepEqual(boundary, {
    runtime_set: false,
    runtime_member: false,
    owner_set: false,
    executor_create: false,
  });
  const privateTables = (
    await owner.query(
      `SELECT c.relname,c.relrowsecurity,c.relforcerowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='circles_admin' AND c.relkind='r' ORDER BY c.relname LIMIT 32`
    )
  ).rows;
  for (const row of privateTables) {
    // 0010 historically has grants, but no ENABLE/FORCE RLS. Do not silently repair history.
    assert.equal(row.relrowsecurity, row.relname !== "step_up_windows");
    assert.equal(row.relforcerowsecurity, row.relname !== "step_up_windows");
  }
  const helper = (
    await owner.query(`SELECT p.proowner::regrole::text AS owner,p.prosecdef,p.proconfig,
    has_function_privilege('public',p.oid,'EXECUTE') AS public_execute FROM pg_proc p WHERE p.oid='circles_admin.source_user_id_for_open_id(text)'::regprocedure LIMIT 1`)
  ).rows[0];
  assert.deepEqual(helper, {
    owner: "postgres",
    prosecdef: true,
    proconfig: ["search_path=pg_catalog"],
    public_execute: false,
  });
  for (const sql of [
    'SELECT "openId" FROM circles_app.users LIMIT 1',
    "SELECT media FROM circles_app.posts LIMIT 1",
    "SELECT auth_user_id FROM circles_admin.auth_subjects LIMIT 1",
    "SELECT provider_session_id FROM circles_admin.supabase_sessions LIMIT 1",
    "SELECT id FROM auth.users LIMIT 1",
    'SELECT payload FROM circles_app."liveSignals" LIMIT 1',
    "SELECT text FROM circles_app.messages LIMIT 1",
    "SET ROLE circles_admin_native_executor",
    "UPDATE circles_admin.audit SET note='denied'",
    "DELETE FROM circles_admin.audit",
    "TRUNCATE circles_admin.audit",
    "DELETE FROM circles_admin.sessions",
    "UPDATE circles_admin.sessions SET auth_provider='email'",
    "DELETE FROM circles_app.posts WHERE id=29020",
  ])
    await assert.rejects(runtime.query(sql), /permission denied/);
  for (const sql of [
    "UPDATE circles_admin.audit SET note='denied'",
    "DELETE FROM circles_admin.audit",
    "TRUNCATE circles_admin.audit",
  ]) {
    await assert.rejects(owner.query(sql), /immutable/);
  }
  const roleClient = await admin.connect();
  try {
    for (const role of ["anon", "authenticated", "service_role"]) {
      await roleClient.query(`SET ROLE ${role}`);
      try {
        await assert.rejects(
          roleClient.query("SELECT id FROM circles_admin.operators LIMIT 1"),
          /permission denied/
        );
        await assert.rejects(
          roleClient.query(
            "SELECT circles_admin.source_user_id_for_open_id('g29-owner') LIMIT 1"
          ),
          /permission denied/
        );
      } finally {
        await roleClient.query("RESET ROLE");
      }
    }
  } finally {
    roleClient.release();
  }
}
async function sessionEvidence(f: Fixture) {
  const find = (fingerprint: string, openId = f.actor.openId!) =>
    findDurableAdminSession(runtime, {
      fingerprint,
      openId,
      appId,
      now: new Date(),
    });
  assert.equal((await find(f.live))?.sourceUserId, "29001");
  assert.equal((await find(f.providerLive))?.id, f.actor.operatorId);
  for (const fingerprint of [
    f.revoked,
    f.expired,
    f.foreign,
    f.providerMissing,
  ])
    assert.equal(await find(fingerprint), null);
  assert.equal(await findActiveOperator(runtime, "g29-revoked"), null);
  assert.equal(
    (await findActiveOperator(runtime, "g29-owner"))?.id,
    f.actor.operatorId
  );
  assert.equal(
    (
      await runtime.query(
        "SELECT circles_admin.source_user_id_for_open_id('g29-ghost') AS id LIMIT 1"
      )
    ).rows[0].id,
    null
  );
  assert.equal(
    (
      await runtime.query(
        "SELECT circles_admin.supabase_session_allowed($1) AS allowed LIMIT 1",
        [f.providerMissing]
      )
    ).rows[0].allowed,
    false
  );
  for (const [binding, fingerprint] of [
    ["wrong-app", f.live],
    [appId, f.revoked],
    [appId, f.providerMissing],
  ]) {
    await assert.rejects(
      resolve(f, 29031, binding, fingerprint),
      /app-bound session/
    );
  }
}
async function invalidate(f: Fixture, mode: string) {
  await check(
    "intentional recovery revokes every restored admin and source session, retains all rows/bindings, and restores no step-up uses",
    async () => {
      const before = await dataSnapshot();
      assert.equal(
        (
          await owner.query(
            "SELECT count(*)::int AS n FROM circles_admin.step_up_windows LIMIT 1"
          )
        ).rows[0].n,
        0
      );
      assert.equal(
        await consumeStepUpWindow(runtime, f.actor.operatorId, f.live),
        false
      );
      // Recovery policy, not an application change. Restore target stays offline.
      await owner.query("BEGIN");
      try {
        await owner.query(
          "UPDATE circles_admin.sessions SET revoked_at=now() WHERE revoked_at IS NULL"
        );
        await owner.query(
          'UPDATE circles_app."applicationSessions" SET "revokedAt"=now() WHERE "revokedAt" IS NULL'
        );
        await owner.query("COMMIT");
      } catch (error) {
        await owner.query("ROLLBACK");
        throw error;
      }
      const after = await dataSnapshot();
      for (const [relation, original] of Object.entries(before)) {
        assert.equal(
          after[relation]?.count,
          original.count,
          `Recovery lost evidence in ${relation}`
        );
        if (
          ![
            '"circles_admin"."sessions"',
            '"circles_app"."applicationSessions"',
          ].includes(relation)
        )
          assert.deepEqual(after[relation], original, relation);
      }
      for (const fingerprint of [
        f.live,
        f.providerLive,
        f.revoked,
        f.expired,
        f.foreign,
        f.providerMissing,
      ]) {
        assert.equal(
          await findDurableAdminSession(runtime, {
            fingerprint,
            openId: f.actor.openId!,
            appId,
            now: new Date(),
          }),
          null
        );
        assert.equal(
          (
            await runtime.query(
              "SELECT circles_admin.supabase_session_allowed($1) AS allowed LIMIT 1",
              [fingerprint]
            )
          ).rows[0].allowed,
          false
        );
      }
      await assert.rejects(resolve(f, 29031), /app-bound session/);
      if (mode === "base")
        await assert.rejects(
          executeNativeAction(runtime, f.actor, keepAction, f.keepRequest),
          error => error instanceof AdminServiceError && error.status === 403
        );
      if (mode === "hold")
        await assert.rejects(restore(f, 29020), /app-bound session/);
      assert.equal(
        (
          await owner.query(
            'SELECT count(*)::int AS n FROM circles_app."applicationSessions" WHERE "revokedAt" IS NULL LIMIT 1'
          )
        ).rows[0].n,
        0
      );
      writeFileSync(
        path.join(evidence!, `${mode}-invalidation.json`),
        JSON.stringify(
          {
            passed: true,
            rowsPreserved: true,
            allRestoredSessionsRevoked: true,
            stepUpWindowsEmpty: true,
            oauthCsrf:
              "Browser nonce cookies are not DB rows; discard browser pending flows. Actual HTTP/provider acceptance not performed.",
          },
          null,
          2
        ) + "\n"
      );
    }
  );
}
async function prepareBase() {
  await check(
    "reuse complete fixture and align only four current source-derived child indexes; no historical missing-constraint bypass",
    async () => {
      const count = (
        await owner.query(
          "SELECT count(*)::int AS n FROM pg_indexes WHERE schemaname='circles_app' LIMIT 1"
        )
      ).rows[0].n;
      assert.equal(count, 70);
      const names = [
        "messages_author_idx",
        "comments_author_idx",
        "reports_reporter_idx",
        "moderation_cases_subject_user_idx",
      ];
      for (const name of names) {
        const indexes = MOBILE_SCHEMA.tables
          .flatMap<(typeof MOBILE_SCHEMA.tables)[number]["indexes"][number]>(
            table => table.indexes
          )
          .filter(index => index.index_name === name);
        assert.equal(indexes.length, 1);
        assert.equal(indexes[0]!.is_unique, false);
        assert.equal(indexes[0]!.constraint_backed, false);
        await owner.query(indexes[0]!.definition);
      }
      assert.equal(
        (
          await owner.query(
            "SELECT count(*)::int AS n FROM pg_indexes WHERE schemaname='circles_app' LIMIT 1"
          )
        ).rows[0].n,
        74
      );
    }
  );
  const f: Fixture = {
    actor: {
      id: "29001",
      operatorId: randomUUID(),
      name: "Synthetic backup owner",
      email: "g29-owner@example.test",
      openId: "g29-owner",
      role: "owner",
      isPlatformAdmin: true,
      sessionFingerprint: fingerprintSessionId(randomUUID()),
      expiresAt: new Date(Date.now() + 3600000),
    },
    revokedOperator: randomUUID(),
    ghostOperator: randomUUID(),
    authUser: randomUUID(),
    providerSession: randomUUID(),
    missingProviderSession: randomUUID(),
    live: "",
    revoked: fingerprintSessionId(randomUUID()),
    expired: fingerprintSessionId(randomUUID()),
    foreign: fingerprintSessionId(randomUUID()),
    providerLive: fingerprintSessionId(randomUUID()),
    providerMissing: fingerprintSessionId(randomUUID()),
    keepRequest: randomUUID(),
    removeRequest: randomUUID(),
  };
  f.live = f.actor.sessionFingerprint;
  await owner.query(`INSERT INTO circles_app.users(id,"openId",name,role) VALUES(29001,'g29-owner','Synthetic owner','admin'),(29002,'g29-author','Synthetic author','user'),(29003,'g29-revoked','Synthetic revoked','user');
    INSERT INTO circles_app.circles(id,"ownerId",name,description,category,privacy) VALUES(29010,29001,'Synthetic private circle','Evidence only','Testing','private'),(29011,29002,'Foreign circle','Evidence only','Testing','private');
    INSERT INTO circles_app.memberships("circleId","userId",role) VALUES(29010,29001,'owner');
    INSERT INTO circles_app.posts(id,"authorId","circleId",text,media,"mediaType") SELECT n,29002,29010,'Retained synthetic content '||n,'synthetic://media/'||n,'photo' FROM generate_series(29020,29025) n;
    INSERT INTO circles_app.comments("postId","authorId",text) VALUES(29020,29002,'Retained synthetic comment');
    INSERT INTO circles_app.reactions("postId","userId") VALUES(29020,29002);
    INSERT INTO circles_app.bookmarks("postId","userId") VALUES(29020,29002);
    INSERT INTO circles_app."moderationCases"(id,"circleId","postId","sourcePostId","subjectUserId","reportCount",reasons) SELECT n+10,29010,n,n,29002,1,'[]'::jsonb FROM generate_series(29020,29025) n;
    UPDATE circles_app.circles SET "pinnedPostId"=29020 WHERE id=29010;`);
  await owner.query(
    "INSERT INTO circles_admin.operators(id,name,email,open_id,role,status) VALUES($1,'Synthetic backup owner','g29-owner@example.test','g29-owner','owner','active'),($2,'Synthetic revoked','g29-revoked@example.test','g29-revoked','moderator','revoked'),($3,'Synthetic ghost','g29-ghost@example.test','g29-ghost','analyst','active')",
    [f.actor.operatorId, f.revokedOperator, f.ghostOperator]
  );
  for (const fingerprint of [
    f.live,
    f.revoked,
    f.providerLive,
    f.providerMissing,
    f.foreign,
  ]) {
    await createDurableAdminSession(runtime, {
      operatorId: f.actor.operatorId,
      fingerprint,
      appId: fingerprint === f.foreign ? "foreign-app" : appId,
      expiresAt: new Date(f.actor.expiresAt),
    });
  }
  await revokeDurableAdminSessions(runtime, [f.revoked]);
  await owner.query(
    "INSERT INTO circles_admin.sessions(fingerprint,operator_id,app_id,created_at,expires_at) VALUES($1,$2,$3,now()-interval '2 hours',now()-interval '1 hour')",
    [f.expired, f.actor.operatorId, appId]
  );
  await provider.query("INSERT INTO auth.users(id) VALUES($1)", [f.authUser]);
  await provider.query(
    "INSERT INTO auth.sessions(id,user_id,aal,not_after) VALUES($1,$3,'aal2',now()+interval '2 hours'),($2,$3,'aal2',now()+interval '2 hours')",
    [f.providerSession, f.missingProviderSession, f.authUser]
  );
  await owner.query(
    "INSERT INTO circles_admin.auth_subjects(auth_user_id,operator_id) VALUES($1,$2)",
    [f.authUser, f.actor.operatorId]
  );
  const tokenExpiry = new Date(Date.now() + 7200000);
  for (const [fingerprint, providerId] of [
    [f.providerLive, f.providerSession],
    [f.providerMissing, f.missingProviderSession],
  ]) {
    await runtime.query(
      "SELECT circles_admin.bind_supabase_session($1,$2::uuid,$3::uuid,$4::timestamptz) LIMIT 1",
      [fingerprint, f.authUser, providerId, tokenExpiry]
    );
  }
  await provider.query("DELETE FROM auth.sessions WHERE id=$1", [
    f.missingProviderSession,
  ]);
  await owner.query(
    "INSERT INTO circles_app.\"applicationSessions\"(\"sessionFingerprint\",\"userOpenId\",\"appId\",\"expiresAt\",\"revokedAt\") VALUES($1,'g29-author','synthetic-consumer',now()+interval '1 hour',NULL),($2,'g29-author','synthetic-consumer',now()+interval '1 hour',now())",
    [digest("consumer-live"), digest("consumer-revoked")]
  );
  await owner.query(
    "INSERT INTO circles_admin.saved_views(id,owner_operator_id,name,table_name,shared) VALUES($1,$2,'Synthetic shared','posts',true),($3,$2,'Synthetic private','posts',false)",
    [randomUUID(), f.actor.operatorId, randomUUID()]
  );
  await owner.query(
    "INSERT INTO circles_admin.review_handoffs(case_id,circle_id,assignee_operator_id) VALUES(29031,29010,$1)",
    [f.actor.operatorId]
  );
  await grantStepUpWindow(runtime, f.actor.operatorId, f.live);
  writeFileSync(statePath, JSON.stringify(f, null, 2) + "\n");
  await check(
    "current-source readiness and approved native keep/new-call/replay survive without authority shortcuts",
    async () => {
      const ready = await sourceParityStatus(runtime, f.actor);
      assert.equal(ready.sourceWritesReady, true, JSON.stringify(ready.issues));
      assert.equal(
        (await executeNativeAction(runtime, f.actor, keepAction, f.keepRequest))
          .idempotent,
        false
      );
      assert.equal(
        (await executeNativeAction(runtime, f.actor, keepAction, f.keepRequest))
          .idempotent,
        true
      );
      await assert.rejects(
        executeNativeAction(
          runtime,
          f.actor,
          { ...keepAction, note: "Different payload" },
          f.keepRequest
        ),
        error => error instanceof AdminServiceError && error.status === 409
      );
    }
  );
  await check(
    "current private role/ACL/RLS/native and append-only posture",
    posture
  );
  await check(
    "identity, application affinity, expiry, revocation and missing-provider binding independently deny",
    () => sessionEvidence(f)
  );
  await check(
    "short MFA use window is present before backup exclusion",
    async () => {
      assert.equal(
        (
          await owner.query(
            "SELECT count(*)::int AS n FROM circles_admin.step_up_windows WHERE uses_remaining=3 LIMIT 1"
          )
        ).rows[0].n,
        1
      );
    }
  );
  await saveSnapshot("base");
}
async function holdReleaseGate(f: Fixture) {
  const ready = await sourceParityStatus(runtime, f.actor);
  assert.equal(ready.sourceWritesReady, false);
  for (const request of [f.keepRequest, randomUUID()]) {
    await assert.rejects(
      executeNativeAction(runtime, f.actor, keepAction, request),
      error => error instanceof AdminServiceError && error.status === 503
    );
  }
  await assert.rejects(
    runtime.query(
      "SELECT circles_admin.native_assert_replay($1::uuid,$2,$3,$4,'post.restore',29020,NULL) LIMIT 1",
      [f.actor.operatorId, f.actor.openId, f.live, appId]
    ),
    /unknown replay action/
  );
  console.log(
    "G11_LIMIT extended source schema is not accepted; exact 004 has no post.restore replay branch. No successor fabricated."
  );
}
async function prepareHold() {
  const f = fixture();
  await check(
    "prepared optional install preserves sealed grants/RLS but is not current API activation",
    async () => {
      await posture();
      await holdReleaseGate(f);
    }
  );
  await check(
    "first removal retains content/media/pin/comments/reactions; identical decision cannot reset clock",
    async () => {
      await resolve(f, 29031, appId, f.live, f.removeRequest);
      const original = await hold(29021);
      await resolve(f, 29031);
      assert.deepEqual(await hold(29021), original);
      // Main evidence post had a preexisting first removal: preserve its clock.
      await owner.query(`INSERT INTO circles_app."contentTakedowns"("targetType","targetId",reason,source,"createdAt","purgeAfter") VALUES('post',29020,'Earlier synthetic removal','circle_moderation',now()-interval '20 days',now()+interval '70 days'),('post',29022,'Author deletion','author_deleted',now()-interval '10 days',now()+interval '80 days');
      INSERT INTO circles_app."moderationAppeals"("caseId",status) VALUES(29030,'pending');`);
      assert.equal((await hold(29020)).appealPending, true);
      await resolve(f, 29032);
      await resolve(f, 29033);
      await owner.query(
        `UPDATE circles_app."contentTakedowns" SET "purgedAt"=now() WHERE "targetId"=29023; DELETE FROM circles_app.posts WHERE id=29023`
      );
      await assert.rejects(restore(f, 29022), /author deleted/);
      await assert.rejects(restore(f, 29023), /permanently deleted/);
      assert.equal(
        (
          await owner.query(
            "SELECT media FROM circles_app.posts WHERE id=29020 LIMIT 1"
          )
        ).rows[0].media,
        "synthetic://media/29020"
      );
      assert.equal(
        (
          await owner.query(
            'SELECT "pinnedPostId" AS pin FROM circles_app.circles WHERE id=29010 LIMIT 1'
          )
        ).rows[0].pin,
        29020
      );
      assert.equal(
        (
          await owner.query(
            'SELECT count(*)::int AS n FROM circles_app.comments WHERE "postId"=29020 LIMIT 1'
          )
        ).rows[0].n,
        1
      );
      assert.equal(
        (
          await owner.query(
            'SELECT count(*)::int AS n FROM circles_app.reactions WHERE "postId"=29020 LIMIT 1'
          )
        ).rows[0].n,
        1
      );
    }
  );
  await saveSnapshot("hold");
}
async function restored(mode: string) {
  const f = fixture();
  await check(
    "exact rows/IDs/sequence clocks and all catalog ownership/ACL/constraint/policy/trigger/routine groups restored",
    () => compareSnapshot(mode)
  );
  await check(
    "restored least-privileged roles, private RLS/grants, helper authority and immutable audit",
    posture
  );
  await check(
    "restored authority and independent app/session/provider/identity denials before intentional invalidation",
    () => sessionEvidence(f)
  );
  await check(
    "restored resource-bound saved views deny private foreign ownership without a viewing actor",
    async () => {
      assert.equal(
        (
          await runtime.query(
            "SELECT name FROM circles_admin.saved_views ORDER BY name LIMIT 4"
          )
        ).rows.length,
        1
      );
    }
  );
  if (mode === "base") {
    await check(
      "restored current-source base readiness and canonical replay recheck actual resource authority",
      async () => {
        const ready = await sourceParityStatus(runtime, f.actor);
        assert.equal(
          ready.sourceWritesReady,
          true,
          JSON.stringify(ready.issues)
        );
        assert.equal(
          (
            await executeNativeAction(
              runtime,
              f.actor,
              keepAction,
              f.keepRequest
            )
          ).idempotent,
          true
        );
        await owner.query(
          'UPDATE circles_app.memberships SET role=\'member\' WHERE "circleId"=29010 AND "userId"=29001'
        );
        try {
          await assert.rejects(
            executeNativeAction(runtime, f.actor, keepAction, f.keepRequest),
            error => error instanceof AdminServiceError && error.status === 403
          );
        } finally {
          await owner.query(
            'UPDATE circles_app.memberships SET role=\'owner\' WHERE "circleId"=29010 AND "userId"=29001'
          );
        }
      }
    );
    await check(
      "restored base permits a new app/resource-bound home write and sealed read without changing its pin",
      async () => {
        await executeNativeAction(
          runtime,
          f.actor,
          {
            type: "circle.home",
            circleId: "29010",
            value: {
              welcomeMessage: "Synthetic recovered welcome",
              rules: ["Retain evidence"],
            },
            note: "Synthetic recovered home",
          },
          randomUUID()
        );
        const home = (
          await runtime.query(
            "SELECT circles_admin.native_circle_home_read($1::uuid,$2,$3,$4,29010) AS home LIMIT 1",
            [f.actor.operatorId, f.actor.openId, f.live, appId]
          )
        ).rows[0].home;
        assert.equal(home.welcomeMessage, "Synthetic recovered welcome");
        assert.equal(
          (
            await owner.query(
              'SELECT "pinnedPostId" AS pin FROM circles_app.circles WHERE id=29010 LIMIT 1'
            )
          ).rows[0].pin,
          29020
        );
      }
    );
  } else {
    await check(
      "restored optional appeal/hold/tombstone retains first clock/media/pin and remains schema/replay-blocked",
      async () => {
        await holdReleaseGate(f);
        const held = await hold(29020);
        assert.equal(held.appealPending, true);
        assert.equal(held.source, "circle_moderation");
        assert.equal(
          Date.parse(held.purgeAfter) - Date.parse(held.removedAt),
          90 * 24 * 60 * 60 * 1000
        );
        const before = await hold(29021);
        await assert.rejects(
          resolve(f, 29031, appId, f.live, f.removeRequest),
          /already been used/
        );
        assert.deepEqual(await hold(29021), before);
        await resolve(f, 29031);
        assert.deepEqual(await hold(29021), before);
        await assert.rejects(restore(f, 29022), /author deleted/);
        await assert.rejects(restore(f, 29023), /permanently deleted/);
        await assert.rejects(
          runtime.query(
            'SELECT id FROM circles_app."moderationAppeals" LIMIT 1'
          ),
          /permission denied/
        );
        await assert.rejects(
          runtime.query(
            'SELECT "targetId" FROM circles_app."contentTakedowns" LIMIT 1'
          ),
          /permission denied/
        );
        // Direct sealed SQL restore is a local mechanism proof, NOT API/replay activation.
        await restore(f, 29021);
        assert.equal(await hold(29021), null);
        assert.equal(
          (
            await owner.query(
              "SELECT media FROM circles_app.posts WHERE id=29020 LIMIT 1"
            )
          ).rows[0].media,
          "synthetic://media/29020"
        );
        assert.equal(
          (
            await owner.query(
              'SELECT "pinnedPostId" AS pin FROM circles_app.circles WHERE id=29010 LIMIT 1'
            )
          ).rows[0].pin,
          29020
        );
      }
    );
    await check(
      "restored optional FORCE RLS independently denies executor writes and rolls back source/audit work",
      async () => {
        const before = await dataSnapshot();
        const sequenceBefore = (
          await owner.query(
            'SELECT last_value::int AS value FROM circles_app."contentTakedowns_id_seq" LIMIT 1'
          )
        ).rows[0].value;
        await owner.query(
          'DROP POLICY circles_admin_native_exec_contenttakedowns ON circles_app."contentTakedowns"'
        );
        try {
          await assert.rejects(resolve(f, 29034), /row-level security/);
        } finally {
          await owner.query(
            'CREATE POLICY circles_admin_native_exec_contenttakedowns ON circles_app."contentTakedowns" AS PERMISSIVE FOR ALL TO circles_admin_native_executor USING(true) WITH CHECK(true)'
          );
        }
        const after = await dataSnapshot();
        // nextval is intentionally nontransactional, including denied INSERTs.
        // Permit only this one identity gap; every table/audit row stays exact.
        const sequenceAfter = (
          await owner.query(
            'SELECT last_value::int AS value FROM circles_app."contentTakedowns_id_seq" LIMIT 1'
          )
        ).rows[0].value;
        assert.equal(sequenceAfter, sequenceBefore + 1);
        delete before['"circles_app"."contentTakedowns_id_seq"'];
        delete after['"circles_app"."contentTakedowns_id_seq"'];
        assert.deepEqual(after, before);
      }
    );
  }
  await invalidate(f, mode);
}

try {
  await check(
    "own fresh PostgreSQL17 socket, database and non-superuser owner identity",
    async () => {
      const row = (
        await admin.query(
          "SELECT current_setting('data_directory') AS data,current_setting('listen_addresses') AS listen,current_setting('server_version_num')::int AS version,current_database() AS database,session_user LIMIT 1"
        )
      ).rows[0];
      assert.equal(row.data, path.join(socket!, "data"));
      assert.equal(row.listen, "");
      assert(row.version >= 170000 && row.version < 180000);
      assert.equal(row.database, database);
      assert.equal(row.session_user, process.env.G29_SUPERUSER);
      assert.equal(
        (
          await owner.query(
            "SELECT rolsuper FROM pg_roles WHERE rolname=current_user LIMIT 1"
          )
        ).rows[0].rolsuper,
        false
      );
    }
  );
  await check(
    "PG17 literal-array deparser normalization preserves changed values and nonmatching casts",
    async () => {
      const old =
        "ANY ((ARRAY['email'::character varying, 'supabase'::character varying])::text[])";
      const restored =
        "ANY (ARRAY[('email'::character varying)::text, ('supabase'::character varying)::text])";
      assert.equal(canonicalTextArray(old), canonicalTextArray(restored));
      assert.notEqual(
        canonicalTextArray(old),
        canonicalTextArray(restored.replace("'email'", "'changed'"))
      );
      assert.equal(
        canonicalTextArray("CHECK (x::integer > 0) NOT VALID"),
        "CHECK (x::integer > 0) NOT VALID"
      );
      assert.equal(canonicalTextArray(null), null);
    }
  );
  if (phase === "prepare-base") await prepareBase();
  else if (phase === "prepare-hold") await prepareHold();
  else await restored(phase === "verify-base" ? "base" : "hold");
  console.log(`CURRENT_BACKUP_ASSERTION_GROUPS ${phase}=${passed}`);
} finally {
  const cleanup = await Promise.allSettled(pools.map(pool => pool.end()));
  assert(
    cleanup.every(result => result.status === "fulfilled"),
    "Fixture pool cleanup failed"
  );
}
