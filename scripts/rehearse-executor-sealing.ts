// Author: Grok
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { Pool } from "pg";

const socket = process.env.REHEARSAL_SOCKET;
const port = Number(process.env.REHEARSAL_PORT ?? "55469");
const root = path.resolve(import.meta.dirname, "..");
if (!socket?.startsWith("/tmp/circles-admin-executor-sealing.")) {
  throw new Error(
    "Only a disposable executor-sealing rehearsal socket is accepted."
  );
}
if (process.env.REHEARSAL_ROOT && process.env.REHEARSAL_ROOT !== root) {
  throw new Error("Only the checked-out rehearsal root is accepted.");
}

const psql = `${process.env.POSTGRES_BIN ?? "/usr/lib/postgresql/17/bin"}/psql`;
const guard = `${root}/drizzle/migrations/0003_native_executor_sealing.sql`;
const options = { host: socket, port, database: "postgres", max: 2 };
const owner = new Pool({ ...options, user: "postgres" });
const runtime = new Pool({ ...options, user: "circles_admin_runtime" });
let cleanAssertions = 0;
let driftAssertions = 0;

function checkClean(label: string, predicate: () => Promise<void>) {
  return predicate().then(() => {
    cleanAssertions++;
    console.log(`PASS clean: ${label}`);
  });
}

function checkDrift(label: string, predicate: () => Promise<void>) {
  return predicate().then(() => {
    driftAssertions++;
    console.log(`PASS drift: ${label}`);
  });
}

function guardStatus(): number {
  const result = spawnSync(
    psql,
    [
      "-X",
      "-h",
      socket!,
      "-p",
      String(port),
      "-U",
      "postgres",
      "-d",
      "postgres",
      "-v",
      "ON_ERROR_STOP=1",
      "-q",
      "-f",
      guard,
    ],
    { encoding: "utf8", timeout: 90_000 }
  );
  if (result.error) throw result.error;
  return result.status ?? 1;
}

async function expectGuard(label: string, expectedStatus: number) {
  const status = guardStatus();
  assert.equal(status, expectedStatus, label);
}

try {
  await checkClean(
    "fresh creator ADMIN edge is sealed to no SET/no INHERIT",
    async () => {
      const result = await owner.query(
        `SELECT count(*)::int AS edge_count,
              bool_and(m.admin_option AND NOT m.inherit_option AND NOT m.set_option) AS edge_sealed
         FROM pg_catalog.pg_auth_members m
         JOIN pg_catalog.pg_roles executor ON executor.oid = m.roleid
         JOIN pg_catalog.pg_namespace admin_schema ON admin_schema.nspname = 'circles_admin'
        WHERE executor.rolname = 'circles_admin_native_executor'
          AND m.member = admin_schema.nspowner
        LIMIT 1`
      );
      assert.equal(result.rows[0].edge_count, 1);
      assert.equal(result.rows[0].edge_sealed, true);
    }
  );

  await owner.query(`
    INSERT INTO circles_app.users(id,"openId",name,role)
      VALUES (1,'executor-sealing-owner','Executor Sealing Owner','admin');
    INSERT INTO circles_app.circles(id,"ownerId",name,description,category,privacy)
      VALUES (1,1,'Executor Sealing Circle','Synthetic fixture','Testing','private');
    INSERT INTO circles_app.memberships("circleId","userId",role)
      VALUES (1,1,'owner');
    INSERT INTO circles_admin.operators(id,name,email,open_id,role)
      VALUES ('00000000-0000-4000-8000-000000000001','Executor Sealing Owner',
              'executor-sealing@example.invalid','executor-sealing-owner','owner');
    INSERT INTO circles_admin.sessions(fingerprint,operator_id,app_id,expires_at)
      VALUES (repeat('a',64),'00000000-0000-4000-8000-000000000001',
              'executor-sealing-rehearsal',now()+interval '1 hour');
  `);

  await checkClean(
    "reviewed runtime callable performs the synthetic native mutation",
    async () => {
      await runtime.query(
        `SELECT circles_admin.native_circle_home(
         $1::uuid,$2::text,$3::text,$4::uuid,$5::text,$6::text,$7::integer,$8::text,$9::jsonb
       )`,
        [
          "00000000-0000-4000-8000-000000000001",
          "executor-sealing-owner",
          "a".repeat(64),
          "00000000-0000-4000-8000-000000000002",
          "b".repeat(64),
          "Synthetic native operation audit note",
          1,
          "Sealed executor native welcome",
          JSON.stringify(["Synthetic sealed rule"]),
        ]
      );
      const result = await owner.query(
        `SELECT c."welcomeMessage", count(a.id)::int AS audit_rows
         FROM circles_app.circles c
         LEFT JOIN circles_admin.audit a ON true
        WHERE c.id = 1
        GROUP BY c."welcomeMessage"
        LIMIT 1`
      );
      assert.equal(
        result.rows[0].welcomeMessage,
        "Sealed executor native welcome"
      );
      assert.equal(result.rows[0].audit_rows, 1);
    }
  );

  await checkClean("runtime cannot SET the native executor", async () => {
    await assert.rejects(
      runtime.query("SET ROLE circles_admin_native_executor")
    );
  });

  await checkClean(
    "independent 0003 guard accepts the installed clean catalogue",
    async () => {
      await expectGuard("clean guard must succeed", 0);
    }
  );

  await checkDrift(
    "post-install guard rejects a retained SET membership",
    async () => {
      await owner.query(
        "CREATE ROLE executor_membership_probe NOLOGIN NOINHERIT NOSUPERUSER NOCREATEROLE NOBYPASSRLS"
      );
      await owner.query(
        "GRANT circles_admin_native_executor TO executor_membership_probe WITH ADMIN FALSE, INHERIT FALSE, SET TRUE"
      );
      await expectGuard("dirty membership guard must fail", 3);
      await owner.query(
        "REVOKE circles_admin_native_executor FROM executor_membership_probe; DROP ROLE executor_membership_probe"
      );
    }
  );

  await checkDrift(
    "post-install guard rejects executor CREATEROLE",
    async () => {
      await owner.query("ALTER ROLE circles_admin_native_executor CREATEROLE");
      await expectGuard("CREATEROLE guard must fail", 3);
      await owner.query(
        "ALTER ROLE circles_admin_native_executor NOCREATEROLE"
      );
    }
  );

  await checkDrift(
    "post-install guard rejects a named native EXECUTE grantee",
    async () => {
      await owner.query(
        "CREATE ROLE executor_acl_probe NOLOGIN NOINHERIT NOSUPERUSER NOCREATEROLE NOBYPASSRLS"
      );
      await owner.query(
        `BEGIN;
       GRANT circles_admin_native_executor TO postgres
         WITH INHERIT FALSE, SET TRUE;
       SET LOCAL ROLE circles_admin_native_executor;
       GRANT EXECUTE ON FUNCTION circles_admin.native_circle_home(
         uuid, text, text, uuid, text, text, integer, text, jsonb
       ) TO executor_acl_probe;
       RESET ROLE;
       REVOKE circles_admin_native_executor FROM postgres GRANTED BY postgres;
       COMMIT`
      );
      await expectGuard("named ACL guard must fail", 3);
      await owner.query(
        `BEGIN;
       GRANT circles_admin_native_executor TO postgres
         WITH INHERIT FALSE, SET TRUE;
       SET LOCAL ROLE circles_admin_native_executor;
       REVOKE EXECUTE ON FUNCTION circles_admin.native_circle_home(
         uuid, text, text, uuid, text, text, integer, text, jsonb
       ) FROM executor_acl_probe;
       RESET ROLE;
       REVOKE circles_admin_native_executor FROM postgres GRANTED BY postgres;
       COMMIT;
       DROP ROLE executor_acl_probe`
      );
    }
  );

  await checkDrift(
    "post-install guard rejects a foreign-schema executor-owned helper",
    async () => {
      await owner.query(`BEGIN;
      GRANT CREATE ON SCHEMA public TO circles_admin_native_executor;
      GRANT circles_admin_native_executor TO postgres WITH INHERIT FALSE, SET TRUE;
      SET LOCAL ROLE circles_admin_native_executor;
      CREATE FUNCTION public.native_circle_home() RETURNS integer
        LANGUAGE sql SECURITY DEFINER AS 'SELECT 1';
      RESET ROLE;
      REVOKE CREATE ON SCHEMA public FROM circles_admin_native_executor;
      REVOKE circles_admin_native_executor FROM postgres GRANTED BY postgres;
      COMMIT`);
      try {
        await expectGuard("foreign-schema owned helper must fail", 3);
        const { nativeCapabilityIssues } =
          await import("../server/admin/parity-capabilities");
        assert.ok(
          (await nativeCapabilityIssues(runtime)).includes(
            "Native executor owns an unexpected callable helper"
          )
        );
      } finally {
        await owner.query("DROP FUNCTION public.native_circle_home()");
      }
      await expectGuard("foreign-schema cleanup restores sealing", 0);
    }
  );

  console.log(`CLEAN_ASSERTIONS=${cleanAssertions}`);
  console.log(`DRIFT_ASSERTIONS=${driftAssertions}`);
} finally {
  await Promise.all([owner.end(), runtime.end()]);
}
