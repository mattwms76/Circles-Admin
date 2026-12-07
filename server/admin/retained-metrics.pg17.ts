// Author: Grok
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { Pool } from "pg";
import {
  readRetainedMetrics,
  RetainedMetricsAuthorityError,
} from "./retained-metrics";
import { parseRetainedMetricsWindow } from "../../shared/retained-metrics";
import type { AdminTransactionalPool } from "./types";

const socket = process.env.G08_SOCKET;
if (!socket?.startsWith("/tmp/circles-g08."))
  throw new Error("Only an owned G08 socket is accepted");
if (
  readFileSync(`${socket}/.g08-owned`, "utf8").trim() !==
  process.env.G08_OWNER_PID
)
  throw new Error("G08 ownership mismatch");
const options = {
  host: socket,
  port: 55483,
  database: "postgres",
  connectionTimeoutMillis: 5000,
  statement_timeout: 8000,
};
const owner = new Pool({ ...options, user: "postgres", max: 3 });
const runtime = new Pool({ ...options, user: "circles_admin_runtime", max: 3 });
const authOwner = new Pool({ ...options, user: "supabase_admin", max: 1 });
const inspector = new Pool({ ...options, user: "fixture_superuser", max: 1 });
const output = process.env.G08_EVIDENCE;
if (!output?.startsWith("/home/ubuntu/circles-cross-app/G08/"))
  throw new Error("Owned evidence directory required");
const app = "fixture-g08";
const actor = {
  operatorId: randomUUID(),
  openId: `g08-${randomUUID()}`,
  sessionFingerprint: createHash("sha256").update(randomUUID()).digest("hex"),
};
const window = {
  from: "2026-12-01T00:00:00.000Z",
  to: "2026-12-03T00:00:00.000Z",
};
const readiness = { source: async () => true, capability: async () => true }; // Explicit test-only subset integration seam; not exact 49-table health proof.
const results: string[] = [];
async function check(label: string, work: () => Promise<void>) {
  await work();
  results.push(label);
  console.log(`PASS ${label}`);
}
async function user(
  label: string,
  dob = "2000-01-01",
  verification = "verified"
) {
  const result = await owner.query(
    `INSERT INTO circles_app.users ("openId",name,role) VALUES ($1::text,$1::text,'user') RETURNING id`,
    [`fixture-${label}-${randomUUID()}`]
  );
  const id = result.rows[0].id as number;
  await owner.query(
    `INSERT INTO circles_app."userAgeRecords" ("userId","dateOfBirth",status,"verificationMethod","verificationStatus") VALUES ($1,$2,'accepted','fixture',$3)`,
    [id, dob, verification]
  );
  return id;
}
async function circle(
  id: number,
  privacy = "public",
  space: string | null = "adult"
) {
  const result = await owner.query(
    `INSERT INTO circles_app.circles ("ownerId",name,description,category,privacy,image,color,space,"createdAt") VALUES ($1,'fixture','fixture','fixture',$2,'','',$3,$4) RETURNING id`,
    [id, privacy, space, window.from]
  );
  return result.rows[0].id as number;
}
async function post(
  author: number,
  circleId: number | null,
  at = window.from,
  space: string | null = "adult"
) {
  const result = await owner.query(
    `INSERT INTO circles_app.posts ("authorId","circleId",text,"createdAt",space) VALUES ($1,$2,'fixture private content not projected',$3,$4) RETURNING id`,
    [author, circleId, at, space]
  );
  return result.rows[0].id as number;
}
const read = (context = actor, appId = app) =>
  readRetainedMetrics(
    runtime as unknown as AdminTransactionalPool,
    context,
    appId,
    window,
    readiness
  );
async function forbiddenSql(sql: string) {
  const client = await runtime.connect();
  try {
    await assert.rejects(
      client.query(sql),
      (error: unknown) => (error as { code?: string }).code === "42501"
    );
  } finally {
    client.release();
  }
}
try {
  const facts = await inspector.query(
    "SELECT current_setting('data_directory') data, current_setting('listen_addresses') listen, current_setting('server_version') version"
  );
  assert.equal(facts.rows[0].data, `${socket}/data`);
  assert.equal(facts.rows[0].listen, "");
  assert.equal(facts.rows[0].version, "17.11");
  const actorSource = await owner.query(
    `INSERT INTO circles_app.users ("openId",name,role) VALUES ($1,'fixture actor','user') RETURNING id`,
    [actor.openId]
  );
  const actorId = actorSource.rows[0].id as number;
  await owner.query(
    `INSERT INTO circles_app."userAgeRecords" ("userId","dateOfBirth",status,"verificationMethod","verificationStatus") VALUES ($1,'2000-01-01','accepted','fixture','verified')`,
    [actorId]
  );
  await owner.query(
    `INSERT INTO circles_admin.operators (id,name,email,open_id,role,status) VALUES ($1,'fixture operator','g08@example.invalid',$2,'analyst','active')`,
    [actor.operatorId, actor.openId]
  );
  await owner.query(
    `INSERT INTO circles_admin.sessions (fingerprint,operator_id,app_id,expires_at) VALUES ($1,$2,$3,now()+interval '1 hour')`,
    [actor.sessionFingerprint, actor.operatorId, app]
  );
  const visibleAuthor = await user("visible");
  const blocked = await user("blocked");
  const suspended = await user("suspended");
  const teen = await user("teen", "2010-01-01");
  const selfDeclared = await user("self", "2000-01-01", "self_declared");
  const newlyAdult = await user("new-adult", "2008-12-02");
  await owner.query(
    `INSERT INTO circles_app."userBlocks" ("blockerId","blockedId") VALUES ($1,$2)`,
    [blocked, actorId]
  );
  await owner.query(
    `INSERT INTO circles_app."accountSuspensions" ("userId",reason,"suspendedBy") VALUES ($1,'fixture suspension',$2)`,
    [suspended, actorId]
  );
  const visibleCircle = await circle(visibleAuthor);
  const privateCircle = await circle(visibleAuthor, "private");
  const blockedCircle = await circle(blocked);
  const suspendedCircle = await circle(suspended);
  const teenCircle = await circle(teen, "public", "teen");
  await circle(visibleAuthor, "public", null);
  await circle(selfDeclared);
  const atFrom = await post(visibleAuthor, visibleCircle);
  await post(visibleAuthor, null, "2026-12-02T23:59:59.999Z");
  await post(visibleAuthor, null, "2026-11-30T23:59:59.999Z");
  await post(visibleAuthor, visibleCircle, window.to);
  await post(visibleAuthor, null, "2026-12-02T00:00:00.000Z", null);
  await post(newlyAdult, null, "2026-12-02T00:00:00.000Z", null);
  await post(newlyAdult, null, "2026-12-01T00:00:00.000Z", null); // Teen at creation: excluded.
  await post(newlyAdult, null, "2026-12-01T00:00:00.000Z", "teen");
  await post(visibleAuthor, privateCircle);
  await post(visibleAuthor, blockedCircle);
  await post(visibleAuthor, suspendedCircle);
  await post(teen, teenCircle, window.from, "teen");
  await post(blocked, visibleCircle);
  await post(suspended, visibleCircle);
  await post(selfDeclared, visibleCircle);
  for (const source of [
    "admin",
    "circle_moderation",
    "moderator_removed",
    "author_deleted",
  ]) {
    const id = await post(visibleAuthor, visibleCircle);
    await owner.query(
      `INSERT INTO circles_app."contentTakedowns" ("targetType","targetId",reason,source) VALUES ('post',$1,'fixture removal',$2)`,
      [id, source]
    );
  }
  await owner.query(
    `INSERT INTO circles_app.follows ("followerId","followingId") VALUES ($1,$2)`,
    [actorId, visibleAuthor]
  );
  await owner.query(
    `INSERT INTO circles_app."activityItems" ("recipientId",kind,"sourceId","readAt") VALUES ($1,'comment_on_your_post',1,NULL),($1,'comment_on_your_post',2,now())`,
    [actorId]
  );
  await owner.query(
    `INSERT INTO circles_app."socialUploads" ("userId","storageKey",url,"mimeType",bytes,"claimedAt") VALUES ($1,'fixture-key-1','fixture://hidden','image/jpeg',10,NULL),($1,'fixture-key-2','fixture://hidden','image/jpeg',20,now())`,
    [actorId]
  );
  const stream = await owner.query(
    `INSERT INTO circles_app.streams ("hostId",title,status) VALUES ($1,'fixture stream','live') RETURNING id`,
    [visibleAuthor]
  );
  await owner.query(
    `INSERT INTO circles_app."activeHostLeases" ("hostId","streamId","lastHeartbeatAt") VALUES ($1,$2,now())`,
    [visibleAuthor, stream.rows[0].id]
  );
  await check(
    "actual service → fixed SQL, UTC boundaries, privacy/age/takedown exclusions",
    async () => {
      const dto = await read();
      assert.equal(dto.unavailableReason, null);
      assert.equal(dto.metrics.publicCircles.value, 1);
      assert.equal(dto.metrics.publicPosts.value, 6);
      assert.deepEqual(
        dto.buckets.map(b => [b.publicCircles, b.publicPosts]),
        [
          [1, 1],
          [0, 3],
        ]
      );
      assert.equal(dto.metrics.follows.value, 1);
      assert.equal(dto.metrics.activityItems.value, 2);
      assert.equal(dto.metrics.unreadActivityItems.value, 1);
      assert.equal(dto.metrics.uploadBytes.value, 30);
      assert.equal(dto.metrics.claimedUploads.value, 1);
      assert.equal(dto.metrics.activeHostLeases.value, 1);
      assert.equal(dto.legacyTotals, null);
      const serialized = JSON.stringify(dto);
      for (const privateField of [
        "authorId",
        "userId",
        "sessionFingerprint",
        "fixture-key",
        "fixture private",
        "dateOfBirth",
        "openId",
      ])
        assert(!serialized.includes(privateField));
      writeFileSync(
        `${output}/measured-dto.json`,
        JSON.stringify(dto, null, 2) + "\n"
      );
    }
  );
  await check(
    "all currently approved console roles retain public-only scope, no platform-admin bypass",
    async () => {
      for (const role of ["admin", "moderator", "analyst"]) {
        await owner.query(
          "UPDATE circles_admin.operators SET role=$2 WHERE id=$1",
          [actor.operatorId, role]
        );
        const dto = await read();
        assert.equal(dto.scope.operatorRole, role);
        assert.equal(dto.metrics.publicPosts.value, 6);
      }
      const ownerId = await user("owner");
      const source = await owner.query(
        'SELECT "openId" FROM circles_app.users WHERE id=$1 LIMIT 1',
        [ownerId]
      );
      const ownerActor = {
        operatorId: randomUUID(),
        openId: source.rows[0].openId as string,
        sessionFingerprint: createHash("sha256")
          .update(randomUUID())
          .digest("hex"),
      };
      // Schema-owner insertion is synthetic fixture provisioning, not owner promotion/trigger bypass.
      await owner.query(
        "INSERT INTO circles_admin.operators (id,name,email,open_id,role,status) VALUES ($1,'fixture owner','g08-owner@example.invalid',$2,'owner','active')",
        [ownerActor.operatorId, ownerActor.openId]
      );
      await owner.query(
        "INSERT INTO circles_admin.sessions (fingerprint,operator_id,app_id,expires_at) VALUES ($1,$2,$3,now()+interval '1 hour')",
        [ownerActor.sessionFingerprint, ownerActor.operatorId, app]
      );
      const ownerDto = await read(ownerActor);
      assert.equal(ownerDto.scope.operatorRole, "owner");
      assert.equal(ownerDto.metrics.publicPosts.value, 8); // Different source actor has no block pair; private/teen/taken-down rows still excluded.
      await owner.query(
        "UPDATE circles_app.users SET role='admin' WHERE id=$1",
        [actorId]
      );
      assert.equal((await read()).metrics.publicPosts.value, 6);
    }
  );
  await check(
    "source deletion revises retained total and creation bucket, not event history",
    async () => {
      await owner.query("DELETE FROM circles_app.posts WHERE id=$1", [atFrom]);
      const dto = await read();
      assert.equal(dto.metrics.publicPosts.value, 5);
      assert.equal(dto.buckets[0]?.publicPosts, 0);
    }
  );
  await check(
    "90 day upper bound actual SQL and successful empty window zeros",
    async () => {
      const from = "2026-01-01T00:00:00.000Z";
      const to = new Date(Date.parse(from) + 90 * 86400000).toISOString();
      const dto = await readRetainedMetrics(
        runtime as unknown as AdminTransactionalPool,
        actor,
        app,
        { from, to },
        readiness
      );
      assert.equal(dto.buckets.length, 90);
      assert(dto.buckets.every(b => b.publicPosts === 0));
      assert.equal(dto.metrics.publicPosts.status, "measured");
    }
  );
  await check(
    "self-declared actor and suspended actor have unavailable directory, not measured zero",
    async () => {
      await owner.query(
        `UPDATE circles_app."userAgeRecords" SET "verificationStatus"='self_declared' WHERE "userId"=$1`,
        [actorId]
      );
      let dto = await read();
      assert.equal(dto.metrics.publicPosts.value, null);
      assert.equal(dto.metrics.follows.value, 1);
      assert(dto.buckets.every(b => b.publicPosts === null));
      await owner.query(
        `UPDATE circles_app."userAgeRecords" SET "verificationStatus"='verified' WHERE "userId"=$1`,
        [actorId]
      );
      await owner.query(
        `INSERT INTO circles_app."accountSuspensions" ("userId",reason) VALUES ($1,'fixture actor suspension')`,
        [actorId]
      );
      dto = await read();
      assert.equal(dto.metrics.publicCircles.value, null);
      await owner.query(
        `DELETE FROM circles_app."accountSuspensions" WHERE "userId"=$1`,
        [actorId]
      );
    }
  );
  await check(
    "actor-bound wrong app/openId/session and current revoked operator/session refuse",
    async () => {
      for (const context of [
        { ...actor, openId: "foreign" },
        { ...actor, sessionFingerprint: "foreign" },
      ])
        await assert.rejects(read(context), RetainedMetricsAuthorityError);
      await assert.rejects(
        read(actor, "foreign-app"),
        RetainedMetricsAuthorityError
      );
      await owner.query(
        "UPDATE circles_admin.operators SET status='revoked' WHERE id=$1",
        [actor.operatorId]
      );
      await assert.rejects(read(), RetainedMetricsAuthorityError);
      await owner.query(
        "UPDATE circles_admin.operators SET status='active' WHERE id=$1",
        [actor.operatorId]
      );
      await owner.query(
        "UPDATE circles_admin.sessions SET revoked_at=now() WHERE fingerprint=$1",
        [actor.sessionFingerprint]
      );
      await assert.rejects(read(), RetainedMetricsAuthorityError);
      await owner.query(
        "UPDATE circles_admin.sessions SET revoked_at=NULL WHERE fingerprint=$1",
        [actor.sessionFingerprint]
      );
    }
  );
  await check(
    "actual provider-bound predicate rejects provider deletion, no raw auth grant",
    async () => {
      const subject = randomUUID();
      const providerSession = randomUUID();
      await authOwner.query("INSERT INTO auth.users (id) VALUES ($1)", [
        subject,
      ]);
      await authOwner.query(
        "INSERT INTO auth.sessions (id,user_id,aal) VALUES ($1,$2,'aal2')",
        [providerSession, subject]
      );
      await owner.query(
        "INSERT INTO circles_admin.auth_subjects (auth_user_id,operator_id,status) VALUES ($1,$2,'active')",
        [subject, actor.operatorId]
      );
      await owner.query(
        "INSERT INTO circles_admin.supabase_sessions (fingerprint,auth_user_id,provider_session_id,token_expires_at) VALUES ($1,$2,$3,now()+interval '1 hour')",
        [actor.sessionFingerprint, subject, providerSession]
      );
      await owner.query(
        "UPDATE circles_admin.sessions SET auth_provider='supabase' WHERE fingerprint=$1",
        [actor.sessionFingerprint]
      );
      assert.equal((await read()).metrics.publicPosts.value, 5);
      await authOwner.query("DELETE FROM auth.sessions WHERE id=$1", [
        providerSession,
      ]);
      await assert.rejects(read(), RetainedMetricsAuthorityError);
      await owner.query(
        "UPDATE circles_admin.sessions SET auth_provider='email' WHERE fingerprint=$1",
        [actor.sessionFingerprint]
      );
    }
  );
  await check(
    "direct runtime private columns, private new tables, writes and executor SET denied",
    async () => {
      for (const sql of [
        'SELECT "dateOfBirth" FROM circles_app."userAgeRecords" LIMIT 1',
        'SELECT "createdAt" FROM circles_app."activityItems" LIMIT 1',
        'SELECT "userId" FROM circles_app."socialUploads" LIMIT 1',
        'SELECT "createdAt" FROM circles_app."socialUploads" LIMIT 1',
        'SELECT "targetId" FROM circles_app."contentTakedowns" LIMIT 1',
        "DELETE FROM circles_app.posts",
        "SET ROLE circles_admin_native_executor",
      ])
        await forbiddenSql(sql);
    }
  );
  await check(
    "sealed routine owner/ACL/search path, narrow grants, policies, transient edges restored",
    async () => {
      const metadata = await owner.query(
        `SELECT p.prosecdef,p.provolatile,r.rolname owner,p.proconfig,has_function_privilege('public',p.oid,'EXECUTE') public,has_function_privilege('circles_admin_runtime',p.oid,'EXECUTE') runtime FROM pg_proc p JOIN pg_roles r ON r.oid=p.proowner WHERE p.oid=to_regprocedure('circles_admin.native_retained_metrics(uuid,text,text,text,timestamptz,timestamptz)')`
      );
      assert.equal(metadata.rows[0].owner, "circles_admin_native_executor");
      assert.equal(metadata.rows[0].public, false);
      assert.equal(metadata.rows[0].runtime, true);
      assert.equal(metadata.rows[0].prosecdef, true);
      assert.equal(metadata.rows[0].provolatile, "v");
      assert.deepEqual(metadata.rows[0].proconfig, [
        "search_path=pg_catalog, circles_admin, circles_app",
      ]);
      const edges = await owner.query(
        "SELECT pg_has_role('postgres','circles_admin_native_executor','MEMBER') member,pg_has_role('postgres','circles_admin_native_executor','SET') installer_set,has_schema_privilege('circles_admin_native_executor','circles_admin','CREATE') create_schema,pg_has_role('circles_admin_runtime','circles_admin_native_executor','SET') runtime_set"
      );
      const beforeEdges = JSON.parse(
        readFileSync(`${output}/executor-edges-before.json`, "utf8")
      );
      assert.deepEqual(edges.rows[0], beforeEdges);
      assert.equal(edges.rows[0].runtime_set, false);
      assert.equal(edges.rows[0].create_schema, false);
      const policies = await owner.query(
        "SELECT count(*)::int amount FROM pg_policies WHERE schemaname='circles_app' AND policyname LIKE 'g08_retained_metrics_%'"
      );
      assert.equal(policies.rows[0].amount, 7);
      writeFileSync(
        `${output}/catalog.json`,
        JSON.stringify(
          {
            routine: metadata.rows,
            edges: edges.rows,
            policies: policies.rows,
          },
          null,
          2
        ) + "\n"
      );
    }
  );
  await check(
    "direct SQL rejects autocommit, 91 days, non-midnight and nonfinite timestamps",
    async () => {
      const client = await runtime.connect();
      try {
        const call =
          "SELECT circles_admin.native_retained_metrics($1::uuid,$2,$3,$4,$5::timestamptz,$6::timestamptz)";
        await assert.rejects(
          client.query(call, [
            actor.operatorId,
            actor.openId,
            actor.sessionFingerprint,
            app,
            window.from,
            window.to,
          ]),
          (e: unknown) =>
            (e as { message: string }).message.startsWith("NATIVE_BAD_REQUEST")
        );
        for (const [from, to] of [
          ["2026-01-01", "2026-04-02"],
          ["2026-12-01T01:00:00Z", window.to],
          ["-infinity", window.to],
          [window.from, window.from],
        ]) {
          await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
          await assert.rejects(
            client.query(call, [
              actor.operatorId,
              actor.openId,
              actor.sessionFingerprint,
              app,
              from,
              to,
            ]),
            (e: unknown) =>
              (e as { message: string }).message.startsWith(
                "NATIVE_BAD_REQUEST"
              )
          );
          await client.query("ROLLBACK");
        }
      } finally {
        client.release();
      }
    }
  );
  await check(
    "missing dependency/query privilege becomes unavailable, never zero",
    async () => {
      await owner.query(
        'REVOKE SELECT ("mimeType",bytes,"claimedAt") ON circles_app."socialUploads" FROM circles_admin_native_executor'
      );
      const dto = await read();
      assert.equal(dto.generatedAt, null);
      assert.equal(dto.metrics.publicPosts.value, null);
      assert.equal(dto.unavailableReason, "query");
      writeFileSync(
        `${output}/unavailable-dto.json`,
        JSON.stringify(dto, null, 2) + "\n"
      );
    }
  );
  writeFileSync(
    `${output}/sql-tests.json`,
    JSON.stringify(
      {
        passed: results.length,
        tests: results,
        interval: parseRetainedMetricsWindow(window),
        boundary:
          "actual prepared SQL + actual service + local PG; fixture-only source subset readiness and provider platform",
      },
      null,
      2
    ) + "\n"
  );
  console.log(`ACTUAL SQL ${results.length} checks passed`);
} finally {
  await Promise.all([
    owner.end(),
    runtime.end(),
    authOwner.end(),
    inspector.end(),
  ]);
}
