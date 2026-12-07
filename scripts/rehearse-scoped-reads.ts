// Author: Grok
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import {
  loadDataPage,
  sourceParityStatus,
} from "../server/admin/parity-service";
import { clearSourceReadinessCache } from "../server/admin/source-readiness";
import {
  createDurableAdminSession,
  fingerprintSessionId,
} from "../server/admin/store";
import { AdminServiceError } from "../server/admin/service";
import type {
  AdminIdentity,
  AdminTransactionClient,
  AdminTransactionalPool,
  QueryResult,
} from "../server/admin/types";

type Row = Record<string, unknown>;

type ScopedPage = {
  table: "posts" | "memberships" | "reports" | "moderationActions" | "liveChat";
  scope: number;
  projectionNeedle: string;
};

const socket = process.env.REHEARSAL_SOCKET;
const appId = process.env.CIRCLES_ADMIN_APP_ID ?? "";
if (!socket?.startsWith("/tmp/circles-admin-rehearsal.")) {
  throw new Error(
    "Only a disposable scoped-read rehearsal socket is accepted."
  );
}
if (process.env.REHEARSE_APP_BOUND_NATIVE !== "1" || !appId) {
  throw new Error(
    "The app-bound PostgreSQL 17 fixture and CIRCLES_ADMIN_APP_ID are required for scoped-read rehearsal."
  );
}

const options = {
  host: socket,
  port: 55439,
  database: "postgres",
  connectionTimeoutMillis: 8_000,
};
const owner = new Pool({ ...options, user: "postgres", max: 2 });
const runtime = new Pool({ ...options, user: "circles_admin_runtime", max: 2 });
const base = 800_000_000 + Math.floor(Math.random() * 100_000_000);
const circleId = base;
const readerUserId = base + 1;
const subjectUserId = base + 2;
const postId = base + 10;
const reportId = base + 11;
const caseId = base + 12;
const actionId = base + 13;
const streamId = base + 14;
const chatId = base + 15;
const operatorId = randomUUID();
const readerOpenId = `scoped-reader-${randomUUID()}`;
const subjectOpenId = `scoped-subject-${randomUUID()}`;
const fingerprint = fingerprintSessionId(randomUUID());
let passed = 0;

const pages: readonly ScopedPage[] = [
  {
    table: "posts",
    scope: circleId,
    projectionNeedle: 'SELECT p.id, p."authorId"',
  },
  {
    table: "memberships",
    scope: circleId,
    projectionNeedle: 'SELECT m.id, m."circleId"',
  },
  {
    table: "reports",
    scope: postId,
    projectionNeedle: 'SELECT r.id, r."postId"',
  },
  {
    table: "moderationActions",
    scope: caseId,
    projectionNeedle: 'SELECT a.id, a."caseId"',
  },
  {
    table: "liveChat",
    scope: streamId,
    projectionNeedle: 'SELECT id, "streamId" AS "streamId"',
  },
];

const actor: AdminIdentity = {
  id: String(readerUserId),
  operatorId,
  name: "Synthetic scoped reader",
  email: "scoped-reader@example.invalid",
  role: "moderator",
  openId: readerOpenId,
  isPlatformAdmin: false,
  sessionFingerprint: fingerprint,
  expiresAt: new Date(Date.now() + 60 * 60 * 1000),
};

async function check(label: string, work: () => Promise<void>): Promise<void> {
  await work();
  passed++;
  console.log(`PASS ${label}`);
}

const LOCK_PROBE_TIMEOUT_MS = 4_000;
const PROJECTION_GATE_TIMEOUT_MS = 8_000;

function pause(milliseconds: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, milliseconds));
}

async function expectForbidden(work: () => Promise<unknown>): Promise<void> {
  await assert.rejects(
    work,
    error => error instanceof AdminServiceError && error.status === 403
  );
}

async function waitForLockWait(
  label: string,
  backendPid: number
): Promise<void> {
  const deadline = Date.now() + LOCK_PROBE_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const result = await owner.query<Row>(
      `SELECT activity.wait_event_type AS "waitEventType",
              activity.wait_event AS "waitEvent",
              cardinality(pg_catalog.pg_blocking_pids(activity.pid))::int AS "blockingCount"
         FROM pg_catalog.pg_stat_activity AS activity
        WHERE activity.pid = $1::int`,
      [backendPid]
    );
    const row = result.rows[0];
    if (row?.waitEventType === "Lock" && Number(row.blockingCount) > 0) {
      return;
    }
    await pause(10);
  }
  throw new Error(`${label} did not reach a PostgreSQL Lock wait`);
}

function backendPid(rows: Row[], label: string): number {
  const pid = Number(rows[0]?.pid);
  assert(Number.isSafeInteger(pid) && pid > 0, `${label} backend PID missing`);
  return pid;
}

function boundedProjectionGate(label: string): {
  markReached: () => void;
  reached: Promise<void>;
  waitForRelease: Promise<void>;
  release: () => void;
} {
  let markReached!: () => void;
  let rejectReached!: (error: Error) => void;
  let releaseGate!: () => void;
  let rejectRelease!: (error: Error) => void;
  let released = false;
  const reached = new Promise<void>((resolve, reject) => {
    markReached = resolve;
    rejectReached = reject;
  });
  const waitForRelease = new Promise<void>((resolve, reject) => {
    releaseGate = resolve;
    rejectRelease = reject;
  });
  const timeout = setTimeout(() => {
    const error = new Error(`${label} projection gate timed out`);
    rejectReached(error);
    rejectRelease(error);
  }, PROJECTION_GATE_TIMEOUT_MS);
  return {
    markReached,
    reached,
    waitForRelease,
    release: () => {
      if (released) return;
      released = true;
      clearTimeout(timeout);
      releaseGate();
    },
  };
}

function recordingPool(
  page: ScopedPage,
  input: {
    gate?: ReturnType<typeof boundedProjectionGate>;
    trackReaderPid?: boolean;
  } = {}
): {
  pool: AdminTransactionalPool;
  projectionSeen: () => boolean;
  readerPid?: Promise<number>;
} {
  let seen = false;
  let resolveReaderPid: ((pid: number) => void) | undefined;
  let rejectReaderPid: ((error: Error) => void) | undefined;
  let readerPidTimeout: ReturnType<typeof setTimeout> | undefined;
  const readerPid = input.trackReaderPid
    ? new Promise<number>((resolve, reject) => {
        resolveReaderPid = resolve;
        rejectReaderPid = reject;
        readerPidTimeout = setTimeout(() => {
          reject(new Error("scoped reader backend PID timed out"));
        }, LOCK_PROBE_TIMEOUT_MS);
      })
    : undefined;

  return {
    pool: {
      query: runtime.query.bind(runtime),
      connect: async () => {
        const client = await runtime.connect();
        try {
          if (resolveReaderPid) {
            const result = await client.query<Row>(
              "SELECT pg_backend_pid() AS pid"
            );
            clearTimeout(readerPidTimeout);
            resolveReaderPid(backendPid(result.rows, "scoped reader"));
          }
        } catch (error) {
          clearTimeout(readerPidTimeout);
          rejectReaderPid?.(
            error instanceof Error
              ? error
              : new Error("scoped reader backend PID unavailable")
          );
          client.release();
          throw error;
        }
        return {
          query: async <R extends Record<string, unknown> = Row>(
            sql: string,
            values?: readonly unknown[]
          ): Promise<QueryResult<R>> => {
            if (sql.includes(page.projectionNeedle)) {
              seen = true;
              input.gate?.markReached();
              if (input.gate) await input.gate.waitForRelease;
            }
            return client.query(sql, values as unknown[]) as Promise<
              QueryResult<R>
            >;
          },
          release: () => client.release(),
        } as AdminTransactionClient;
      },
    },
    projectionSeen: () => seen,
    ...(readerPid ? { readerPid } : {}),
  };
}

async function restoreMembership(
  role: "moderator" | "member" = "moderator"
): Promise<void> {
  await owner.query(
    `INSERT INTO circles_app.memberships ("circleId", "userId", role)
     VALUES ($1::int, $2::int, $3::circles_app.membership_role)
     ON CONFLICT ("circleId", "userId") DO UPDATE
       SET role = EXCLUDED.role, "updatedAt" = now()`,
    [circleId, readerUserId, role]
  );
}

async function removeMembershipParentFirst(client: PoolClient): Promise<void> {
  await client.query(
    `SELECT id FROM circles_app.circles WHERE id = $1::int FOR UPDATE`,
    [circleId]
  );
  await client.query(
    `DELETE FROM circles_app.memberships
     WHERE "circleId" = $1::int AND "userId" = $2::int`,
    [circleId, readerUserId]
  );
}

async function load(page: ScopedPage, pool: AdminTransactionalPool = runtime) {
  return loadDataPage(pool, actor, {
    table: page.table,
    scope: String(page.scope),
    limit: "20",
    offset: "0",
    q: "",
  });
}

async function readerFirstCompletion(page: ScopedPage): Promise<void> {
  await restoreMembership();
  const gate = boundedProjectionGate(`reader-first ${page.table}`);
  const probe = recordingPool(page, { gate });
  const pendingReader = load(page, probe.pool);
  const remover = await owner.connect();
  let pendingRemoval: Promise<unknown> | undefined;
  try {
    await gate.reached;
    await remover.query("BEGIN");
    await remover.query("SET LOCAL lock_timeout = '8s'");
    const removerPid = backendPid(
      (await remover.query<Row>("SELECT pg_backend_pid() AS pid")).rows,
      "parent-first remover"
    );
    pendingRemoval = remover.query(
      `SELECT id FROM circles_app.circles WHERE id = $1::int FOR UPDATE`,
      [circleId]
    );
    await waitForLockWait(`parent-first removal for ${page.table}`, removerPid);

    gate.release();
    const pageResult = await pendingReader;
    await pendingRemoval;
    assert(pageResult.rows.length > 0, "reader-first page must complete");
    await remover.query(
      `DELETE FROM circles_app.memberships
       WHERE "circleId" = $1::int AND "userId" = $2::int`,
      [circleId, readerUserId]
    );
    await remover.query("COMMIT");
    assert.equal(probe.projectionSeen(), true);
  } catch (error) {
    await remover.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    gate.release();
    await pendingReader.catch(() => undefined);
    await pendingRemoval?.catch(() => undefined);
    remover.release();
  }
}

async function parentHolderRemovalDenial(page: ScopedPage): Promise<void> {
  await restoreMembership();
  const remover = await owner.connect();
  let pendingReader: Promise<unknown> | undefined;
  try {
    await remover.query("BEGIN");
    await remover.query("SET LOCAL lock_timeout = '8s'");
    await removeMembershipParentFirst(remover);

    const probe = recordingPool(page, { trackReaderPid: true });
    pendingReader = load(page, probe.pool);
    const readerPidPromise = probe.readerPid;
    assert(readerPidPromise, "scoped reader PID probe is unavailable");
    const readerPid = await readerPidPromise;
    await waitForLockWait(`scoped reader for ${page.table}`, readerPid);

    await remover.query("COMMIT");
    await expectForbidden(async () => pendingReader);
    assert.equal(
      probe.projectionSeen(),
      false,
      `${page.table} must not start its final projection after parent-holder removal`
    );
  } catch (error) {
    await remover.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    await pendingReader?.catch(() => undefined);
    remover.release();
  }
}

async function readinessFailsForMutation(sql: string): Promise<void> {
  const client = await owner.connect();
  const fixturePool: AdminTransactionalPool = {
    query: client.query.bind(client),
    connect: async () => client,
  };
  await client.query("BEGIN");
  try {
    await client.query(sql);
    const status = await sourceParityStatus(fixturePool, actor);
    assert.equal(status.ready, false);
  } finally {
    await client.query("ROLLBACK");
    clearSourceReadinessCache(fixturePool);
    client.release();
  }
}

async function insertFixture(): Promise<void> {
  await owner.query(
    `INSERT INTO circles_app.users (id, "openId", name, role) VALUES
       ($1::int, $2::text, 'Synthetic scoped reader', 'user'),
       ($3::int, $4::text, 'Synthetic scope subject', 'user')`,
    [readerUserId, readerOpenId, subjectUserId, subjectOpenId]
  );
  await owner.query(
    `INSERT INTO circles_app.profiles (id, "userId", name, handle, bio, avatar) VALUES
       ($1::int, $2::int, 'Synthetic scoped reader', 'scoped_reader', 'Fixture only', ''),
       ($3::int, $4::int, 'Synthetic scope subject', 'scoped_subject', 'Fixture only', '')`,
    [base + 30, readerUserId, base + 31, subjectUserId]
  );
  await owner.query(
    `INSERT INTO circles_app.circles (id, "ownerId", name, description, category, privacy)
     VALUES ($1::int, $2::int, 'Synthetic private scope', 'Fixture only', 'Testing', 'private')`,
    [circleId, subjectUserId]
  );
  await owner.query(
    `INSERT INTO circles_app.memberships ("circleId", "userId", role) VALUES
       ($1::int, $2::int, 'moderator'), ($1::int, $3::int, 'owner')`,
    [circleId, readerUserId, subjectUserId]
  );
  await owner.query(
    `INSERT INTO circles_app.posts (id, "authorId", "circleId", text, "mediaType")
     VALUES ($1::int, $2::int, $3::int, 'Synthetic private scoped post', 'text')`,
    [postId, subjectUserId, circleId]
  );
  await owner.query(
    `INSERT INTO circles_app.reports (id, "postId", "reporterId", reason)
     VALUES ($1::int, $2::int, $3::int, 'Synthetic report reason')`,
    [reportId, postId, subjectUserId]
  );
  await owner.query(
    `INSERT INTO circles_app."moderationCases"
       (id, "circleId", "postId", "sourcePostId", "subjectUserId", "reportCount", reasons)
     VALUES ($1::int, $2::int, $3::int, $3::int, $4::int, 1, '[]'::jsonb)`,
    [caseId, circleId, postId, subjectUserId]
  );
  await owner.query(
    `INSERT INTO circles_app."moderationActions" (id, "caseId", "reviewerId", decision, note)
     VALUES ($1::int, $2::int, $3::int, 'keep', 'Synthetic action')`,
    [actionId, caseId, subjectUserId]
  );
  await owner.query(
    `INSERT INTO circles_app.streams (id, "hostId", title, "circleId", status)
     VALUES ($1::int, $2::int, 'Synthetic private stream', $3::int, 'live')`,
    [streamId, subjectUserId, circleId]
  );
  await owner.query(
    `INSERT INTO circles_app."liveChat" (id, "streamId", "userId", "userName", text)
     VALUES ($1::int, $2::int, $3::int, 'Synthetic subject', 'Synthetic private chat')`,
    [chatId, streamId, subjectUserId]
  );
  await owner.query(
    `INSERT INTO circles_admin.operators (id, name, email, open_id, role)
     VALUES ($1::uuid, 'Synthetic scoped reader', 'scoped-reader@example.invalid', $2::text, 'moderator')`,
    [operatorId, readerOpenId]
  );
}

try {
  await insertFixture();
  await createDurableAdminSession(runtime, {
    fingerprint,
    operatorId,
    appId,
    expiresAt: actor.expiresAt,
  });

  await check("prepared scoped-read helper is source-ready", async () => {
    const status = await sourceParityStatus(runtime, actor);
    assert.equal(status.ready, true, status.issues.join("; "));
  });

  await check(
    "runtime has no direct source UPDATE privilege for scoped reader locks",
    async () => {
      await assert.rejects(
        runtime.query(
          `UPDATE circles_app.circles SET "updatedAt" = now() WHERE id = $1::int`,
          [circleId]
        )
      );
    }
  );

  for (const page of pages) {
    await check(
      `parent-holder removal denies private ${page.table} after reader lock wait without a final projection`,
      () => parentHolderRemovalDenial(page)
    );
  }

  for (const page of pages) {
    await check(
      `reader-first private ${page.table} completes before parent-first removal`,
      () => readerFirstCompletion(page)
    );
  }

  await check(
    "ordinary member may read private content but cannot browse memberships",
    async () => {
      await restoreMembership("member");
      try {
        const contentProbe = recordingPool(pages[0]!);
        const content = await load(pages[0]!, contentProbe.pool);
        assert(content.rows.length > 0, "member content page must complete");
        assert.equal(contentProbe.projectionSeen(), true);

        const moderatorProbe = recordingPool(pages[1]!);
        await expectForbidden(() => load(pages[1]!, moderatorProbe.pool));
        assert.equal(moderatorProbe.projectionSeen(), false);
      } finally {
        await restoreMembership();
      }
    }
  );

  await check(
    "missing scoped helper fails source-read readiness closed",
    async () => {
      await readinessFailsForMutation(
        "ALTER FUNCTION circles_admin.scoped_read_allowed(uuid,text,text,text,text,integer,text) RENAME TO scoped_read_allowed_hidden"
      );
    }
  );
  await check(
    "unsafe helper search path fails source-read readiness closed",
    async () => {
      await readinessFailsForMutation(
        "ALTER FUNCTION circles_admin.scoped_read_allowed(uuid,text,text,text,text,integer,text) SET search_path = pg_catalog,circles_app"
      );
    }
  );
  await check(
    "unsafe helper grant fails source-read readiness closed",
    async () => {
      await readinessFailsForMutation(
        "GRANT EXECUTE ON FUNCTION circles_admin.scoped_read_allowed(uuid,text,text,text,text,integer,text) TO PUBLIC"
      );
    }
  );

  console.log(
    `Scoped-read rehearsal completed: ${passed} checks passed using synthetic local rows only.`
  );
} catch {
  console.error("Scoped-read rehearsal failed.");
  process.exitCode = 1;
} finally {
  await owner
    .query(`DELETE FROM circles_app.circles WHERE id = $1::int`, [circleId])
    .catch(() => undefined);
  await owner
    .query(`DELETE FROM circles_admin.sessions WHERE operator_id = $1::uuid`, [
      operatorId,
    ])
    .catch(() => undefined);
  await owner
    .query(`DELETE FROM circles_admin.operators WHERE id = $1::uuid`, [
      operatorId,
    ])
    .catch(() => undefined);
  await Promise.allSettled([owner.end(), runtime.end()]);
}
