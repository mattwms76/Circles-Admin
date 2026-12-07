// Author: Grok
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { Pool } from "pg";
import {
  nativeCapabilityIssues,
  nativeActionCapabilityIssues,
  retainedMetricsCapabilityIssues,
  isReadBoundaryCapabilityIssue,
} from "./parity-capabilities";
import type { AdminQueryClient } from "./types";
import type { NativeAction } from "../../shared/parity";

const socket = process.env.CENTRAL_SOCKET;
if (
  !socket ||
  !/^\/tmp\/circles-schema-b22-central\.[A-Za-z0-9_-]+$/.test(socket)
)
  throw new Error("Owned central socket required");
if (
  readFileSync(`${socket}/.schema-owned`, "utf8").trim() !==
  process.env.CENTRAL_OWNER_PID
)
  throw new Error("Owned central marker mismatch");
const output = process.env.CENTRAL_EVIDENCE;
if (!output?.startsWith("/home/ubuntu/circles-cross-app/central-capabilities/"))
  throw new Error("Owned central evidence required");
const options = {
  host: socket,
  port: 55561,
  database: "postgres",
  max: 2,
  connectionTimeoutMillis: 4000,
  statement_timeout: 10000,
};
const runtime = new Pool({ ...options, user: "circles_admin_runtime" });
const inspector = new Pool({ ...options, user: "fixture_superuser" });
const results: string[] = [];
async function check(label: string, work: () => Promise<void>) {
  await work();
  results.push(label);
  console.log(`PASS ${label}`);
}
const client: AdminQueryClient = {
  async query(sql, values) {
    try {
      return await runtime.query(sql, values as unknown[]);
    } catch (error) {
      const err = error as { code?: string; message: string };
      writeFileSync(
        `${output}/catalog-query-failure.json`,
        JSON.stringify({ code: err.code, message: err.message, sql }, null, 2) +
          "\n"
      );
      throw error;
    }
  },
};
async function drift(
  label: string,
  sql: string,
  needle: string,
  readBoundary = false
) {
  const owner = await inspector.connect();
  try {
    await owner.query("BEGIN");
    await owner.query(sql);
    // Use same mutated transaction snapshot, with effective runtime identity.
    await owner.query("SET LOCAL ROLE circles_admin_runtime");
    const issues = await nativeCapabilityIssues(
      owner as unknown as AdminQueryClient
    );
    assert(
      issues.some(issue => issue.includes(needle)),
      `${label}: ${JSON.stringify(issues)}`
    );
    if (readBoundary) assert(issues.some(isReadBoundaryCapabilityIssue), label);
    else assert(!issues.some(isReadBoundaryCapabilityIssue), label);
    await owner.query("ROLLBACK");
  } finally {
    await owner.query("ROLLBACK").catch(() => undefined);
    owner.release();
  }
}
try {
  const memberships = await inspector.query(
    `SELECT member.rolname AS member_name,role.rolname AS role_name,grantor.rolname AS grantor_name,a.admin_option,a.inherit_option,a.set_option FROM pg_catalog.pg_auth_members a JOIN pg_catalog.pg_roles member ON member.oid=a.member JOIN pg_catalog.pg_roles role ON role.oid=a.roleid JOIN pg_catalog.pg_roles grantor ON grantor.oid=a.grantor ORDER BY member.rolname,role.rolname LIMIT 64`
  );
  writeFileSync(
    `${output}/fixture-memberships.json`,
    JSON.stringify(memberships.rows, null, 2) + "\n"
  );
  await check(
    "exact completed FORCE49 + optional hold + G09/G10/G11/G08 accepted",
    async () => {
      const issues = await nativeCapabilityIssues(client);
      writeFileSync(
        `${output}/initial-capability-issues.json`,
        JSON.stringify(issues, null, 2) + "\n"
      );
      assert.deepEqual(issues, []);
    }
  );
  const actions = [
    "profile.correct",
    "stream.forceEnd",
    "circle.home",
    "circle.pin",
    "membership.approve",
    "membership.role",
    "membership.remove",
    "user.suspend",
    "user.unsuspend",
    "post.takedown",
    "post.restore",
  ] as const;
  for (const action of actions)
    await check(`fresh exact ${action} bundle`, async () =>
      assert.deepEqual(
        await nativeActionCapabilityIssues(
          client,
          action as NativeAction["type"]
        ),
        []
      )
    );
  await check("native moderation safe cohort only", async () => {
    const issues = await nativeActionCapabilityIssues(
      client,
      "moderation.resolve"
    );
    if (process.env.CENTRAL_HOLD === "true") assert.deepEqual(issues, []);
    else
      assert(
        issues.some(issue =>
          issue.includes("hard-delete current body is unavailable")
        )
      );
  });
  await check("fresh exact G08 metrics bundle", async () =>
    assert.deepEqual(await retainedMetricsCapabilityIssues(client), [])
  );
  await check("PostgreSQL refuses creator self ADMIN regrant", async () => {
    await assert.rejects(
      inspector.query(
        "GRANT circles_admin_native_executor TO postgres WITH ADMIN TRUE, SET FALSE, INHERIT FALSE GRANTED BY postgres"
      ),
      (error: unknown) => (error as { code: string }).code === "0LP01"
    );
  });
  for (const [label, sql, needle] of [
    [
      "same signature spoof body",
      "CREATE OR REPLACE FUNCTION circles_admin.native_user_suspended(p_user_id integer) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,circles_admin,circles_app AS $$ SELECT false $$",
      "body definition differs",
    ],
    [
      "overload",
      "CREATE FUNCTION circles_admin.native_post_takedown(integer) RETURNS void LANGUAGE sql AS $$ SELECT $$",
      "missing or overloaded",
    ],
    [
      "PUBLIC execute",
      "GRANT EXECUTE ON FUNCTION circles_admin.native_post_takedown(uuid,text,text,text,uuid,text,text,integer) TO PUBLIC",
      "PUBLIC EXECUTE",
    ],
    [
      "missing G09 routine",
      "DROP FUNCTION circles_admin.native_user_unsuspend(uuid,text,text,text,uuid,text,text,integer)",
      "partly installed",
    ],
    [
      "G11 body regression",
      "CREATE OR REPLACE FUNCTION circles_admin.native_assert_replay(p_operator_id uuid,p_open_id text,p_fingerprint text,p_app_id text,p_action text,p_target_id integer,p_circle_id integer) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,circles_admin,circles_app AS $$ BEGIN RETURN; END $$",
      "body definition differs",
    ],
    [
      "executor extra column",
      'GRANT SELECT(reason) ON circles_app."accountSuspensions" TO circles_admin_native_executor',
      "unapproved SELECT",
    ],
    [
      "executor broad update",
      'GRANT UPDATE ON circles_app."contentTakedowns" TO circles_admin_native_executor',
      "unapproved UPDATE",
    ],
    [
      "executor missing sequence",
      'REVOKE USAGE ON SEQUENCE circles_app."safetyAdminActions_id_seq" FROM circles_admin_native_executor',
      "required sequence USAGE",
    ],
    [
      "executor extra sequence",
      'GRANT USAGE ON SEQUENCE circles_app."safetyReports_id_seq" TO circles_admin_native_executor',
      "unapproved sequence",
    ],
    [
      "lock trigger disabled",
      "ALTER TABLE circles_app.posts DISABLE TRIGGER circles_admin_g10_posts_lock_only",
      "exact enabled G10",
    ],
    [
      "lock policy weakened",
      'ALTER POLICY circles_admin_g10_appeals_lock_only ON circles_app."moderationAppeals" WITH CHECK(true)',
      "exact G10 policy",
    ],
    [
      "source dependency default",
      'ALTER TABLE circles_app."contentTakedowns" ALTER COLUMN "purgeAfter" DROP DEFAULT',
      "dependency catalog differs",
    ],
    [
      "source dependency RLS",
      'ALTER TABLE circles_app."userAgeRecords" NO FORCE ROW LEVEL SECURITY',
      "dependency catalog differs",
    ],
    [
      "G08 inert owner SET drift",
      "GRANT circles_admin_native_executor TO postgres WITH SET TRUE, INHERIT FALSE GRANTED BY postgres",
      "unapproved incoming",
    ],
    [
      "G08 inert owner INHERIT drift",
      "GRANT circles_admin_native_executor TO postgres WITH SET FALSE, INHERIT TRUE GRANTED BY postgres",
      "unapproved incoming",
    ],
    [
      "G08 foreign incoming edge",
      "CREATE ROLE central_foreign NOLOGIN; GRANT circles_admin_native_executor TO central_foreign WITH SET FALSE, INHERIT FALSE",
      "unapproved incoming",
    ],
    [
      "missing provider SELECT boundary",
      "DROP POLICY circles_admin_sessions_provider_allowed ON circles_admin.sessions",
      "restrictive provider-bound SELECT",
    ],
    [
      "G08 unexpected sealed age column",
      'GRANT SELECT("verificationMethod") ON circles_app."userAgeRecords" TO circles_admin_native_executor',
      "unapproved SELECT",
    ],
    [
      "native EXECUTE grant option",
      "GRANT EXECUTE ON FUNCTION circles_admin.native_user_suspended(integer) TO circles_admin_runtime WITH GRANT OPTION",
      "named EXECUTE grant option",
    ],
    [
      "executor createdb",
      "ALTER ROLE circles_admin_native_executor CREATEDB",
      "NOCREATEDB",
    ],
    [
      "executor schema CREATE",
      "GRANT CREATE ON SCHEMA circles_admin TO circles_admin_native_executor",
      "schema CREATE",
    ],
    [
      "provider helper body",
      "CREATE OR REPLACE FUNCTION circles_admin.supabase_session_allowed(p_fingerprint text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,circles_admin,auth AS $$ SELECT true $$",
      "immutable provider/lock",
    ],
  ])
    await check(label, () => drift(label, sql, needle));
  for (const table of [
    "accountSuspensions",
    "circleBans",
    "circleMemberAudit",
    "contentTakedowns",
    "devicePushTokens",
    "directMessageRequests",
    "liveViewerMutes",
    "mediaDeletionJobs",
    "moderationAppeals",
    "postShares",
    "postVideoPosters",
    "rateLimitBuckets",
    "safetyAdminActions",
    "safetyReportAttempts",
    "safetyReports",
    "scheduledStreams",
    "teenGraduationChoices",
    "teenGraduationReminders",
    "userAgeRecords",
    "userBlockCutoffs",
    "userBlocks",
    "userMutes",
  ]) {
    await check(
      `raw current private ${table} read blocks source boundary`,
      () =>
        drift(
          table,
          `GRANT SELECT ON circles_app."${table}" TO circles_admin_runtime`,
          "Private read boundary:",
          true
        )
    );
  }
  await check("raw private auth-schema read blocks source boundary", () =>
    drift(
      "private schema",
      "GRANT USAGE ON SCHEMA circles_auth TO circles_admin_runtime; GRANT SELECT ON circles_auth.oauth_pending_states TO circles_admin_runtime",
      "Private read boundary:",
      true
    )
  );
  await check("runtime column grant raw age read", () =>
    drift(
      "raw age column",
      'GRANT SELECT("dateOfBirth") ON circles_app."userAgeRecords" TO circles_admin_runtime',
      "Private read boundary:",
      true
    )
  );
  await check("fresh catalog recheck after rollback is not cached", async () =>
    assert.deepEqual(await nativeCapabilityIssues(client), [])
  );
  writeFileSync(
    `${output}/capability-results.json`,
    JSON.stringify({ success: true, checks: results }, null, 2) + "\n"
  );
} finally {
  await Promise.all([runtime.end(), inspector.end()]);
}
