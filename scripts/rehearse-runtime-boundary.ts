// Author: Grok
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Pool } from "pg";
import { nativeCapabilityIssues } from "../server/admin/parity-capabilities";
import { runtimeBoundaryIssues } from "../server/admin/runtime-boundary";
import {
  EXPECTED_SUCCESSOR_STAGE_ISSUES,
  legacyNativeBaselineIssues,
} from "./prepared-maintenance-legacy-native-catalog";

const socket = process.env.REHEARSAL_SOCKET;
const port = Number(process.env.REHEARSAL_PORT ?? "55479");
if (!socket?.startsWith("/tmp/circles-admin-runtime-boundary.")) {
  throw new Error(
    "Only a disposable runtime-boundary rehearsal socket is accepted."
  );
}

const options = { host: socket, port, database: "postgres", max: 2 };
const owner = new Pool({ ...options, user: "postgres" });
const runtime = new Pool({ ...options, user: "circles_admin_runtime" });
let passed = 0;

async function check(label: string, assertion: () => Promise<void>) {
  await assertion();
  passed++;
  console.log(`PASS ${label}`);
}

const routineSql =
  "SELECT circles_admin.provision_initial_owner($1::uuid,$2::text,$3::text,$4::text)";

try {
  await check(
    "runtime role has the exact nonprivileged LOGIN attributes",
    async () => {
      const result = await owner.query(
        `SELECT rolcanlogin, rolinherit, rolsuper, rolcreatedb, rolcreaterole,
              rolreplication, rolbypassrls
         FROM pg_catalog.pg_roles
        WHERE rolname = 'circles_admin_runtime'
        LIMIT 1`
      );
      assert.deepEqual(result.rows[0], {
        rolcanlogin: true,
        rolinherit: false,
        rolsuper: false,
        rolcreatedb: false,
        rolcreaterole: false,
        rolreplication: false,
        rolbypassrls: false,
      });
    }
  );

  await check(
    "runtime creator edge is the sole sealed schema-owner edge",
    async () => {
      const result = await owner.query(
        `SELECT member.rolname AS member_name, role.rolname AS role_name,
              membership.admin_option, membership.inherit_option, membership.set_option
         FROM pg_catalog.pg_auth_members AS membership
         JOIN pg_catalog.pg_roles AS member ON member.oid = membership.member
         JOIN pg_catalog.pg_roles AS role ON role.oid = membership.roleid
        WHERE role.rolname = 'circles_admin_runtime'
        ORDER BY member.rolname
        LIMIT 2`
      );
      assert.deepEqual(result.rows, [
        {
          member_name: "postgres",
          role_name: "circles_admin_runtime",
          admin_option: true,
          inherit_option: false,
          set_option: false,
        },
      ]);
    }
  );

  await check(
    "installed runtime and legacy executor are sealed; successor absence is explicit",
    async () => {
      assert.deepEqual(await runtimeBoundaryIssues(runtime), []);
      assert.deepEqual(await legacyNativeBaselineIssues(owner), []);
      assert.deepEqual(
        [...(await nativeCapabilityIssues(runtime))].sort(),
        [...EXPECTED_SUCCESSOR_STAGE_ISSUES].sort()
      );
    }
  );

  if (process.env.REHEARSE_APP_BOUND_NATIVE === "1") {
    await check(
      "fixture-only PostgreSQL17 successor retains runtime and executor sealing",
      async () => {
        const version = Number(
          (await owner.query("SHOW server_version_num")).rows[0]
            .server_version_num
        );
        assert(
          version >= 170000 && version < 180000,
          "Prepared successor requires PostgreSQL17"
        );
        await owner.query(
          readFileSync(
            new URL(
              "../integration/prepared-security-20261027/004_native_application_binding.sql",
              import.meta.url
            ),
            "utf8"
          )
        );
        assert.deepEqual(await runtimeBoundaryIssues(runtime), []);
        assert.deepEqual(await nativeCapabilityIssues(runtime), []);
      }
    );
  }

  // The installed parity ACL is SELECT-only on operators. Temporarily grant DML
  // in this disposable cluster so 0005's RLS and trigger denials are exercised
  // directly rather than being masked by final table-level least privilege.
  await owner.query(
    "GRANT INSERT, UPDATE ON circles_admin.operators TO circles_admin_runtime"
  );

  await check("runtime cannot insert an owner row", async () => {
    await assert.rejects(
      runtime.query(
        `INSERT INTO circles_admin.operators (id,name,email,open_id,role)
         VALUES ($1::uuid,'Runtime Owner','runtime-owner@example.invalid','runtime-owner','owner')`,
        [randomUUID()]
      )
    );
  });

  await check(
    "restrictive owner INSERT guard survives an extra permissive policy",
    async () => {
      try {
        await owner.query(
          "ALTER TABLE circles_admin.operators DISABLE TRIGGER circles_admin_operators_protect_owner"
        );
        await owner.query(
          "CREATE POLICY fixture_extra_insert ON circles_admin.operators FOR INSERT TO circles_admin_runtime WITH CHECK (true)"
        );
        await assert.rejects(
          runtime.query(
            `INSERT INTO circles_admin.operators (id,name,email,open_id,role)
         VALUES ($1::uuid,'RLS bypass attempt','rls@example.invalid','rls-owner','owner')`,
            [randomUUID()]
          )
        );
      } finally {
        await owner.query(
          "DROP POLICY fixture_extra_insert ON circles_admin.operators"
        );
        await owner.query(
          "ALTER TABLE circles_admin.operators ENABLE TRIGGER circles_admin_operators_protect_owner"
        );
      }
    }
  );

  await check(
    "initial-owner routine denies an absent or overlength source identity without creating one",
    async () => {
      await assert.rejects(
        owner.query(routineSql, [
          randomUUID(),
          "Missing Source",
          "missing-source@example.invalid",
          "missing-source",
        ])
      );
      await assert.rejects(
        owner.query(routineSql, [
          randomUUID(),
          "Overlength Source",
          "overlength-source@example.invalid",
          "x".repeat(65),
        ])
      );
      const result = await owner.query(
        `SELECT
         (SELECT count(*)::int FROM circles_admin.operators WHERE role = 'owner') AS owner_count,
         (SELECT count(*)::int FROM circles_app.users WHERE "openId" IN ('missing-source', $1)) AS source_count
       LIMIT 1`,
        ["x".repeat(65)]
      );
      assert.deepEqual(result.rows[0], { owner_count: 0, source_count: 0 });
    }
  );

  const ownerId = randomUUID();
  await owner.query(
    `INSERT INTO circles_app.users ("openId",name,email,role)
     VALUES ('initial-owner-source','Initial Owner Source','source@example.invalid','user')`
  );

  await check(
    "schema-owner routine links an existing source identity exactly once without source promotion",
    async () => {
      await owner.query(routineSql, [
        ownerId,
        "Initial Owner",
        "initial-owner@example.invalid",
        "initial-owner-source",
      ]);
      const result = await owner.query(
        `SELECT operator.id::text AS operator_id, operator.open_id, operator.role,
              source_user.role::text AS source_role
         FROM circles_admin.operators AS operator
         JOIN circles_app.users AS source_user
           ON source_user."openId" = operator.open_id
        WHERE operator.id = $1::uuid
        LIMIT 1`,
        [ownerId]
      );
      assert.deepEqual(result.rows[0], {
        operator_id: ownerId,
        open_id: "initial-owner-source",
        role: "owner",
        source_role: "user",
      });
    }
  );

  await check(
    "a second initial-owner call is denied even for another existing source identity",
    async () => {
      await owner.query(
        `INSERT INTO circles_app.users ("openId",name,email,role)
       VALUES ('second-owner-source','Second Owner Source','second@example.invalid','user')`
      );
      await assert.rejects(
        owner.query(routineSql, [
          randomUUID(),
          "Second Owner",
          "second-owner@example.invalid",
          "second-owner-source",
        ])
      );
      const result = await owner.query(
        "SELECT count(*)::int AS owner_count FROM circles_admin.operators WHERE role = 'owner' LIMIT 1"
      );
      assert.equal(result.rows[0].owner_count, 1);
    }
  );

  await owner.query(
    `INSERT INTO circles_app.users ("openId",name,email,role)
     VALUES ('runtime-analyst-source','Runtime Analyst Source','analyst@example.invalid','user')`
  );
  await owner.query(
    `INSERT INTO circles_admin.operators (id,name,email,open_id,role)
     VALUES ($1::uuid,'Runtime Analyst','runtime-analyst@example.invalid','runtime-analyst-source','analyst')`,
    [randomUUID()]
  );

  await check(
    "runtime cannot promote a lower-ranked operator to owner",
    async () => {
      await assert.rejects(
        runtime.query(
          `UPDATE circles_admin.operators
            SET role = 'owner'
          WHERE open_id = 'runtime-analyst-source'`
        )
      );
      const result = await owner.query(
        `SELECT role FROM circles_admin.operators
        WHERE open_id = 'runtime-analyst-source'
        LIMIT 1`
      );
      assert.equal(result.rows[0].role, "analyst");
    }
  );

  await check(
    "owner metadata remains immutable to runtime and schema owner direct writes",
    async () => {
      await assert.rejects(
        runtime.query(
          `UPDATE circles_admin.operators
            SET name = 'Runtime Tamper'
          WHERE id = $1::uuid`,
          [ownerId]
        )
      );
      await assert.rejects(
        owner.query(
          `UPDATE circles_admin.operators
            SET email = 'owner-tamper@example.invalid'
          WHERE id = $1::uuid`,
          [ownerId]
        )
      );
      const result = await owner.query(
        `SELECT name, email, open_id, role, status
         FROM circles_admin.operators
        WHERE id = $1::uuid
        LIMIT 1`,
        [ownerId]
      );
      assert.deepEqual(result.rows[0], {
        name: "Initial Owner",
        email: "initial-owner@example.invalid",
        open_id: "initial-owner-source",
        role: "owner",
        status: "active",
      });
    }
  );

  await check(
    "schema owner may delete a lower-ranked fixture but cannot delete owner",
    async () => {
      const removable = randomUUID();
      await owner.query(
        `INSERT INTO circles_admin.operators (id,name,email,open_id,role) VALUES ($1,'Removable','remove@example.invalid','removable-source','analyst')`,
        [removable]
      );
      await owner.query("DELETE FROM circles_admin.operators WHERE id=$1", [
        removable,
      ]);
      await assert.rejects(
        owner.query("DELETE FROM circles_admin.operators WHERE id=$1", [
          ownerId,
        ])
      );
    }
  );

  await owner.query(
    "REVOKE INSERT, UPDATE ON circles_admin.operators FROM circles_admin_runtime"
  );

  await check(
    "initial-owner routine is owned by the schema owner and executable by no API/backend role",
    async () => {
      const result = await owner.query(
        `SELECT p.prosecdef,
              owner.rolname = schema_owner.rolname AS schema_owner_owned,
              'search_path=pg_catalog, circles_admin, circles_app' = ANY(p.proconfig) AS safe_path,
              has_function_privilege('public', p.oid, 'EXECUTE') AS public_execute,
              has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_execute,
              has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_execute,
              has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role_execute,
              has_function_privilege('circles_admin_runtime', p.oid, 'EXECUTE') AS runtime_execute,
              has_function_privilege('circles_admin_native_executor', p.oid, 'EXECUTE') AS executor_execute
         FROM pg_catalog.pg_proc AS p
         JOIN pg_catalog.pg_namespace AS admin_schema ON admin_schema.oid = p.pronamespace
         JOIN pg_catalog.pg_roles AS owner ON owner.oid = p.proowner
         JOIN pg_catalog.pg_roles AS schema_owner ON schema_owner.oid = admin_schema.nspowner
        WHERE admin_schema.nspname = 'circles_admin'
          AND p.proname = 'provision_initial_owner'
          AND pg_catalog.oidvectortypes(p.proargtypes) = 'uuid, text, text, text'
        LIMIT 1`
      );
      assert.deepEqual(result.rows[0], {
        prosecdef: true,
        schema_owner_owned: true,
        safe_path: true,
        public_execute: false,
        anon_execute: false,
        authenticated_execute: false,
        service_role_execute: false,
        runtime_execute: false,
        executor_execute: false,
      });
    }
  );

  console.log(
    `Completed ${passed} local PostgreSQL runtime-boundary assertions; no production connection, credential, account, or provider was used.`
  );
} finally {
  await Promise.all([owner.end(), runtime.end()]);
}
