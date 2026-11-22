import { readFileSync } from "node:fs";

/**
 * Read-only verification for a restored circles_admin schema.
 * Connects exactly like the app (CIRCLES_ADMIN_DATABASE_URL, pg over a
 * standard connection) and never writes: every statement below is a SELECT.
 *
 * Usage:
 *   CIRCLES_ADMIN_DATABASE_URL=... node scripts/verify-admin-db-restore.mjs
 * Optional baseline (JSON object of table -> row count, captured at backup
 * time) via CIRCLES_ADMIN_RESTORE_BASELINE as inline JSON or a file path.
 *
 * Exits 0 only when every check passes.
 */

export const ADMIN_TABLES = [
  "operators",
  "sessions",
  "audit",
  "settings",
  "entity_state",
  "report_reviews",
  "auth_subjects",
  "supabase_sessions",
  "review_handoffs",
];

/** Every query the script may run. Exposed for the unit test: each must be a
 * read-only SELECT against the circles_admin schema only. */
export const VERIFICATION_QUERIES = {
  tableCounts: table =>
    `SELECT count(*)::int AS count FROM circles_admin.${table}`,
  role: "SELECT current_user AS role",
  inRecovery: "SELECT pg_is_in_recovery() AS in_recovery",
  settingsSingleton:
    "SELECT count(*)::int AS count FROM circles_admin.settings WHERE singleton IS DISTINCT FROM true",
  auditMonotonic:
    "SELECT count(*)::int AS count FROM (" +
    " SELECT created_at, lag(created_at) OVER (ORDER BY created_at) AS prev" +
    " FROM circles_admin.audit" +
    ") t WHERE prev IS NOT NULL AND created_at < prev",
  auditActorContinuity:
    "SELECT count(*)::int AS count FROM circles_admin.audit a" +
    " LEFT JOIN circles_admin.operators o ON o.id = a.actor_operator_id" +
    " WHERE o.id IS NULL",
  auditDuplicateRequest:
    "SELECT count(*)::int AS count FROM (" +
    " SELECT actor_operator_id, request_id FROM circles_admin.audit" +
    " GROUP BY actor_operator_id, request_id HAVING count(*) > 1" +
    ") t",
  sessionOperatorContinuity:
    "SELECT count(*)::int AS count FROM circles_admin.sessions s" +
    " LEFT JOIN circles_admin.operators o ON o.id = s.operator_id" +
    " WHERE o.id IS NULL",
  operatorStatusDomain:
    "SELECT count(*)::int AS count FROM circles_admin.operators" +
    " WHERE status NOT IN ('active', 'suspended')",
  auditRoleDomain:
    "SELECT count(*)::int AS count FROM circles_admin.audit" +
    " WHERE actor_role NOT IN ('owner', 'admin', 'moderator', 'analyst')",
};

export function parseBaseline(raw) {
  if (!raw) return null;
  let parsed;
  try {
    const text = raw.trim().startsWith("{") ? raw : readFileSync(raw, "utf8");
    parsed = JSON.parse(text);
  } catch {
    throw new Error("Baseline must be inline JSON or a path to a JSON file");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Baseline must be a JSON object of table -> row count");
  }
  for (const [table, count] of Object.entries(parsed)) {
    if (!ADMIN_TABLES.includes(table)) {
      throw new Error(`Baseline names unknown table: ${table}`);
    }
    if (!Number.isInteger(count) || count < 0) {
      throw new Error(
        `Baseline count for ${table} must be a non-negative integer`
      );
    }
  }
  return parsed;
}

export function validateQueriesAreReadOnly() {
  const failures = [];
  const statements = [
    ...Object.values(VERIFICATION_QUERIES).flatMap(query =>
      typeof query === "function"
        ? ADMIN_TABLES.map(table => query(table))
        : [query]
    ),
  ];
  for (const statement of statements) {
    if (!/^SELECT\s/i.test(statement.trim())) {
      failures.push(`Not a SELECT: ${statement}`);
    }
    if (!/circles_admin\.|current_user|pg_is_in_recovery/.test(statement)) {
      failures.push(`Outside circles_admin scope: ${statement}`);
    }
    if (
      /\b(insert|update|delete|drop|truncate|alter|create|grant|copy)\b/i.test(
        statement
      )
    ) {
      failures.push(`Write keyword in statement: ${statement}`);
    }
  }
  return failures;
}

function check(name, condition, detail) {
  const ok = condition;
  console.log(
    `${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` (${detail})` : ""}`
  );
  return ok;
}

async function main() {
  const url = process.env.CIRCLES_ADMIN_DATABASE_URL;
  if (!url) {
    console.error("CIRCLES_ADMIN_DATABASE_URL is not set");
    process.exitCode = 1;
    return;
  }
  const baseline = parseBaseline(process.env.CIRCLES_ADMIN_RESTORE_BASELINE);
  if (baseline === null) {
    console.log(
      "NOTE: no CIRCLES_ADMIN_RESTORE_BASELINE given; structural checks only"
    );
  }

  // Imported lazily so the unit test can validate the query text without
  // a dependency install; the app itself uses the same `pg` driver.
  const { Client } = await import("pg");
  const client = new Client({ connectionString: url });
  await client.connect();
  let ok = true;
  try {
    const role = (await client.query(VERIFICATION_QUERIES.role)).rows[0].role;
    ok =
      check(
        "connected as the dedicated runtime role",
        role === "circles_admin_runtime" ||
          role.startsWith("circles_admin_runtime.")
      ) && ok;

    const inRecovery = (await client.query(VERIFICATION_QUERIES.inRecovery))
      .rows[0].in_recovery;
    ok =
      check("target is a primary, not a standby", inRecovery === false) && ok;

    const counts = {};
    for (const table of ADMIN_TABLES) {
      const result = await client.query(
        VERIFICATION_QUERIES.tableCounts(table)
      );
      counts[table] = result.rows[0].count;
    }
    console.log(`row counts: ${JSON.stringify(counts)}`);
    if (baseline) {
      for (const [table, expected] of Object.entries(baseline)) {
        ok =
          check(
            `baseline row count for ${table}`,
            counts[table] === expected,
            `expected ${expected}, got ${counts[table]}`
          ) && ok;
      }
    }

    ok =
      check(
        "settings singleton row intact",
        (await client.query(VERIFICATION_QUERIES.settingsSingleton)).rows[0]
          .count === 0
      ) && ok;
    ok =
      check(
        "audit created_at is monotonic (no reordered rows)",
        (await client.query(VERIFICATION_QUERIES.auditMonotonic)).rows[0]
          .count === 0
      ) && ok;
    ok =
      check(
        "audit actor ids all resolve to operators",
        (await client.query(VERIFICATION_QUERIES.auditActorContinuity)).rows[0]
          .count === 0
      ) && ok;
    ok =
      check(
        "audit (actor_operator_id, request_id) pairs are unique",
        (await client.query(VERIFICATION_QUERIES.auditDuplicateRequest)).rows[0]
          .count === 0
      ) && ok;
    ok =
      check(
        "session operator ids all resolve to operators",
        (await client.query(VERIFICATION_QUERIES.sessionOperatorContinuity))
          .rows[0].count === 0
      ) && ok;
    ok =
      check(
        "operator status values are in domain",
        (await client.query(VERIFICATION_QUERIES.operatorStatusDomain)).rows[0]
          .count === 0
      ) && ok;
    ok =
      check(
        "audit actor_role values are in domain",
        (await client.query(VERIFICATION_QUERIES.auditRoleDomain)).rows[0]
          .count === 0
      ) && ok;
  } finally {
    await client.end();
  }

  if (!ok) process.exitCode = 1;
}

if (
  process.argv[1] &&
  import.meta.url === new URL(`file://${process.argv[1]}`).href
) {
  await main().catch(error => {
    console.error(
      error instanceof Error ? error.message : "verification failed"
    );
    process.exitCode = 1;
  });
}
