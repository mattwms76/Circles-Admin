// Author: Grok
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { AdminServiceError, loadAdminSnapshot } from "./service";
import type {
  AdminIdentity,
  AdminTransactionClient,
  AdminTransactionalPool,
  QueryResult,
} from "./types";

type Row = Record<string, unknown>;

type SnapshotProbe = {
  pool: AdminTransactionalPool;
  authorizationStarted: Promise<void>;
  backendPid: Promise<number>;
  projectionSeen: () => boolean;
};

const socket = process.env.REHEARSAL_SOCKET;
if (!socket?.startsWith("/tmp/circles-admin-rehearsal.")) {
  throw new Error(
    "Only a disposable snapshot-boundary Unix socket is accepted"
  );
}

const APP_ID = "circles-admin-snapshot-boundary-pg17";
const FOREIGN_APP_ID = "circles-admin-snapshot-boundary-foreign";
process.env.CIRCLES_ADMIN_APP_ID = APP_ID;

const options = {
  host: socket,
  port: 55439,
  database: "postgres",
  connectionTimeoutMillis: 8_000,
  statement_timeout: 8_000,
};
const owner = new Pool({ ...options, user: "postgres", max: 5 });
const runtime = new Pool({ ...options, user: "circles_admin_runtime", max: 3 });
const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
let passed = 0;

function fingerprint(): string {
  return createHash("sha256").update(randomUUID()).digest("hex");
}

async function check(label: string, work: () => Promise<void>): Promise<void> {
  await work();
  passed++;
  console.log(`PASS ${label}`);
}

async function expectForbidden(work: () => Promise<unknown>): Promise<void> {
  await assert.rejects(
    work,
    error => error instanceof AdminServiceError && error.status === 403
  );
}

async function createActor(input: {
  name: string;
  role: "owner" | "admin";
  appId?: string;
}): Promise<AdminIdentity> {
  const openId = `snapshot-boundary-${randomUUID()}`;
  const operatorId = randomUUID();
  const sessionFingerprint = fingerprint();
  const source = await owner.query<Row>(
    `INSERT INTO circles_app.users ("openId", name, role)
     VALUES ($1, $2, 'user')
     RETURNING id`,
    [openId, input.name]
  );
  await owner.query(
    `INSERT INTO circles_admin.operators (id, name, email, open_id, role)
     VALUES ($1::uuid, $2, $3, $4, $5)`,
    [operatorId, input.name, `${openId}@example.invalid`, openId, input.role]
  );
  await owner.query(
    `INSERT INTO circles_admin.sessions (fingerprint, operator_id, app_id, expires_at)
     VALUES ($1, $2::uuid, $3, $4)`,
    [sessionFingerprint, operatorId, input.appId ?? APP_ID, expiresAt]
  );
  return {
    id: String(source.rows[0]?.id),
    operatorId,
    name: input.name,
    email: `${openId}@example.invalid`,
    openId,
    role: input.role,
    isPlatformAdmin: false,
    sessionFingerprint,
    expiresAt,
  };
}

function snapshotProbe(): SnapshotProbe {
  let markAuthorizationStarted!: () => void;
  let rejectAuthorizationStarted!: (error: Error) => void;
  let markBackendPid!: (pid: number) => void;
  let rejectBackendPid!: (error: Error) => void;
  let projection = false;
  const authorizationStarted = new Promise<void>((resolve, reject) => {
    markAuthorizationStarted = resolve;
    rejectAuthorizationStarted = reject;
  });
  const backendPid = new Promise<number>((resolve, reject) => {
    markBackendPid = resolve;
    rejectBackendPid = reject;
  });

  return {
    pool: {
      query: runtime.query.bind(runtime),
      connect: async () => {
        let client: PoolClient | undefined;
        try {
          client = await runtime.connect();
          const result = await client.query<Row>(
            "SELECT pg_backend_pid() AS pid"
          );
          const pid = Number(result.rows[0]?.pid);
          if (!Number.isSafeInteger(pid) || pid <= 0) {
            throw new Error(
              "Synthetic snapshot reader backend PID is unavailable"
            );
          }
          markBackendPid(pid);
          return {
            query: async <R extends Record<string, unknown> = Row>(
              sql: string,
              values?: readonly unknown[]
            ): Promise<QueryResult<R>> => {
              if (sql.includes("JOIN circles_admin.sessions s")) {
                markAuthorizationStarted();
              }
              if (
                sql.includes("FROM circles_admin.operators ORDER BY") ||
                sql.includes("FROM circles_admin.audit") ||
                sql.includes("FROM circles_admin.settings")
              ) {
                projection = true;
              }
              return client!.query(sql, values as unknown[]) as Promise<
                QueryResult<R>
              >;
            },
            release: () => client?.release(),
          } as AdminTransactionClient;
        } catch (error) {
          const failure =
            error instanceof Error
              ? error
              : new Error("Synthetic snapshot reader connection failed");
          rejectAuthorizationStarted(failure);
          rejectBackendPid(failure);
          client?.release();
          throw error;
        }
      },
    },
    authorizationStarted,
    backendPid,
    projectionSeen: () => projection,
  };
}

async function waitForLockWait(
  backendPid: number,
  label: string
): Promise<void> {
  const deadline = Date.now() + 4_000;
  while (Date.now() < deadline) {
    const result = await owner.query<Row>(
      `SELECT activity.wait_event_type AS wait_event_type,
              cardinality(pg_catalog.pg_blocking_pids(activity.pid))::int AS blocking_count
         FROM pg_catalog.pg_stat_activity AS activity
        WHERE activity.pid = $1::int`,
      [backendPid]
    );
    const row = result.rows[0];
    if (row?.wait_event_type === "Lock" && Number(row.blocking_count) > 0) {
      return;
    }
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error(`${label} did not reach a PostgreSQL lock wait`);
}

async function writerFirst(
  sql: string,
  values: readonly unknown[],
  actor: AdminIdentity,
  expected: "analyst" | "revoked"
): Promise<void> {
  const writer = await owner.connect();
  try {
    await writer.query("BEGIN");
    await writer.query(sql, values as unknown[]);
    const probe = snapshotProbe();
    const pending = loadAdminSnapshot(probe.pool, actor);
    await probe.authorizationStarted;
    await waitForLockWait(await probe.backendPid, `writer-first ${expected}`);
    assert.equal(
      probe.projectionSeen(),
      false,
      "no local projection may begin before a competing writer commits"
    );
    await writer.query("COMMIT");
    if (expected === "revoked") {
      await expectForbidden(() => pending);
      assert.equal(probe.projectionSeen(), false);
      return;
    }
    const snapshot = await pending;
    assert.equal(snapshot.actor.role, "analyst");
    assert.deepEqual(snapshot.team, []);
    assert.deepEqual(snapshot.audit, []);
    assert.equal(snapshot.connection.writesReady, false);
  } finally {
    await writer.query("ROLLBACK").catch(() => undefined);
    writer.release();
  }
}

try {
  const ownerActor = await createActor({
    name: "Snapshot baseline owner",
    role: "owner",
  });

  await check(
    "active exact-app session produces a bounded current-role snapshot",
    async () => {
      const snapshot = await loadAdminSnapshot(runtime, ownerActor);
      assert.equal(snapshot.actor.role, "owner");
      assert.equal(snapshot.connection.writesReady, true);
      assert.equal(snapshot.users.length, 0);
      assert.equal(snapshot.circles.length, 0);
      assert.equal(snapshot.posts.length, 0);
      assert.equal(snapshot.reports.length, 0);
      assert.equal(snapshot.streams.length, 0);
    }
  );

  await check(
    "mixed SDK actor operator/session and OpenID fields reject before local snapshot projection",
    async () => {
      const distinctActor = await createActor({
        name: "Snapshot distinct administrator",
        role: "admin",
      });
      // Model a fixture that changes source-facing fields but accidentally
      // retains another actor's durable operator/session binding. Both durable
      // sessions exist and use the exact app ID, so the rejection proves the
      // tuple itself—not a missing source row or app binding—is required.
      const mixedActor: AdminIdentity = {
        ...ownerActor,
        id: distinctActor.id,
        name: distinctActor.name,
        email: distinctActor.email,
        openId: distinctActor.openId,
        role: "analyst",
        isPlatformAdmin: false,
      };
      await expectForbidden(() => loadAdminSnapshot(runtime, mixedActor));
    }
  );

  await check(
    "revoked session rejects before local snapshot projection",
    async () => {
      const actor = await createActor({
        name: "Snapshot revoked administrator",
        role: "admin",
      });
      await owner.query(
        `UPDATE circles_admin.sessions SET revoked_at = now()
        WHERE fingerprint = $1`,
        [actor.sessionFingerprint]
      );
      await expectForbidden(() => loadAdminSnapshot(runtime, actor));
    }
  );

  await check(
    "foreign-app session fingerprint rejects before local snapshot projection",
    async () => {
      const actor = await createActor({
        name: "Snapshot foreign-app administrator",
        role: "admin",
        appId: FOREIGN_APP_ID,
      });
      await expectForbidden(() => loadAdminSnapshot(runtime, actor));
    }
  );

  await check(
    "committed admin-to-analyst demotion ignores a stale outer owner role field",
    async () => {
      const currentAdmin = await createActor({
        name: "Snapshot demoted administrator",
        role: "admin",
      });
      const staleOwnerInput = { ...currentAdmin, role: "owner" as const };
      await owner.query(
        `UPDATE circles_admin.operators SET role = 'analyst' WHERE id = $1::uuid`,
        [currentAdmin.operatorId]
      );
      const snapshot = await loadAdminSnapshot(runtime, staleOwnerInput);
      assert.equal(snapshot.actor.role, "analyst");
      assert.deepEqual(snapshot.team, []);
      assert.deepEqual(snapshot.audit, []);
      assert.equal(snapshot.settings.supportEmail, "");
      assert.equal(snapshot.connection.writesReady, false);
    }
  );

  await check(
    "writer-first admin demotion blocks authorization then projects the committed analyst role",
    async () => {
      const currentAdmin = await createActor({
        name: "Snapshot lock-demoted administrator",
        role: "admin",
      });
      const staleOwnerInput = { ...currentAdmin, role: "owner" as const };
      await writerFirst(
        `UPDATE circles_admin.operators SET role = 'analyst' WHERE id = $1::uuid`,
        [currentAdmin.operatorId],
        staleOwnerInput,
        "analyst"
      );
    }
  );

  await check(
    "writer-first revocation blocks authorization then rejects before projection",
    async () => {
      const actor = await createActor({
        name: "Snapshot lock-revoked administrator",
        role: "admin",
      });
      await writerFirst(
        `UPDATE circles_admin.sessions SET revoked_at = now() WHERE fingerprint = $1`,
        [actor.sessionFingerprint],
        actor,
        "revoked"
      );
    }
  );

  console.log(
    `Completed ${passed} PostgreSQL 17 synthetic snapshot-boundary checks; no production connection or data used.`
  );
} finally {
  await Promise.allSettled([owner.end(), runtime.end()]);
}
