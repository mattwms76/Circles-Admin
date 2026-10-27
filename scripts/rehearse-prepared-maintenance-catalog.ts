import fs from "node:fs";
import path from "node:path";
import { Pool } from "pg";
import { nativeCapabilityIssues } from "../server/admin/parity-capabilities";
import { sourceParityStatus } from "../server/admin/parity-service";
import type { AdminIdentity } from "../server/admin/types";

const socket = process.env.REHEARSAL_SOCKET;
if (!socket?.startsWith("/tmp/circles-admin-rehearsal.")) {
  throw new Error("Only disposable fixture sockets are accepted");
}
const output = process.env.REHEARSAL_OUTPUT_DIR;
const projectRoot = fs.realpathSync(process.cwd());
if (!output || !path.isAbsolute(output)) {
  throw new Error("A private absolute evidence directory is required");
}
const privateOutput = fs.realpathSync(output);
if (
  !fs.statSync(privateOutput).isDirectory() ||
  privateOutput === projectRoot ||
  privateOutput.startsWith(`${projectRoot}${path.sep}`)
) {
  throw new Error("Fixture evidence must remain outside the repository");
}
const pool = new Pool({
  host: socket,
  port: 55439,
  user: "circles_admin_runtime",
  database: "postgres",
  max: 2,
});
const actor: AdminIdentity = {
  id: "101",
  operatorId: "11111111-1111-4111-8111-111111111111",
  name: "Fixture Owner",
  email: "owner@example.invalid",
  openId: "migration-fixture-owner",
  role: "owner",
  isPlatformAdmin: true,
  sessionFingerprint: "0".repeat(64),
  expiresAt: new Date(Date.now() + 60000),
};
async function main() {
  try {
    const issues = await nativeCapabilityIssues(pool);
    const status = await sourceParityStatus(pool, actor);
    const result = {
      native_runtime_issues: issues,
      status,
      scope:
        "Catalog-only fixture checks; actor/session is synthetic and not real authentication proof",
    };
    fs.writeFileSync(
      path.join(privateOutput, "fixture-contract-results.json"),
      JSON.stringify(result, null, 2) + "\n"
    );
    if (issues.length) throw new Error(issues.join("; "));
    const expected = [
      "messages_author_idx",
      "comments_author_idx",
      "reports_reporter_idx",
      "moderation_cases_subject_user_idx",
    ];
    if (
      status.ready ||
      status.issues.length !== 4 ||
      !expected.every(name =>
        status.issues.some(
          (issue: string) =>
            issue.includes(name) && issue.includes("unexpected index")
        )
      )
    ) {
      throw new Error(
        "Expected only four documented source-index contract deltas"
      );
    }
    console.log(
      "PASS native/runtime boundary remains clean; existing readiness correctly rejects exactly four new indexes until coordinated contract updates"
    );
  } finally {
    await pool.end();
  }
}
main().catch(error => {
  console.error(String(error));
  process.exitCode = 1;
});
