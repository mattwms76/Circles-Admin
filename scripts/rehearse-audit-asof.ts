// Author: Grok
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { Pool } from "pg";
import type { AuditEntry } from "../shared/admin";
import { loadAuditExport } from "../server/admin/audit-export";
import {
  createDurableAdminSession,
  fingerprintSessionId,
} from "../server/admin/store";
import type {
  AdminIdentity,
  AdminTransactionClient,
  AdminTransactionalPool,
  QueryResult,
} from "../server/admin/types";

const socket = process.env.REHEARSAL_SOCKET;
if (!socket?.startsWith("/tmp/circles-admin-rehearsal.")) {
  throw new Error("Only a disposable Unix-socket fixture is accepted");
}
// Fresh fixture-only signing material; never inherit or log a deployed key.
// Production cursor signing still requires its configured server-only secret.
process.env.CIRCLES_ADMIN_SESSION_SECRET = randomBytes(32).toString("hex");

const DATABASE_AS_OF_QUERY = `SELECT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS as_of`;
const FIXTURE_AS_OF = "2026-10-06T12:00:00.123789Z";
const request = {
  start: "2026-10-06T12:00:00.000Z",
  end: "2026-10-06T12:00:01.000Z",
  cap: 250,
};
const options = {
  host: socket,
  port: 55439,
  database: "postgres",
  connectionTimeoutMillis: 8_000,
  statement_timeout: 8_000,
};
const owner = new Pool({ ...options, user: "postgres", max: 1 });
const runtime = new Pool({ ...options, user: "circles_admin_runtime", max: 1 });

type FixtureAuditRow = {
  id: string;
  createdAt: string;
};

function sameMillisecondTimestamp(microseconds: number): string {
  return `2026-10-06T12:00:00.${String(microseconds).padStart(6, "0")}Z`;
}

function databaseClockPool(
  asOf: string,
  predicates: Array<readonly unknown[] | undefined>,
  clockQueries: { count: number }
): AdminTransactionalPool {
  return {
    query: runtime.query.bind(runtime),
    connect: async (): Promise<AdminTransactionClient> => {
      const client = await runtime.connect();
      return {
        async query<
          Row extends Record<string, unknown> = Record<string, unknown>,
        >(sql: string, values?: readonly unknown[]): Promise<QueryResult<Row>> {
          if (sql === DATABASE_AS_OF_QUERY) {
            clockQueries.count++;
            // Run an actual SQL-side six-digit UTC projection with a deterministic
            // fixture transaction clock; production code still issued the now() query.
            return (await client.query(
              `SELECT to_char($1::timestamptz AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS as_of`,
              [asOf]
            )) as QueryResult<Row>;
          }
          if (sql.includes("FROM circles_admin.audit a")) {
            predicates.push(values);
          }
          return (await client.query(
            sql,
            values as unknown[] | undefined
          )) as QueryResult<Row>;
        },
        release: () => client.release(),
      };
    },
  };
}

async function insertFixtureRows(
  operatorId: string
): Promise<{ eligible: FixtureAuditRow[]; postAsOf: FixtureAuditRow[] }> {
  const eligible: FixtureAuditRow[] = [
    { id: randomUUID(), createdAt: sameMillisecondTimestamp(123000) },
    { id: randomUUID(), createdAt: sameMillisecondTimestamp(123001) },
    ...Array.from({ length: 203 }, (_, index) => ({
      id: randomUUID(),
      createdAt: sameMillisecondTimestamp(123586 + index),
    })),
  ];
  const postAsOf: FixtureAuditRow[] = [
    { id: randomUUID(), createdAt: FIXTURE_AS_OF },
    { id: randomUUID(), createdAt: sameMillisecondTimestamp(123790) },
  ];
  const rows = [...eligible, ...postAsOf];
  await owner.query(
    `INSERT INTO circles_admin.audit (
        id, actor_operator_id, actor_name, actor_role, request_id,
        action, target_kind, target_id, note, created_at
      )
      SELECT entry.id::uuid, $1::uuid, 'Synthetic microsecond auditor', 'admin',
             entry.request_id::uuid, 'fixture.microsecond', 'audit-fixture',
             entry.target_id, 'Synthetic exact-boundary row', entry.created_at::timestamptz
        FROM unnest(
          $2::uuid[], $3::uuid[], $4::text[], $5::timestamptz[]
        ) AS entry(id, request_id, target_id, created_at)`,
    [
      operatorId,
      rows.map(row => row.id),
      rows.map(() => randomUUID()),
      rows.map((_row, index) => String(index + 1)),
      rows.map(row => row.createdAt),
    ]
  );
  return { eligible, postAsOf };
}

async function main(): Promise<void> {
  const operatorId = randomUUID();
  const sessionFingerprint = fingerprintSessionId(randomUUID());
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
  const actor: AdminIdentity = {
    id: "1",
    operatorId,
    name: "Synthetic microsecond auditor",
    email: "microsecond-auditor@example.test",
    role: "admin",
    openId: `audit-asof-${operatorId}`,
    isPlatformAdmin: false,
    sessionFingerprint,
    expiresAt,
  };
  const predicates: Array<readonly unknown[] | undefined> = [];
  const clockQueries = { count: 0 };

  try {
    await owner.query(
      `INSERT INTO circles_admin.operators (id, name, email, open_id, role)
       VALUES ($1::uuid, $2, $3, $4, 'admin')`,
      [operatorId, actor.name, actor.email, actor.openId]
    );
    await createDurableAdminSession(runtime, {
      fingerprint: sessionFingerprint,
      operatorId,
      appId: process.env.VITE_APP_ID || "circles-admin-rehearsal",
      expiresAt,
    });
    const { eligible, postAsOf } = await insertFixtureRows(operatorId);
    const pool = databaseClockPool(FIXTURE_AS_OF, predicates, clockQueries);

    const entries: AuditEntry[] = [];
    const chunkLengths: number[] = [];
    let cursor: string | undefined;
    let asOf: string | undefined;
    do {
      const response = await loadAuditExport(pool, actor, {
        ...request,
        ...(cursor ? { cursor } : {}),
      });
      assert.equal(response.asOf, FIXTURE_AS_OF);
      entries.push(...response.entries);
      chunkLengths.push(response.entries.length);
      cursor = response.nextCursor ?? undefined;
      asOf = response.asOf;
    } while (cursor);

    assert.equal(asOf, FIXTURE_AS_OF);
    assert(FIXTURE_AS_OF < request.end);
    assert.deepEqual(chunkLengths, [100, 100, 5]);
    assert.equal(entries.length, eligible.length);
    assert.equal(new Set(entries.map(entry => entry.id)).size, eligible.length);
    assert.deepEqual(
      new Set(entries.map(entry => entry.id)),
      new Set(eligible.map(row => row.id))
    );
    assert(entries.every(entry => entry.createdAt < FIXTURE_AS_OF));
    for (const timestamp of [123000, 123001, 123788]) {
      const expected = eligible.find(
        row => row.createdAt === sameMillisecondTimestamp(timestamp)
      );
      assert(expected, `Missing fixture at .${timestamp}Z`);
      assert(entries.some(entry => entry.id === expected.id));
    }
    for (const row of postAsOf) {
      assert(!entries.some(entry => entry.id === row.id));
    }
    assert.equal(clockQueries.count, 1);
    assert.equal(predicates.length, 3);
    for (const predicate of predicates) {
      assert.equal(predicate?.[2], FIXTURE_AS_OF);
    }
    assert.equal(predicates[0]?.[4], null);
    assert.equal(predicates[0]?.[5], null);
    assert.equal(predicates[1]?.[4], entries[99]?.createdAt);
    assert.equal(predicates[1]?.[5], entries[99]?.id);
    assert.equal(predicates[2]?.[4], entries[199]?.createdAt);
    assert.equal(predicates[2]?.[5], entries[199]?.id);

    console.log(
      "PASS actual PostgreSQL audit export preserves six-digit as-of across 100/100/5 chunks without gaps, duplicates, or post-bound rows"
    );
  } finally {
    await Promise.allSettled([owner.end(), runtime.end()]);
  }
}

void main().catch(error => {
  console.error("Audit as-of rehearsal failed", error);
  process.exitCode = 1;
});
