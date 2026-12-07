// Author: Grok
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { executeAdminAction } from "../server/admin/service";
import type { AdminIdentity } from "../server/admin/types";

const socket = process.env.REHEARSAL_SOCKET;
if (!socket?.startsWith("/tmp/circles-admin-rehearsal."))
  throw new Error("Only an isolated rehearsal Unix socket is accepted.");
const appId = process.env.CIRCLES_ADMIN_APP_ID ?? "";
if (process.env.REHEARSE_APP_BOUND_NATIVE !== "1" || !appId) {
  throw new Error(
    "The Supabase native rehearsal requires the app-bound PostgreSQL 17 fixture."
  );
}

const options = { host: socket, port: 55439, database: "postgres", max: 2 };
const owner = new Pool({ ...options, user: "postgres" });
const runtime = new Pool({ ...options, user: "circles_admin_runtime" });
const mobile = new Pool({
  ...options,
  user: "postgres",
  options: "-c role=circles_app_runtime",
});
const anon = new Pool({
  ...options,
  user: "postgres",
  options: "-c role=anon",
});
const authenticated = new Pool({
  ...options,
  user: "postgres",
  options: "-c role=authenticated",
});
// Fixture-only managed Auth owner. postgres is deliberately only a reader of
// auth, so this pool models an Auth ban/logout performed outside the admin app.
const authOwner = new Pool({ ...options, user: "supabase_admin", max: 1 });

let passed = 0;
async function check(label: string, fn: () => Promise<void>) {
  await fn();
  passed++;
  console.log(`PASS ${label}`);
}

const plusMinutes = (minutes: number) =>
  new Date(Date.now() + minutes * 60_000);
const fingerprint = (hex: string) => hex.repeat(64).slice(0, 64);

type Principal = {
  authUserId: string;
  providerSessionId: string;
  operatorId: string;
  sourceUserId: number;
  openId: string;
  providerExpiresAt: Date;
};

async function createPrincipal(input: {
  label: string;
  aal?: "aal1" | "aal2";
  banned?: boolean;
  deleted?: boolean;
  sessionExpired?: boolean;
  map?: boolean;
}): Promise<Principal> {
  const authUserId = randomUUID();
  const providerSessionId = randomUUID();
  const operatorId = randomUUID();
  const openId = `supabase-${input.label}-${randomUUID().slice(0, 8)}`;
  const providerExpiresAt = plusMinutes(120);
  const source = await owner.query(
    `INSERT INTO circles_app.users ("openId",name,email,role)
     VALUES ($1,$2,$3,'admin') RETURNING id`,
    [openId, `Supabase ${input.label}`, `${input.label}@example.test`]
  );
  const sourceUserId = Number(source.rows[0].id);
  await owner.query(
    `INSERT INTO circles_admin.operators (id,name,email,open_id,role)
     VALUES ($1,$2,$3,$4,'admin')`,
    [
      operatorId,
      `Supabase ${input.label}`,
      `${input.label}@example.test`,
      openId,
    ]
  );
  await authOwner.query(
    `INSERT INTO auth.users (id,banned_until,deleted_at) VALUES ($1,$2,$3)`,
    [
      authUserId,
      input.banned ? plusMinutes(120) : null,
      input.deleted ? new Date() : null,
    ]
  );
  await authOwner.query(
    `INSERT INTO auth.sessions (id,user_id,aal,not_after) VALUES ($1,$2,$3,$4)`,
    [
      providerSessionId,
      authUserId,
      input.aal ?? "aal2",
      input.sessionExpired ? plusMinutes(-5) : providerExpiresAt,
    ]
  );
  if (input.map !== false) {
    await owner.query(
      `INSERT INTO circles_admin.auth_subjects (auth_user_id,operator_id)
       VALUES ($1,$2)`,
      [authUserId, operatorId]
    );
  }
  return {
    authUserId,
    providerSessionId,
    operatorId,
    sourceUserId,
    openId,
    providerExpiresAt,
  };
}

async function lookup(principal: Principal) {
  return runtime.query(
    `SELECT * FROM circles_admin.lookup_supabase_operator($1::uuid,$2::uuid,$3::timestamptz)`,
    [
      principal.authUserId,
      principal.providerSessionId,
      principal.providerExpiresAt,
    ]
  );
}

try {
  await owner.query(
    "GRANT anon, authenticated, circles_app_runtime TO postgres WITH SET TRUE, INHERIT FALSE"
  );
  for (const table of ["users", "circles", "memberships"]) {
    await owner.query(
      `SELECT setval(pg_get_serial_sequence('circles_app.${table}','id'),COALESCE((SELECT max(id) FROM circles_app.${table}),1),true)`
    );
  }
  const valid = await createPrincipal({ label: "valid" });
  const unlinked = await createPrincipal({ label: "unlinked", map: false });
  const aal1 = await createPrincipal({ label: "aal1", aal: "aal1" });
  const banned = await createPrincipal({ label: "banned", banned: true });
  const notAfter = await createPrincipal({
    label: "not-after",
    sessionExpired: true,
  });
  const deleted = await createPrincipal({ label: "deleted", deleted: true });

  const circle = await owner.query(
    `INSERT INTO circles_app.circles ("ownerId",name,description,category,privacy,"welcomeMessage")
     VALUES ($1,'Supabase rehearsal circle','Fixture only','Security','private','Bounded fixture home')
     RETURNING id`,
    [valid.sourceUserId]
  );
  const circleId = Number(circle.rows[0].id);
  await owner.query(
    `INSERT INTO circles_app.memberships ("circleId","userId",role)
     VALUES ($1,$2,'owner')`,
    [circleId, valid.sourceUserId]
  );

  const durableFingerprint = fingerprint("a");
  const durableExpiresAt = plusMinutes(30);
  const actor: AdminIdentity = {
    id: String(valid.sourceUserId),
    operatorId: valid.operatorId,
    name: "Supabase valid",
    email: "valid@example.test",
    openId: valid.openId,
    role: "admin",
    isPlatformAdmin: true,
    sessionFingerprint: durableFingerprint,
    expiresAt: durableExpiresAt,
  };

  await check(
    "managed Auth ownership and helper signature are exact",
    async () => {
      const facts = await owner.query(
        `SELECT
         (SELECT rolname='supabase_admin' FROM pg_roles WHERE oid=(SELECT nspowner FROM pg_namespace WHERE nspname='auth')) AS auth_owner_is_managed,
         has_schema_privilege('postgres','auth','USAGE') AS postgres_auth_usage,
         has_schema_privilege('postgres','auth','USAGE WITH GRANT OPTION') AS postgres_auth_usage_grantable,
         pg_get_function_result('circles_admin.lookup_supabase_operator(uuid,uuid,timestamp with time zone)'::regprocedure) AS lookup_result,
         pg_get_function_identity_arguments('circles_admin.bind_supabase_session(text,uuid,uuid,timestamp with time zone)'::regprocedure) AS bind_arguments,
         pg_get_userbyid(p.proowner) AS lookup_owner
       FROM pg_proc p
       WHERE p.oid='circles_admin.lookup_supabase_operator(uuid,uuid,timestamp with time zone)'::regprocedure`
      );
      const row = facts.rows[0];
      assert.equal(row.auth_owner_is_managed, true);
      assert.equal(row.postgres_auth_usage, true);
      assert.equal(row.postgres_auth_usage_grantable, false);
      assert.equal(row.lookup_owner, "postgres");
      assert.match(
        String(row.lookup_result),
        /TABLE\(id uuid, name text, email text, open_id text, role text, status text\)/
      );
      assert.equal(
        row.bind_arguments,
        "p_fingerprint text, p_auth_user_id uuid, p_provider_session_id uuid, p_token_expires_at timestamp with time zone"
      );
    }
  );

  await check(
    "lookup requires a provisioned active AAL2 Auth subject and live provider session",
    async () => {
      const allowed = await lookup(valid);
      assert.equal(allowed.rowCount, 1);
      assert.deepEqual(allowed.rows[0], {
        id: valid.operatorId,
        name: "Supabase valid",
        email: "valid@example.test",
        open_id: valid.openId,
        role: "admin",
        status: "active",
      });
      for (const principal of [unlinked, aal1, banned, notAfter, deleted]) {
        assert.equal((await lookup(principal)).rowCount, 0);
      }
      const definition = await owner.query(
        `SELECT pg_get_functiondef('circles_admin.lookup_supabase_operator(uuid,uuid,timestamp with time zone)'::regprocedure) AS definition`
      );
      assert(!String(definition.rows[0].definition).includes("user_metadata"));
    }
  );

  await check(
    "normal nullable provider not_after does not deny valid AAL2 login",
    async () => {
      await authOwner.query(
        `UPDATE auth.sessions SET not_after=NULL WHERE id=$1`,
        [valid.providerSessionId]
      );
      assert.equal((await lookup(valid)).rowCount, 1);
      await authOwner.query(
        `UPDATE auth.sessions SET not_after=$1 WHERE id=$2`,
        [valid.providerExpiresAt, valid.providerSessionId]
      );
    }
  );
  await check(
    "runtime cannot read or mutate owner-provisioned links or bindings",
    async () => {
      await assert.rejects(
        runtime.query(`SELECT * FROM circles_admin.auth_subjects`)
      );
      await assert.rejects(
        runtime.query(
          `INSERT INTO circles_admin.auth_subjects (auth_user_id,operator_id) VALUES ($1,$2)`,
          [randomUUID(), valid.operatorId]
        )
      );
      await assert.rejects(
        runtime.query(`SELECT * FROM circles_admin.supabase_sessions`)
      );
      await assert.rejects(
        runtime.query(
          `UPDATE circles_admin.supabase_sessions SET token_expires_at=now()`
        )
      );
    }
  );

  await runtime.query(
    `INSERT INTO circles_admin.sessions (fingerprint,operator_id,app_id,expires_at)
     VALUES ($1,$2,$3,$4)`,
    [durableFingerprint, valid.operatorId, appId, durableExpiresAt]
  );

  await check(
    "binding atomically tags a pre-existing durable session and preserves legacy sessions",
    async () => {
      const legacyFingerprint = fingerprint("b");
      await runtime.query(
        `INSERT INTO circles_admin.sessions (fingerprint,operator_id,app_id,expires_at)
       VALUES ($1,$2,$3,$4)`,
        [legacyFingerprint, valid.operatorId, appId, plusMinutes(30)]
      );
      assert.equal(
        (
          await runtime.query(
            `SELECT fingerprint FROM circles_admin.sessions WHERE fingerprint=$1`,
            [legacyFingerprint]
          )
        ).rowCount,
        1
      );
      await runtime.query(
        `SELECT circles_admin.bind_supabase_session($1,$2::uuid,$3::uuid,$4::timestamptz)`,
        [
          durableFingerprint,
          valid.authUserId,
          valid.providerSessionId,
          valid.providerExpiresAt,
        ]
      );
      const row = await owner.query(
        `SELECT s.auth_provider,b.auth_user_id,b.provider_session_id,b.token_expires_at
       FROM circles_admin.sessions s
       JOIN circles_admin.supabase_sessions b ON b.fingerprint=s.fingerprint
       WHERE s.fingerprint=$1`,
        [durableFingerprint]
      );
      assert.equal(row.rowCount, 1);
      assert.equal(row.rows[0].auth_provider, "supabase");
      assert.equal(row.rows[0].auth_user_id, valid.authUserId);
      assert.equal(row.rows[0].provider_session_id, valid.providerSessionId);
      await assert.rejects(
        runtime.query(
          `SELECT circles_admin.bind_supabase_session($1,$2::uuid,$3::uuid,$4::timestamptz)`,
          [
            fingerprint("c"),
            valid.authUserId,
            valid.providerSessionId,
            valid.providerExpiresAt,
          ]
        )
      );
      assert.equal(
        (
          await runtime.query(
            `SELECT circles_admin.supabase_session_allowed($1) AS allowed`,
            [durableFingerprint]
          )
        ).rows[0].allowed,
        true
      );
    }
  );

  await check(
    "bound session authorizes mobile-preserving native and safe control-plane operations",
    async () => {
      assert.equal(
        (
          await runtime.query(
            `SELECT fingerprint FROM circles_admin.sessions WHERE fingerprint=$1`,
            [durableFingerprint]
          )
        ).rowCount,
        1
      );
      const home = await runtime.query(
        `SELECT circles_admin.native_circle_home_read($1::uuid,$2::text,$3::text,$4::text,$5::int) AS home`,
        [valid.operatorId, valid.openId, durableFingerprint, appId, circleId]
      );
      assert.equal(home.rows[0].home.welcomeMessage, "Bounded fixture home");
      const settings = (
        await runtime.query(
          `SELECT value FROM circles_admin.settings WHERE singleton=true`
        )
      ).rows[0].value;
      const result = await executeAdminAction(
        runtime,
        actor,
        {
          type: "settings.update",
          value: settings,
          note: "Supabase bound-session control-plane rehearsal",
        },
        randomUUID(),
        false
      );
      assert.equal(result.action, "settings.update");
    }
  );

  await check(
    "anon and authenticated stay denied even if table privileges are accidentally granted",
    async () => {
      await owner.query(
        `GRANT USAGE ON SCHEMA circles_app, circles_admin TO anon, authenticated;
       GRANT SELECT, UPDATE ON circles_app.users TO anon, authenticated;
       GRANT SELECT, UPDATE ON circles_admin.auth_subjects TO anon, authenticated;`
      );
      for (const client of [anon, authenticated]) {
        assert.equal(
          (
            await client.query(
              `SELECT count(*)::int AS n FROM circles_app.users`
            )
          ).rows[0].n,
          0
        );
        assert.equal(
          (
            await client.query(
              `UPDATE circles_app.users SET name=name WHERE id=$1`,
              [valid.sourceUserId]
            )
          ).rowCount,
          0
        );
        assert.equal(
          (
            await client.query(
              `SELECT count(*)::int AS n FROM circles_admin.auth_subjects`
            )
          ).rows[0].n,
          0
        );
        assert.equal(
          (
            await client.query(
              `UPDATE circles_admin.auth_subjects SET status='revoked' WHERE auth_user_id=$1`,
              [valid.authUserId]
            )
          ).rowCount,
          0
        );
      }
      assert(
        (await mobile.query(`SELECT count(*)::int AS n FROM circles_app.users`))
          .rows[0].n > 0
      );
    }
  );

  await check(
    "mapping revocation immediately blocks session reads, native authorization, and control-plane transactions",
    async () => {
      await owner.query(
        `UPDATE circles_admin.auth_subjects SET status='revoked' WHERE auth_user_id=$1`,
        [valid.authUserId]
      );
      assert.equal(
        (
          await runtime.query(
            `SELECT fingerprint FROM circles_admin.sessions WHERE fingerprint=$1`,
            [durableFingerprint]
          )
        ).rowCount,
        0
      );
      await assert.rejects(
        runtime.query(
          `SELECT circles_admin.native_circle_home_read($1::uuid,$2::text,$3::text,$4::text,$5::int)`,
          [valid.operatorId, valid.openId, durableFingerprint, appId, circleId]
        )
      );
      const settings = (
        await owner.query(
          `SELECT value FROM circles_admin.settings WHERE singleton=true`
        )
      ).rows[0].value;
      await assert.rejects(
        executeAdminAction(
          runtime,
          actor,
          {
            type: "settings.update",
            value: settings,
            note: "Revoked mapping must fail",
          },
          randomUUID(),
          false
        ),
        /Administrative session is no longer authorized/
      );
      await owner.query(
        `UPDATE circles_admin.auth_subjects SET status='active' WHERE auth_user_id=$1`,
        [valid.authUserId]
      );
      assert.equal(
        (
          await runtime.query(
            `SELECT fingerprint FROM circles_admin.sessions WHERE fingerprint=$1`,
            [durableFingerprint]
          )
        ).rowCount,
        1
      );
    }
  );

  await check(
    "provider logout preserves the binding and cannot downgrade a tagged session",
    async () => {
      await authOwner.query(`DELETE FROM auth.sessions WHERE id=$1`, [
        valid.providerSessionId,
      ]);
      assert.equal(
        (
          await runtime.query(
            `SELECT fingerprint FROM circles_admin.sessions WHERE fingerprint=$1`,
            [durableFingerprint]
          )
        ).rowCount,
        0
      );
      await assert.rejects(
        runtime.query(
          `SELECT circles_admin.native_circle_home_read($1::uuid,$2::text,$3::text,$4::text,$5::int)`,
          [valid.operatorId, valid.openId, durableFingerprint, appId, circleId]
        )
      );
      const settings = (
        await owner.query(
          `SELECT value FROM circles_admin.settings WHERE singleton=true`
        )
      ).rows[0].value;
      await assert.rejects(
        executeAdminAction(
          runtime,
          actor,
          {
            type: "settings.update",
            value: settings,
            note: "Provider logout must fail",
          },
          randomUUID(),
          false
        ),
        /Administrative session is no longer authorized/
      );
      const durableFact = await owner.query(
        `SELECT s.auth_provider, count(b.fingerprint)::int AS binding_count
       FROM circles_admin.sessions s
       LEFT JOIN circles_admin.supabase_sessions b ON b.fingerprint=s.fingerprint
       WHERE s.fingerprint=$1
       GROUP BY s.auth_provider`,
        [durableFingerprint]
      );
      assert.equal(durableFact.rows[0].auth_provider, "supabase");
      assert.equal(durableFact.rows[0].binding_count, 1);
    }
  );

  await check(
    "Auth account deletion remains possible without downgrading bound admin history",
    async () => {
      await authOwner.query(`DELETE FROM auth.users WHERE id=$1`, [
        valid.authUserId,
      ]);
      assert.equal(
        (
          await owner.query(
            `SELECT auth_user_id FROM circles_admin.auth_subjects WHERE auth_user_id=$1`,
            [valid.authUserId]
          )
        ).rowCount,
        0
      );
      assert.equal(
        (
          await runtime.query(
            `SELECT fingerprint FROM circles_admin.sessions WHERE fingerprint=$1`,
            [durableFingerprint]
          )
        ).rowCount,
        0
      );
      assert.equal(
        (
          await owner.query(
            `SELECT fingerprint FROM circles_admin.supabase_sessions WHERE fingerprint=$1`,
            [durableFingerprint]
          )
        ).rowCount,
        1
      );
    }
  );
  await check(
    "audit remains immutable and provider bindings are never authorized by metadata",
    async () => {
      await assert.rejects(
        runtime.query(`UPDATE circles_admin.audit SET note='tamper'`)
      );
      await assert.rejects(owner.query(`DELETE FROM circles_admin.audit`));
      const checks = await owner.query(
        `SELECT
        (SELECT count(*) FROM pg_policies WHERE schemaname='circles_app' AND policyname='circles_app_deny_anon_authenticated')::int AS source_denies,
        (SELECT count(*) FROM pg_policies WHERE schemaname='circles_admin' AND tablename IN ('operators','sessions','audit','settings','entity_state','report_reviews') AND 'public'=ANY(roles))::int AS public_control_policies,
        has_function_privilege('anon','circles_admin.supabase_session_allowed(text)','EXECUTE') AS anon_predicate_execute,
        has_function_privilege('authenticated','circles_admin.supabase_session_allowed(text)','EXECUTE') AS authenticated_predicate_execute`
      );
      assert.equal(checks.rows[0].source_denies, 27);
      assert.equal(checks.rows[0].public_control_policies, 0);
      assert.equal(checks.rows[0].anon_predicate_execute, false);
      assert.equal(checks.rows[0].authenticated_predicate_execute, false);
    }
  );

  console.log(
    `Completed ${passed} Supabase Auth/RLS PostgreSQL rehearsal checks; only synthetic local data and REHEARSAL_SOCKET were used.`
  );
} finally {
  await Promise.all([
    owner.end(),
    runtime.end(),
    mobile.end(),
    anon.end(),
    authenticated.end(),
    authOwner.end(),
  ]);
}
