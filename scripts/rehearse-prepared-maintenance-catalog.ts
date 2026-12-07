// Author: Grok
import fs from "node:fs";
import path from "node:path";
import { Pool } from "pg";
import { nativeCapabilityIssues } from "../server/admin/parity-capabilities";
import { sourceParityStatus } from "../server/admin/parity-service";
import type { AdminIdentity } from "../server/admin/types";
import {
  EXPECTED_SUCCESSOR_STAGE_ISSUES,
  legacyNativeBaselineIssues,
} from "./prepared-maintenance-legacy-native-catalog";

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
const ownerPool = new Pool({
  host: socket,
  port: 55439,
  user: "postgres",
  database: "postgres",
  max: 1,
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

const EXPECTED_NON_NATIVE_SOURCE_ISSUES: readonly string[] = [];

function sameSortedStrings(
  actual: readonly string[],
  expected: readonly string[]
) {
  return (
    JSON.stringify([...actual].sort()) === JSON.stringify([...expected].sort())
  );
}

async function main() {
  try {
    const legacyBaselineIssues = await legacyNativeBaselineIssues(ownerPool);
    const successorStageIssues = await nativeCapabilityIssues(pool);
    const status = await sourceParityStatus(pool, actor);
    const nonNativeIssues = status.issues.filter(
      (issue: string) => !successorStageIssues.includes(issue)
    );
    const result = {
      legacy_native_baseline_issues: legacyBaselineIssues,
      expected_successor_stage_issues: EXPECTED_SUCCESSOR_STAGE_ISSUES,
      actual_successor_stage_issues: successorStageIssues,
      non_native_source_issues: nonNativeIssues,
      status,
      scope:
        "Catalog-only fixture checks. Legacy native sealing and intentional uninstalled-successor gates are asserted separately; the current source contract recognizes the four staged child indexes; actor/session is synthetic and not real authentication proof",
    };
    fs.writeFileSync(
      path.join(privateOutput, "fixture-contract-results.json"),
      JSON.stringify(result, null, 2) + "\n"
    );
    if (legacyBaselineIssues.length) {
      throw new Error(
        `Legacy native baseline seal drifted: ${legacyBaselineIssues.join("; ")}`
      );
    }
    if (
      !sameSortedStrings(successorStageIssues, EXPECTED_SUCCESSOR_STAGE_ISSUES)
    ) {
      throw new Error(
        "Successor-stage native catalog findings differ from the exact known uninstalled-004 boundary"
      );
    }
    if (
      status.ready !== true ||
      status.sourceWritesReady ||
      !sameSortedStrings(nonNativeIssues, EXPECTED_NON_NATIVE_SOURCE_ISSUES)
    ) {
      throw new Error(
        "Expected the exact 74-index read contract ready, app-bound native writes unready, and no non-native drift"
      );
    }
    console.log(
      "PASS legacy native seal is exact; uninstalled app-ID successor emits exactly twelve known write gates; the current 74-index read contract is ready with no non-native drift"
    );
  } finally {
    await Promise.all([pool.end(), ownerPool.end()]);
  }
}
main().catch(error => {
  console.error(String(error));
  process.exitCode = 1;
});
