// Author: Grok
import assert from "node:assert/strict";
import { Pool } from "pg";
const socket = process.env.REHEARSAL_SOCKET;
if (!socket?.startsWith("/tmp/circles-admin-rehearsal."))
  throw new Error("Only the isolated fixture is allowed");
const connection = {
  host: socket,
  port: 55439,
  database: "postgres",
  user: "postgres",
  max: 3,
  connectionTimeoutMillis: 5000,
};
const owner = new Pool(connection);
const mobile = new Pool({
  ...connection,
  options: "-c role=circles_app_runtime",
  max: 1,
});
let checks = 0;
async function check(label: string, fn: () => Promise<void>) {
  await fn();
  checks++;
  console.log(`PASS ${label}`);
}
try {
  await owner.query(
    "GRANT circles_app_runtime TO postgres WITH SET TRUE, INHERIT FALSE"
  );
  const original = (
    await owner.query(
      "SELECT value FROM circles_admin.settings WHERE singleton=true"
    )
  ).rows[0].value;
  await check(
    "mobile reader returns exactly five validated non-personal keys",
    async () => {
      const value = (
        await mobile.query(
          "SELECT circles_admin.read_mobile_feature_settings() AS settings"
        )
      ).rows[0].settings;
      assert.deepEqual(
        Object.keys(value).sort(),
        [
          "registrationsOpen",
          "circleCreationEnabled",
          "liveStreamingEnabled",
          "maintenanceMode",
          "maxUploadMb",
        ].sort()
      );
      assert.equal(typeof value.registrationsOpen, "boolean");
      assert(value.maxUploadMb >= 1 && value.maxUploadMb <= 20);
      for (const relation of [
        "settings",
        "operators",
        "auth_subjects",
        "supabase_sessions",
      ])
        await assert.rejects(
          mobile.query(`SELECT * FROM circles_admin.${relation}`)
        );
      const rights = (
        await owner.query(
          "SELECT has_function_privilege('anon','circles_admin.read_mobile_feature_settings()','EXECUTE') AS anon,has_function_privilege('authenticated','circles_admin.read_mobile_feature_settings()','EXECUTE') AS authenticated"
        )
      ).rows[0];
      assert.equal(rights.anon, false);
      assert.equal(rights.authenticated, false);
    }
  );
  await check(
    "reader shared lock serializes toggles until the guarded mobile transaction commits",
    async () => {
      const reader = await mobile.connect();
      const writer = await owner.connect();
      try {
        await reader.query("BEGIN");
        await reader.query(
          "SELECT circles_admin.read_mobile_feature_settings()"
        );
        await writer.query("BEGIN");
        await writer.query("SET LOCAL statement_timeout='4s'");
        const pid = Number(
          (await writer.query("SELECT pg_backend_pid() AS pid")).rows[0].pid
        );
        const update = writer.query(
          "UPDATE circles_admin.settings SET value=jsonb_set(value,'{registrationsOpen}','false') WHERE singleton=true"
        );
        let blocked = false;
        const deadline = Date.now() + 1500;
        while (Date.now() < deadline) {
          blocked =
            Number(
              (
                await owner.query(
                  "SELECT cardinality(pg_blocking_pids($1)) AS n",
                  [pid]
                )
              ).rows[0].n
            ) > 0;
          if (blocked) break;
          await new Promise(resolve => setTimeout(resolve, 10));
        }
        assert(
          blocked,
          "setting toggle must wait for the caller’s shared settings lock"
        );
        await reader.query("COMMIT");
        await update;
        await writer.query("COMMIT");
        assert.equal(
          (
            await reader.query(
              "SELECT circles_admin.read_mobile_feature_settings() AS value"
            )
          ).rows[0].value.registrationsOpen,
          false
        );
      } finally {
        await reader.query("ROLLBACK").catch(() => {});
        await writer.query("ROLLBACK").catch(() => {});
        reader.release();
        writer.release();
      }
    }
  );
  await check(
    "enabled reader fails closed for malformed state rather than returning permissive defaults",
    async () => {
      await assert.rejects(
        owner.query(
          "UPDATE circles_admin.settings SET value=$1::jsonb WHERE singleton=true",
          [JSON.stringify({ ...original, maxUploadMb: 21 })]
        )
      );
      for (const patch of [
        { maxUploadMb: "10" },
        { maxUploadMb: null },
        { maintenanceMode: "yes" },
      ]) {
        await owner.query(
          "UPDATE circles_admin.settings SET value=$1::jsonb WHERE singleton=true",
          [JSON.stringify({ ...original, ...patch })]
        );
        await assert.rejects(
          mobile.query("SELECT circles_admin.read_mobile_feature_settings()"),
          /FEATURE_SETTINGS_UNAVAILABLE/
        );
      }
      await owner.query(
        "UPDATE circles_admin.settings SET value=$1::jsonb WHERE singleton=true",
        [JSON.stringify(original)]
      );
    }
  );
  console.log(
    `Completed ${checks} separately prepared mobile-reader checks; no production provisioning or opt-in activation.`
  );
} finally {
  await Promise.all([owner.end(), mobile.end()]);
}
