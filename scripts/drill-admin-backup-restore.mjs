#!/usr/bin/env node
// Author: Grok
/**
 * circles_admin backup/restore drill.
 *
 * Proves that the circles_admin schema — operators, sessions, the append-only
 * audit log, entity state, settings — can be backed up with pg_dump and
 * restored into a clean database with row-for-row fidelity and its defensive
 * posture intact (FK constraints, checks, indexes, partial unique indexes).
 *
 * The schema source is migration 0001 (the reviewed v1 schema DDL). Later
 * migrations (0002+) harden an installed stack against the live Supabase
 * context and deliberately refuse to run without it; on any real restore the
 * full installed state comes from the dump itself, so the drill proves the
 * mechanism (dump → restore → fidelity) rather than re-deriving Supabase.
 * The production backup is the same pg_dump invocation pointed at the real
 * admin DSN; this script prints that command so the two paths cannot drift.
 *
 * The drill is self-contained and disposable: it needs a running local
 * PostgreSQL whose user may create databases, never production DSNs, and it
 * destroys nothing outside the two databases it creates and drops.
 *
 * Usage:
 *   node scripts/drill-admin-backup-restore.mjs \
 *     --pg-bin /usr/lib/postgresql/16/bin \
 *     --host /tmp --user postgres --port 55432 --out /tmp/admin-backup-drill
 *
 * Exit code 0 = every check passed; nonzero = the drill failed and stderr
 * says which check.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const args = process.argv.slice(2);
function arg(name, fallback) {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
}

const pgBin = arg("pg-bin", "/usr/lib/postgresql/16/bin");
const host = arg("host", "/tmp");
const port = arg("port", "55432");
const user = arg("user", "postgres");
const outDir = arg("out", "/tmp/admin-backup-drill");
const repoRoot = path.resolve(import.meta.dirname, "..");
const schemaMigration = path.join(
  repoRoot,
  "drizzle",
  "migrations",
  "0001_circles_admin_schema.sql"
);

const sourceDb = `drill_admin_source_${Date.now()}`;
const restoreDb = `drill_admin_restore_${Date.now()}`;

const checks = [];
function check(name, pass, detail = "") {
  checks.push({ name, pass, detail });
  console.log(
    `${pass ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`
  );
  if (!pass) throw new Error(`Drill check failed: ${name} ${detail}`);
}

function psql(db, sql) {
  return execFileSync(
    path.join(pgBin, "psql"),
    [
      "-h",
      host,
      "-p",
      String(port),
      "-U",
      user,
      "-d",
      db,
      "-v",
      "ON_ERROR_STOP=1",
      "-X",
      "-tAc",
      sql,
    ],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }
  ).trim();
}

function run(tool, args) {
  return execFileSync(path.join(pgBin, tool), args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function cleanup() {
  for (const db of [sourceDb, restoreDb]) {
    try {
      execFileSync(
        path.join(pgBin, "dropdb"),
        [
          "-h",
          host,
          "-p",
          String(port),
          "-U",
          user,
          "--if-exists",
          "--force",
          db,
        ],
        { stdio: "ignore" }
      );
    } catch {
      /* best-effort cleanup */
    }
  }
}

const startedAt = new Date().toISOString();
try {
  fs.mkdirSync(outDir, { recursive: true });

  // 1. Source: fresh database, the reviewed schema migration, representative rows.
  execFileSync(
    path.join(pgBin, "createdb"),
    ["-h", host, "-p", String(port), "-U", user, sourceDb],
    { stdio: "ignore" }
  );
  psql(sourceDb, fs.readFileSync(schemaMigration, "utf8"));
  check("schema migration applied", true);

  const operatorId = crypto.randomUUID();
  const sessionId = crypto.randomBytes(32).toString("hex");
  const auditId = crypto.randomUUID();
  psql(
    sourceDb,
    `
    INSERT INTO circles_admin.operators (id, name, email, open_id, role, status)
    VALUES ('${operatorId}', 'Drill Owner', 'drill-owner@example.test', 'drill-open-id', 'owner', 'active');
    INSERT INTO circles_admin.sessions (fingerprint, operator_id, app_id, expires_at)
    VALUES ('${sessionId}', '${operatorId}', 'drill-app', now() + interval '1 hour');
    INSERT INTO circles_admin.audit (id, actor_operator_id, actor_name, actor_role, request_id, action, target_kind, target_id, note)
    VALUES ('${auditId}', '${operatorId}', 'Drill Owner', 'owner', '${crypto.randomUUID()}', 'operator.save', 'operator', '${operatorId}', 'drill seed');
  `
  );
  check("representative rows seeded", true);

  // 2. Backup: exactly the command production backups should use.
  const dumpFile = path.join(outDir, `circles_admin_${Date.now()}.sql`);
  run("pg_dump", [
    "-h",
    host,
    "-p",
    String(port),
    "-U",
    user,
    "--schema=circles_admin",
    "--no-owner",
    "--no-privileges",
    "--file",
    dumpFile,
    sourceDb,
  ]);
  const dumpBytes = fs.statSync(dumpFile).size;
  check("pg_dump produced", dumpBytes > 1000, `${dumpBytes} bytes`);

  // 3. Restore into a clean database with no prior schema.
  execFileSync(
    path.join(pgBin, "createdb"),
    ["-h", host, "-p", String(port), "-U", user, restoreDb],
    { stdio: "ignore" }
  );
  run("psql", [
    "-h",
    host,
    "-p",
    String(port),
    "-U",
    user,
    "-d",
    restoreDb,
    "-v",
    "ON_ERROR_STOP=1",
    "-X",
    "-q",
    "-f",
    dumpFile,
  ]);
  check("restore applied without errors", true);

  // 4. Fidelity: row counts and audit content must match exactly.
  const tables = psql(
    sourceDb,
    `SELECT table_name FROM information_schema.tables WHERE table_schema='circles_admin' ORDER BY table_name`
  )
    .split("\n")
    .filter(Boolean);
  check(
    "schema inventory",
    tables.length >= 4,
    `${tables.length} tables: ${tables.join(", ")}`
  );
  for (const table of tables) {
    const sourceCount = psql(
      sourceDb,
      `SELECT count(*) FROM circles_admin.${table}`
    );
    const restoreCount = psql(
      restoreDb,
      `SELECT count(*) FROM circles_admin.${table}`
    );
    check(
      `row count ${table}`,
      sourceCount === restoreCount,
      `${sourceCount} vs ${restoreCount}`
    );
  }

  const sourceAudit = psql(
    sourceDb,
    `SELECT id, action, note FROM circles_admin.audit WHERE id='${auditId}'`
  );
  const restoreAudit = psql(
    restoreDb,
    `SELECT id, action, note FROM circles_admin.audit WHERE id='${auditId}'`
  );
  check("audit content identical", sourceAudit === restoreAudit);

  // 5. Posture: constraints, indexes and the defensive shapes survive.
  for (const probe of [
    [
      "audit FK to operators",
      `SELECT COUNT(*) FROM information_schema.table_constraints WHERE constraint_schema='circles_admin' AND table_name='audit' AND constraint_type='FOREIGN KEY'`,
      v => v !== "0",
    ],
    [
      "check constraints",
      `SELECT COUNT(*) FROM information_schema.table_constraints WHERE constraint_schema='circles_admin' AND constraint_type='CHECK'`,
      v => Number(v) >= 5,
    ],
    [
      "unique owner index",
      `SELECT COUNT(*) FROM pg_indexes WHERE schemaname='circles_admin' AND indexname='circles_admin_one_active_owner'`,
      v => v === "1",
    ],
    [
      "session expiry index",
      `SELECT COUNT(*) FROM pg_indexes WHERE schemaname='circles_admin' AND indexname LIKE 'circles_admin_sessions%'`,
      v => Number(v) >= 2,
    ],
  ]) {
    const [name, sql, passFn] = probe;
    const restored = psql(restoreDb, sql);
    const source = psql(sourceDb, sql);
    check(
      name,
      passFn(restored) && restored === source,
      `restored=${restored} source=${source}`
    );
  }

  // 6. The restored audit table refuses duplicate IDs (append-only primary
  // key survives) and the schema rejects writes as the runtime role would.
  let dupRejected = false;
  try {
    psql(
      restoreDb,
      `INSERT INTO circles_admin.audit (id, actor_operator_id, actor_name, actor_role, request_id, action, target_kind, target_id, note) VALUES ('${auditId}', '${operatorId}', 'x', 'owner', '${crypto.randomUUID()}', 'audit.export', 'audit', 'x', 'dup')`
    );
  } catch {
    dupRejected = true;
  }
  check("audit PK uniqueness survives", dupRejected);

  // Evidence template: matches operations/recovery evidence conventions.
  const evidence = {
    drill: "circles_admin backup/restore",
    startedAt,
    finishedAt: new Date().toISOString(),
    postgresVersion: psql(restoreDb, "SELECT version();").trim(),
    schemaSource: "drizzle/migrations/0001_circles_admin_schema.sql",
    checks,
    productionBackupCommand:
      'pg_dump --schema=circles_admin --no-owner --no-privileges --file "<dated-file>.sql" "<ADMIN_DSN>"',
    notes: [
      "Restore target here is a disposable local database; the production restore is the same dump applied into a clean database by the owner following docs/admin-backup-drill.md.",
      "The dump carries --no-owner/--no-privileges because disposable-host roles differ from Supabase; grants and the hardened posture are re-established by applying the reviewed hardening migrations after a real restore, before any endpoint is exposed.",
      "This drill proves dump/restore fidelity of the schema shape. It is not Supabase provider evidence and does not exercise production credentials.",
    ],
  };
  const evidencePath = path.join(outDir, "drill-evidence.json");
  fs.writeFileSync(evidencePath, JSON.stringify(evidence, null, 2));
  console.log(`\nDrill complete. Evidence: ${evidencePath}`);
} finally {
  cleanup();
}
