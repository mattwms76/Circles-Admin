#!/usr/bin/env node
/**
 * LOCAL ONLY. Adapted from rehearse-settings-concurrency.ts without modifying it.
 * Creates only a private Unix-socket PG16/17 cluster; accepts no DSN. Uses the
 * exact four-table DDL subset, restricted runtime role and actual service SQL.
 * Synthetic identity/session setup is NOT provider authentication or HTTP proof.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import type { Pool as PgPool } from "pg";
import type { AdminAction, PlatformSettings } from "../shared/admin";
import type {
  AdminIdentity,
  AdminTransactionalPool,
  QueryResult,
} from "../server/admin/types";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
assert(
  args.length === 4 &&
    args[0] === "--engine-bin" &&
    args[2] === "--output-dir" &&
    isAbsolute(args[1]) &&
    isAbsolute(args[3]) &&
    !args.some(arg => arg.includes("://")),
  "Usage: --engine-bin /absolute/pg/bin --output-dir /absolute/NEW-private-dir; no DSN options accepted"
);
const bin = args[1];
const output = args[3];
assert(!existsSync(output), "Output must be a new directory");
mkdirSync(output, { recursive: true, mode: 0o700 });
chmodSync(output, 0o700);
// Clear every ambient variable BEFORE importing any application/runtime source.
for (const key of Object.keys(process.env)) delete process.env[key];
Object.assign(process.env, {
  PATH: "/usr/bin:/bin",
  HOME: tmpdir(),
  LANG: "C.UTF-8",
  MANUS_PROJECT_ID: "settings-stress-synthetic-local",
});
const engineEnv = {
  ...process.env,
  LD_LIBRARY_PATH: [
    resolve(bin, "../../../aarch64-linux-gnu"),
    resolve(bin, "../../../x86_64-linux-gnu"),
  ].join(":"),
};
const seed = 20261111;
let randomState = seed;
function random() {
  randomState ^= randomState << 13;
  randomState ^= randomState >>> 17;
  randomState ^= randomState << 5;
  return (randomState >>> 0) / 4294967296;
}
function shuffled<T>(values: T[]): T[] {
  const result = [...values];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}
function uuid(label: string): string {
  const hex = createHash("sha256").update(`${seed}:${label}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
function sha(path: string): string {
  return createHash("sha256")
    .update(readFileSync(join(root, path)))
    .digest("hex");
}
function latency(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q: number) =>
    sorted[Math.max(0, Math.ceil(q * sorted.length) - 1)] ?? 0;
  return {
    count: sorted.length,
    p50Ms: at(0.5),
    p95Ms: at(0.95),
    p99Ms: at(0.99),
    maxMs: sorted.at(-1) ?? 0,
  };
}
const delay = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
const cluster = mkdtempSync(join(tmpdir(), "circles-settings-stress-pg-"));
chmodSync(cluster, 0o700);
const data = join(cluster, "data");
const clock = performance.now();
let owner: PgPool | undefined;
let runtime: PgPool | undefined;
let started = false;
let failure: unknown;
let stopRequested = false;
const onSignal = () => {
  stopRequested = true;
};
process.on("SIGINT", onSignal);
process.on("SIGTERM", onSignal);
const nativeCodes: Record<string, number> = {};
const allLatencies: number[] = [];
const allQueueWaits: number[] = [];
const attempts: {
  phase: string;
  kind: string;
  index: number;
  status: number | "unexpected";
  elapsedMs: number;
  queueWaitMs: number;
  errorKind: string | null;
}[] = [];
const phases: {
  name: string;
  admittedClients: number;
  poolMax: number;
  peakInFlightRequests: number;
  peakActiveDatabaseClients: number;
  peakPendingAcquisitions: number;
  peakPoolWaiting: number;
  operations: number;
  statusHistogram: Record<string, number>;
  nativeSqlstates: Record<string, number>;
  elapsedMs: number;
  latency: ReturnType<typeof latency>;
  acquisitionLatency: ReturnType<typeof latency>;
  auditInvariant: {
    beforeCount: number;
    afterCount: number | null;
    committedDelta: number | null;
    winnerAuditCount: number | null;
    settingsRowCount: number | null;
    noLostOverwrite: boolean | null;
    unchangedOnRejection: boolean | null;
  };
  invariant: string;
  passed: boolean;
}[] = [];
const sourceFiles = [
  "server/admin/service.ts",
  "server/admin/types.ts",
  "server/admin/validation.ts",
  "server/admin/config.ts",
  "server/_core/env.ts",
  "shared/admin.ts",
  "shared/settings-concurrency.ts",
  "drizzle/migrations/0001_circles_admin_schema.sql",
  "scripts/stress-settings-concurrency.ts",
  "scripts/stress-settings-concurrency.sh",
];
const sourceHashes = Object.fromEntries(
  sourceFiles.map(file => [file, sha(file)])
);
const receipt = {
  scope: "real-disposable-postgresql-direct-service-high-load",
  seed,
  startedAt: new Date().toISOString(),
  postgresVersion: "",
  maxConnections: 48,
  sourceHashes,
  sourceUnchangedAtEnd: false,
  ddlSha256: "",
  tableCount: 0,
  nonSuperuserRuntimeVerified: false,
  finalAuditCount: null as number | null,
  tcpDisabledVerified: false,
  roundsPerAdmissionLevel: 4,
  admissionLevels: [8, 32, 64],
  poolSizes: [4, 16, 32],
  phases,
  attempts,
  nativeSqlstates: nativeCodes,
  cleanup: { poolsClosed: false, cleanShutdown: false, clusterDeleted: false },
  passed: false,
  limitations: [
    "Real PostgreSQL 16/17 through actual executeAdminAction; no SQL, transport or service mocks. Timing-only wrappers observe queries and delay the first settings lock holder.",
    "Synthetic authorized operators and durable sessions are fixtures, not real provider/MFA authentication. Role/session checks execute actual service SQL against real rows.",
    "Direct service statuses are not HTTP response measurements; no HTTP server, browser/native client or network transport exercised.",
    "Exact four-table control-plane DDL subset plus fixture grants/RLS/audit immutability; not full production schema/grants/RLS certification.",
    "Local measurements include pool queuing and deliberate 30ms lock-holder delay; not production capacity or latency estimates. Admission levels are not active database connection counts.",
    "Fixed seed fixes input order and identifiers, not operating-system/database scheduling or the winning index. Service-generated audit UUIDs are nondeterministic.",
    "Value-based concurrency cannot detect A-to-B-to-A edit history; sessions/provider/cookie findings outside settings remediation are not certified.",
  ],
};
function engine(tool: string, arguments_: string[]) {
  const result = spawnSync(join(bin, tool), arguments_, {
    env: engineEnv,
    encoding: "utf8",
    timeout: 30000,
  });
  if (result.error || result.status !== 0)
    throw new Error(
      `Private local engine ${tool} failed (exit ${result.status})`
    );
  return result.stdout.trim();
}

try {
  receipt.postgresVersion = engine("postgres", ["--version"]);
  assert(/PostgreSQL\) (16|17)\./.test(receipt.postgresVersion));
  engine("initdb", [
    "-D",
    data,
    "-U",
    "fixture_owner",
    "--auth-local=trust",
    "--auth-host=reject",
    "--no-locale",
    "--encoding=UTF8",
  ]);
  engine("pg_ctl", [
    "-D",
    data,
    "-l",
    join(cluster, "engine.log"),
    "-o",
    `-k ${cluster} -p 55484 -h '' -c unix_socket_permissions=0700 -c max_connections=48`,
    "-w",
    "start",
  ]);
  started = true;
  const { Pool } = await import("pg");
  const { executeAdminAction, AdminServiceError } = await import(
    "../server/admin/service"
  );
  const options = {
    host: cluster,
    port: 55484,
    database: "postgres",
    password: "",
    ssl: false as const,
    connectionTimeoutMillis: 15000,
    statement_timeout: 12000,
    lock_timeout: 10000,
    idle_in_transaction_session_timeout: 15000,
  };
  owner = new Pool({ ...options, user: "fixture_owner", max: 2 });
  // Never apply a migration: extract ONLY the reviewed exact four-table DDL.
  const migration = readFileSync(
    join(root, "drizzle/migrations/0001_circles_admin_schema.sql"),
    "utf8"
  );
  const start = migration.indexOf(
    "CREATE TABLE IF NOT EXISTS circles_admin.operators"
  );
  const end = migration.indexOf("INSERT INTO circles_admin.settings");
  assert(start >= 0 && end > start);
  const ddl = migration.slice(start, end);
  assert.equal((ddl.match(/CREATE TABLE IF NOT EXISTS/g) ?? []).length, 4);
  assert(
    ddl.includes("CHECK (singleton)") &&
      ddl.includes("UNIQUE (actor_operator_id, request_id)")
  );
  receipt.ddlSha256 = createHash("sha256").update(ddl).digest("hex");
  await owner.query(`CREATE SCHEMA circles_admin; REVOKE ALL ON SCHEMA circles_admin FROM PUBLIC; ${ddl}
    CREATE ROLE circles_admin_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
    GRANT USAGE ON SCHEMA circles_admin TO circles_admin_runtime;
    GRANT SELECT, INSERT, UPDATE ON circles_admin.operators, circles_admin.settings TO circles_admin_runtime;
    GRANT SELECT (fingerprint, operator_id, app_id, expires_at, revoked_at), UPDATE (revoked_at) ON circles_admin.sessions TO circles_admin_runtime;
    GRANT SELECT, INSERT ON circles_admin.audit TO circles_admin_runtime;`);
  for (const table of ["operators", "sessions", "audit", "settings"]) {
    await owner.query(`ALTER TABLE circles_admin.${table} ENABLE ROW LEVEL SECURITY; ALTER TABLE circles_admin.${table} FORCE ROW LEVEL SECURITY;
      CREATE POLICY fixture_select ON circles_admin.${table} FOR SELECT TO circles_admin_runtime USING (true);`);
  }
  await owner.query(`CREATE POLICY fixture_update ON circles_admin.operators FOR UPDATE TO circles_admin_runtime USING (true) WITH CHECK (true);
    CREATE POLICY fixture_update ON circles_admin.sessions FOR UPDATE TO circles_admin_runtime USING (true) WITH CHECK (true);
    CREATE POLICY fixture_insert ON circles_admin.settings FOR INSERT TO circles_admin_runtime WITH CHECK (true);
    CREATE POLICY fixture_update ON circles_admin.settings FOR UPDATE TO circles_admin_runtime USING (true) WITH CHECK (true);
    CREATE POLICY fixture_insert ON circles_admin.audit FOR INSERT TO circles_admin_runtime WITH CHECK (EXISTS (SELECT 1 FROM circles_admin.operators o WHERE o.id = actor_operator_id AND o.status = 'active' AND o.role = actor_role));
    CREATE FUNCTION circles_admin.reject_audit_mutation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'audit is immutable'; END $$;
    CREATE TRIGGER fixture_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON circles_admin.audit FOR EACH STATEMENT EXECUTE FUNCTION circles_admin.reject_audit_mutation();`);
  const configuration = await owner.query(
    "SELECT current_setting('listen_addresses') AS listen, current_setting('max_connections')::int AS max_connections, (SELECT count(*)::int FROM information_schema.tables WHERE table_schema='circles_admin') AS table_count LIMIT 1"
  );
  assert.equal(configuration.rows[0].listen, "");
  assert.equal(configuration.rows[0].max_connections, 48);
  assert.equal(configuration.rows[0].table_count, 4);
  receipt.tcpDisabledVerified = true;
  receipt.tableCount = 4;
  const actors: AdminIdentity[] = [];
  const denied: AdminIdentity[] = [];
  for (let i = 0; i < 128; i++) {
    const label = `actor-${i}`;
    const actor: AdminIdentity = {
      id: label,
      operatorId: uuid(label),
      openId: `synthetic-local-${i}`,
      name: `Synthetic ${i}`,
      email: `synthetic-${i}@example.invalid`,
      // Denied actors deliberately SPOOF a cached admin role; DB role must win.
      role: "admin",
      isPlatformAdmin: true,
      sessionFingerprint: createHash("sha256")
        .update(`${seed}:${label}`)
        .digest("hex"),
      expiresAt: new Date(Date.now() + 3600000),
    };
    await owner.query(
      "INSERT INTO circles_admin.operators (id,name,email,open_id,role) VALUES ($1,$2,$3,$4,$5)",
      [
        actor.operatorId,
        actor.name,
        actor.email,
        actor.openId,
        i < 64 ? "admin" : i % 2 ? "analyst" : "moderator",
      ]
    );
    await owner.query(
      "INSERT INTO circles_admin.sessions (fingerprint,operator_id,app_id,expires_at) VALUES ($1,$2,$3,$4)",
      [
        actor.sessionFingerprint,
        actor.operatorId,
        process.env.MANUS_PROJECT_ID,
        actor.expiresAt,
      ]
    );
    (i < 64 ? actors : denied).push(actor);
  }
  const baseline: PlatformSettings = {
    appName: "Circles",
    supportEmail: "",
    description: "",
    registrationsOpen: true,
    circleCreationEnabled: true,
    liveStreamingEnabled: true,
    maintenanceMode: false,
    maxUploadMb: 20,
    reportThreshold: 3,
  };
  function action(
    expected: PlatformSettings,
    value: PlatformSettings
  ): AdminAction {
    return {
      type: "settings.update",
      expectedSettings: expected,
      value,
      note: "Disposable local seeded database stress",
    };
  }
  async function state() {
    const result = await owner!.query(
      "SELECT (SELECT count(*)::int FROM circles_admin.audit) AS audit_count, (SELECT count(*)::int FROM circles_admin.settings) AS settings_count, (SELECT value FROM circles_admin.settings WHERE singleton=true LIMIT 1) AS value, (SELECT xmin::text FROM circles_admin.settings WHERE singleton=true LIMIT 1) AS row_version LIMIT 1"
    );
    return result.rows[0] as {
      audit_count: number;
      settings_count: number;
      value: PlatformSettings | null;
      row_version: string | null;
    };
  }
  type Operation = {
    index: number;
    kind: "honest" | "stale" | "repeated-id" | "wrong-session" | "wrong-role";
    actor: AdminIdentity;
    requestId: string;
    expected: PlatformSettings;
    value: PlatformSettings;
  };
  async function burst(
    name: string,
    operations: Operation[],
    poolMax: number,
    commits: number,
    gate: boolean
  ) {
    assert(!stopRequested, "Interrupted; no further bursts admitted");
    const before = await state();
    const localLatencies: number[] = [];
    const waits: number[] = [];
    const codesBefore = { ...nativeCodes };
    let inFlight = 0,
      active = 0,
      pending = 0;
    let peakInFlight = 0,
      peakActive = 0,
      peakPending = 0,
      peakWaiting = 0;
    let gated = false;
    const phaseStart = performance.now();
    const observed: AdminTransactionalPool = {
      query: runtime!.query.bind(runtime!) as AdminTransactionalPool["query"],
      async connect() {
        pending++;
        peakPending = Math.max(peakPending, pending);
        const connectStart = performance.now();
        const acquisition = runtime!.connect();
        peakWaiting = Math.max(peakWaiting, runtime!.waitingCount);
        let client;
        try {
          client = await acquisition;
        } finally {
          pending--;
        }
        active++;
        peakActive = Math.max(peakActive, active);
        const waited = performance.now() - connectStart;
        waits.push(waited);
        allQueueWaits.push(waited);
        let released = false;
        return {
          release() {
            assert(!released, "Client released twice");
            released = true;
            active--;
            client.release();
          },
          async query<Row extends Record<string, unknown>>(
            sql: string,
            values?: readonly unknown[]
          ): Promise<QueryResult<Row>> {
            try {
              const result = await client.query<Row>(
                sql,
                values ? [...values] : undefined
              );
              if (
                gate &&
                !gated &&
                sql.includes("SELECT value FROM circles_admin.settings") &&
                sql.includes("FOR UPDATE")
              ) {
                gated = true;
                // Only real query timing is delayed; never mock SQL/result/lock behavior.
                await delay(30);
              }
              return result;
            } catch (error) {
              if (error && typeof error === "object" && "code" in error) {
                const code = String(error.code);
                nativeCodes[code] = (nativeCodes[code] ?? 0) + 1;
              }
              throw error;
            }
          },
        };
      },
    };
    const outcomes = await Promise.allSettled(
      shuffled(operations).map(async operation => {
        const begin = performance.now();
        inFlight++;
        peakInFlight = Math.max(peakInFlight, inFlight);
        let status: number | "unexpected" = 200;
        let errorKind: string | null = null;
        let queueWaitMs = 0;
        const requestPool: AdminTransactionalPool = {
          query: observed.query,
          async connect() {
            const acquisitionStart = performance.now();
            try {
              return await observed.connect();
            } finally {
              queueWaitMs = performance.now() - acquisitionStart;
            }
          },
        };
        try {
          const result = await executeAdminAction(
            requestPool,
            operation.actor,
            action(operation.expected, operation.value),
            operation.requestId,
            false
          );
          assert.equal(result.action, "settings.update");
          assert.equal(result.idempotent, false);
        } catch (error) {
          if (error instanceof AdminServiceError) status = error.status;
          else {
            status = "unexpected";
            errorKind = error instanceof Error ? error.name : "unknown";
          }
        } finally {
          inFlight--;
        }
        const elapsedMs = performance.now() - begin;
        localLatencies.push(elapsedMs);
        allLatencies.push(elapsedMs);
        attempts.push({
          phase: name,
          kind: operation.kind,
          index: operation.index,
          status,
          elapsedMs,
          queueWaitMs,
          errorKind,
        });
        return { operation, status };
      })
    );
    assert.equal(inFlight, 0);
    assert.equal(active, 0);
    assert.equal(pending, 0);
    const histogram: Record<string, number> = {};
    const observedCodes = Object.fromEntries(
      Object.entries(nativeCodes)
        .map(([code, count]) => [code, count - (codesBefore[code] ?? 0)])
        .filter(([, count]) => Number(count) > 0)
    );
    const phase = {
      name,
      admittedClients: operations.length,
      poolMax,
      peakInFlightRequests: peakInFlight,
      peakActiveDatabaseClients: peakActive,
      peakPendingAcquisitions: peakPending,
      peakPoolWaiting: peakWaiting,
      operations: outcomes.length,
      statusHistogram: histogram,
      nativeSqlstates: observedCodes,
      elapsedMs: performance.now() - phaseStart,
      latency: latency(localLatencies),
      acquisitionLatency: latency(waits),
      auditInvariant: {
        beforeCount: before.audit_count,
        afterCount: null as number | null,
        committedDelta: null as number | null,
        winnerAuditCount: null as number | null,
        settingsRowCount: null as number | null,
        noLostOverwrite: null as boolean | null,
        unchangedOnRejection: null as boolean | null,
      },
      invariant: commits
        ? "Exactly one committed winner; all other honest attempts409; one audit; final value equals unique winner"
        : "No committed settings/audit change; xmin unchanged; all attempts409",
      passed: false,
    };
    phases.push(phase);
    for (const outcome of outcomes) {
      assert.equal(
        outcome.status,
        "fulfilled",
        "All-settled accounting rejects unexpected harness failures"
      );
      if (outcome.status !== "fulfilled") continue;
      const { operation, status } = outcome.value;
      histogram[String(status)] = (histogram[String(status)] ?? 0) + 1;
      const expectedStatus =
        operation.kind === "wrong-session"
          ? 401
          : operation.kind === "wrong-role"
            ? 403
            : operation.kind === "honest"
              ? null
              : 409;
      if (expectedStatus !== null)
        assert.equal(
          status,
          expectedStatus,
          `${name}/${operation.kind}: unexpected service outcome`
        );
      else
        assert(
          status === 200 || status === 409,
          `${name}: unexpected honest outcome`
        );
    }
    const winners = outcomes.flatMap(outcome =>
      outcome.status === "fulfilled" && outcome.value.status === 200
        ? [outcome.value.operation]
        : []
    );
    assert.equal(winners.length, commits, `${name}: incorrect winner count`);
    const after = await state();
    phase.auditInvariant.afterCount = after.audit_count;
    phase.auditInvariant.committedDelta =
      after.audit_count - before.audit_count;
    phase.auditInvariant.settingsRowCount = after.settings_count;
    assert.equal(
      after.audit_count,
      before.audit_count + commits,
      `${name}: incorrect committed audit delta`
    );
    if (commits) {
      assert.equal(after.settings_count, 1);
      assert.deepEqual(
        after.value,
        winners[0].value,
        `${name}: lost overwrite`
      );
      const winnerAudit = await owner!.query(
        "SELECT count(*)::int AS count FROM circles_admin.audit WHERE actor_operator_id=$1::uuid AND request_id=$2::uuid AND action='settings.update' AND target_kind='settings' AND target_id='platform' LIMIT 1",
        [winners[0].actor.operatorId, winners[0].requestId]
      );
      phase.auditInvariant.noLostOverwrite = true;
      phase.auditInvariant.winnerAuditCount = Number(winnerAudit.rows[0].count);
      assert.equal(
        winnerAudit.rows[0].count,
        1,
        `${name}: missing/duplicate winner audit`
      );
    } else {
      assert.deepEqual(
        after,
        before,
        `${name}: rejected request changed persistent state`
      );
      phase.auditInvariant.unchangedOnRejection = true;
    }
    assert.equal(peakInFlight, operations.length);
    assert(peakActive <= poolMax);
    assert.equal(outcomes.length, operations.length);
    phase.passed = true;
    console.log(
      `PASS ${name} operations=${outcomes.length} status=${JSON.stringify(histogram)} admittedPeak=${peakInFlight} activePeak=${peakActive} queuedPeak=${peakWaiting} p95=${phase.latency.p95Ms.toFixed(2)}ms native40001=${observedCodes["40001"] ?? 0}`
    );
    return { winners, after };
  }
  let roundNumber = 0;
  for (const admission of receipt.admissionLevels) {
    const poolMax = admission / 2;
    runtime = new Pool({
      ...options,
      user: "circles_admin_runtime",
      max: poolMax,
    });
    // Keep errors accounted rather than creating unhandled idle-client errors.
    const idleErrors: string[] = [];
    runtime.on("error", error => idleErrors.push(error.name));
    const role = await runtime.query(
      "SELECT rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls, rolinherit FROM pg_roles WHERE rolname=current_user LIMIT 1"
    );
    for (const value of Object.values(role.rows[0])) assert.equal(value, false);
    receipt.nonSuperuserRuntimeVerified = true;
    for (let round = 0; round < receipt.roundsPerAdmissionLevel; round++) {
      const present = roundNumber++ % 2 === 0;
      const prefix = `clients-${admission}/round-${round}/${present ? "existing" : "absent"}`;
      await owner.query("DELETE FROM circles_admin.settings");
      if (present)
        await owner.query(
          "INSERT INTO circles_admin.settings (singleton,value) VALUES (true,$1::jsonb)",
          [JSON.stringify(baseline)]
        );
      const make = (
        kind: Operation["kind"],
        expected: PlatformSettings
      ): Operation[] =>
        Array.from({ length: admission }, (_, index) => ({
          index,
          kind,
          actor: actors[index],
          requestId: uuid(`${prefix}:${kind}:${index}`),
          expected,
          value: {
            ...expected,
            appName: `Local ${roundNumber}-${kind}-${index}`,
            description: `Synthetic seeded candidate ${index}`,
            supportEmail: "local-stress@example.invalid",
          },
        }));
      const first = await burst(
        `${prefix}/same-baseline`,
        make("honest", baseline),
        poolMax,
        1,
        true
      );
      const winner = first.winners[0];
      await burst(
        `${prefix}/stale-baseline`,
        make("stale", baseline),
        poolMax,
        0,
        false
      );
      const replays = make("repeated-id", winner.value).map(
        (operation, index) => ({
          ...operation,
          actor: winner.actor,
          requestId: winner.requestId,
          value: index % 2 ? operation.value : winner.value,
        })
      );
      await burst(`${prefix}/repeated-id`, replays, poolMax, 0, false);
      const mixed = make("honest", winner.value).map(
        (operation, index): Operation => {
          if (index < admission / 2) return operation;
          if (index < (admission * 3) / 4)
            return {
              ...operation,
              kind: "wrong-session",
              actor: {
                ...actors[index],
                sessionFingerprint: actors[(index + 1) % 64].sessionFingerprint,
              },
            };
          return { ...operation, kind: "wrong-role", actor: denied[index] };
        }
      );
      await burst(
        `${prefix}/mixed-negative-and-honest`,
        mixed,
        poolMax,
        1,
        true
      );
      assert.equal(
        idleErrors.length,
        0,
        "Unexpected idle database client errors"
      );
    }
    await runtime.end();
    runtime = undefined;
  }
  const final = await state();
  assert.equal(final.audit_count, 24);
  receipt.finalAuditCount = final.audit_count;
  assert.equal(attempts.length, 1664);
  assert.equal(phases.length, 48);
  assert(
    (nativeCodes["40001"] ?? 0) > 0,
    "Real PostgreSQL serialization errors must be exercised"
  );
  assert.deepEqual(
    Object.keys(nativeCodes),
    ["40001"],
    "Unexpected native database error categories"
  );
  receipt.sourceUnchangedAtEnd = sourceFiles.every(
    file => sha(file) === sourceHashes[file]
  );
  assert(
    receipt.sourceUnchangedAtEnd,
    "Source changed during run; evidence no longer exact-source"
  );
  receipt.passed = true;
} catch (error) {
  failure = error;
  // No SQL parameters, account rows, DSNs or credentials are emitted.
  console.error(
    error instanceof Error ? error.message : "Local database stress failed"
  );
} finally {
  const cleanup = await Promise.allSettled([runtime?.end(), owner?.end()]);
  receipt.cleanup.poolsClosed = cleanup.every(
    result => result.status === "fulfilled"
  );
  if (!receipt.cleanup.poolsClosed) {
    failure ??= new Error("Pool cleanup failed");
    receipt.passed = false;
  }
  if (started) {
    try {
      engine("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"]);
      receipt.cleanup.cleanShutdown = true;
    } catch {
      failure ??= new Error("Private cluster shutdown failed");
      receipt.passed = false;
    }
  } else
    receipt.cleanup.cleanShutdown = !existsSync(join(data, "postmaster.pid"));
  if (receipt.cleanup.cleanShutdown) {
    rmSync(cluster, { recursive: true, force: true });
    receipt.cleanup.clusterDeleted = !existsSync(cluster);
  }
  if (!receipt.cleanup.clusterDeleted) receipt.passed = false;
  process.removeListener("SIGINT", onSignal);
  process.removeListener("SIGTERM", onSignal);
  const histogram: Record<string, number> = {};
  for (const attempt of attempts)
    histogram[String(attempt.status)] =
      (histogram[String(attempt.status)] ?? 0) + 1;
  const metrics = {
    operations: attempts.length,
    settledOperations: attempts.length,
    statusHistogram: histogram,
    committedWinners: histogram["200"] ?? 0,
    passedPhases: phases.filter(phase => phase.passed).length,
    elapsedMs: performance.now() - clock,
    peakInFlightRequests: Math.max(
      0,
      ...phases.map(phase => phase.peakInFlightRequests)
    ),
    peakActiveDatabaseClients: Math.max(
      0,
      ...phases.map(phase => phase.peakActiveDatabaseClients)
    ),
    peakPoolWaiting: Math.max(0, ...phases.map(phase => phase.peakPoolWaiting)),
    latency: latency(allLatencies),
    acquisitionLatency: latency(allQueueWaits),
  };
  writeFileSync(
    join(output, "results.json"),
    JSON.stringify(
      {
        ...receipt,
        metrics,
        finishedAt: new Date().toISOString(),
        failure:
          failure instanceof Error
            ? failure.message
            : failure
              ? "Local failure"
              : null,
      },
      null,
      2
    ) + "\n",
    { mode: 0o600 }
  );
  const rows = phases
    .map(
      phase =>
        `| ${phase.name} | ${phase.operations} | ${phase.poolMax} | ${phase.peakInFlightRequests}/${phase.peakActiveDatabaseClients}/${phase.peakPoolWaiting} | ${JSON.stringify(phase.statusHistogram)} | ${phase.nativeSqlstates["40001"] ?? 0} | ${phase.latency.p95Ms.toFixed(2)} | ${phase.passed ? "PASS" : "FAIL"} |`
    )
    .join("\n");
  writeFileSync(
    join(output, "report.md"),
    `# Local settings database high-load verification\n\nResult: **${receipt.passed ? "PASS" : "FAIL"}**. Engine: ${receipt.postgresVersion}. Fixed seed: ${seed}.\n\n${metrics.operations} actual direct-service attempts, ${metrics.committedWinners} committed winners, ${metrics.passedPhases}/${phases.length} invariant phases. Status histogram: \`${JSON.stringify(histogram)}\`; native SQLSTATE histogram: \`${JSON.stringify(nativeCodes)}\`. Status 200 denotes actual service success after COMMIT; it is not a measured HTTP response.\n\nElapsed including local cluster setup/shutdown: ${metrics.elapsedMs.toFixed(2)}ms. End-to-end call latency p50/p95/p99/max: ${metrics.latency.p50Ms.toFixed(2)}/${metrics.latency.p95Ms.toFixed(2)}/${metrics.latency.p99Ms.toFixed(2)}/${metrics.latency.maxMs.toFixed(2)}ms. Actual acquisition latency p50/p95/p99/max: ${metrics.acquisitionLatency.p50Ms.toFixed(2)}/${metrics.acquisitionLatency.p95Ms.toFixed(2)}/${metrics.acquisitionLatency.p99Ms.toFixed(2)}/${metrics.acquisitionLatency.maxMs.toFixed(2)}ms. Peak admitted in-flight requests/active database clients/pool waiters: ${metrics.peakInFlightRequests}/${metrics.peakActiveDatabaseClients}/${metrics.peakPoolWaiting}.\n\n## Isolation and invariants\n\nThe existing exact four-table DDL subset was hashed and extracted without applying any migration. TCP disabled verified from the running engine, private socket permissions0700, max_connections48, non-superuser runtime with NOBYPASSRLS/NOINHERIT and restricted grants verified. Every level (8/32/64 admitted requests) uses deliberately smaller pool (4/16/32 active-client maximum), four rounds alternating existing and absent singleton. All operations are bounded and accounted with Promise.allSettled; generic errors/timeouts are never counted409.\n\nEvery same-baseline and mixed burst must commit exactly one honest winner, preserve that unique candidate without lost overwrite, and add exactly one matching audit. Stale and replay storms must leave the entire observed settings/audit state and xmin unchanged. Replay storms include identical and changed payloads under the winner's used request ID. Mixed storms exercise real wrong-session401 and stored analyst/moderator403 even when cached actor role falsely says admin. Negative actors are disjoint from honest actors in each phase. Audit history is retained across all resets and must total24.\n\n## Measured phases\n\n| Phase | Operations | Pool max | Peaks request/active/queued | Service statuses | Native40001 | p95ms | Result |\n|---|---:|---:|---|---|---:|---:|---|\n${rows}\n\n## Source and cleanup\n\nApplication source hashes and exact DDL hash are in results.json; source unchanged at completion: ${receipt.sourceUnchangedAtEnd}. Pools closed: ${receipt.cleanup.poolsClosed}; clean engine shutdown: ${receipt.cleanup.cleanShutdown}; owned temporary cluster deleted: ${receipt.cleanup.clusterDeleted}. No production connections, ambient credentials, dependency changes, HTTP listeners, staging, commits, push or deployment.\n\n## Reuse\n\nRun \`bash scripts/stress-settings-concurrency.sh --engine-bin /absolute/existing/pg/bin --output-dir /absolute/NEW/private/results\`. Existing output directories and DSN arguments are rejected. No dependencies are installed. SIGINT/SIGTERM stop subsequent admissions and clean up the current finite phase in finally.\n\n## Limitations\n\n${receipt.limitations.map(item => `- ${item}`).join("\n")}\n\nFailure: ${failure instanceof Error ? failure.message : failure ? "Local failure" : "none"}.\n`,
    { mode: 0o600 }
  );
  console.log(
    `FINAL passed=${receipt.passed} operations=${metrics.operations} status=${JSON.stringify(histogram)} activePeak=${metrics.peakActiveDatabaseClients} p95=${metrics.latency.p95Ms.toFixed(2)}ms cleanup=${JSON.stringify(receipt.cleanup)}`
  );
}
if (failure || !receipt.passed) process.exitCode = 1;
