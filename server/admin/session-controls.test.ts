// Author: Grok
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SESSION_TEAM_PAGE_LIMIT,
  isEmptySessionRevocationRequest,
} from "@shared/enhancements/sessions";
import { loadSessionPosture, revokeOtherSessions } from "./session-controls";
import type {
  AdminIdentity,
  AdminTransactionClient,
  AdminTransactionalPool,
  QueryResult,
} from "./types";

type SessionRow = {
  fingerprint: string;
  operatorId: string;
  appId: string;
  expiresAt: Date;
  revokedAt: Date | null;
  visible?: boolean;
};

type OperatorRow = {
  id: string;
  name: string;
  openId: string;
  role: "owner" | "admin" | "moderator" | "analyst";
  active: boolean;
};

const OPERATOR_ID = "10000000-0000-4000-8000-000000000001";
const OTHER_OPERATOR_ID = "10000000-0000-4000-8000-000000000099";
const CURRENT_FINGERPRINT = "a".repeat(64);
const SIBLING_FINGERPRINT = "b".repeat(64);
const ALTERNATE_FINGERPRINT = "c".repeat(64);
const OTHER_FINGERPRINT = "d".repeat(64);
const CURSOR_TEST_SECRET = "unit-only-cursor-signing-secret-at-least-32-chars";
const OWN_APP_ID = "circles-admin-session-unit";
const FOREIGN_APP_ID = "foreign-session-unit";

const actor: AdminIdentity = {
  id: "source-user-id-is-not-an-operator-id",
  operatorId: OPERATOR_ID,
  name: "Synthetic owner",
  email: "synthetic-owner@example.invalid",
  openId: "synthetic-owner",
  role: "owner",
  isPlatformAdmin: false,
  sessionFingerprint: CURRENT_FINGERPRINT,
  expiresAt: new Date("2099-01-01T00:00:00.000Z"),
};

function activeSession(
  fingerprint: string,
  operatorId = OPERATOR_ID,
  expiresAt = new Date("2099-01-01T00:00:00.000Z"),
  appId = OWN_APP_ID
): SessionRow {
  return {
    fingerprint,
    operatorId,
    appId,
    expiresAt,
    revokedAt: null,
    visible: true,
  };
}

class MemorySessionPool implements AdminTransactionalPool {
  readonly calls: Array<{
    sql: string;
    values: readonly unknown[] | undefined;
  }> = [];
  readonly audits: Array<Record<string, unknown>> = [];
  sessions: SessionRow[];
  operators: OperatorRow[];
  providerBindings = new Map<string, string>();
  failAudit = false;
  private snapshot: {
    sessions: SessionRow[];
    audits: Record<string, unknown>[];
  } | null = null;

  constructor(
    sessions = [
      activeSession(CURRENT_FINGERPRINT),
      activeSession(SIBLING_FINGERPRINT),
    ],
    operators: OperatorRow[] = [
      {
        id: OPERATOR_ID,
        name: actor.name,
        openId: "synthetic-owner",
        role: "owner",
        active: true,
      },
    ]
  ) {
    this.sessions = sessions;
    this.operators = operators;
    this.providerBindings.set(SIBLING_FINGERPRINT, "provider-binding-retained");
  }

  async connect(): Promise<AdminTransactionClient> {
    return { query: this.query.bind(this), release: () => undefined };
  }

  async query<Row extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    values?: readonly unknown[]
  ): Promise<QueryResult<Row>> {
    this.calls.push({ sql, values });
    if (sql === "BEGIN ISOLATION LEVEL SERIALIZABLE") {
      this.snapshot = {
        sessions: this.sessions.map(session => ({ ...session })),
        audits: this.audits.map(audit => ({ ...audit })),
      };
      return { rows: [] };
    }
    if (sql === "SET LOCAL statement_timeout = '8s'") return { rows: [] };
    if (sql === "COMMIT") {
      this.snapshot = null;
      return { rows: [] };
    }
    if (sql === "ROLLBACK") {
      if (this.snapshot) {
        this.sessions = this.snapshot.sessions.map(session => ({ ...session }));
        this.audits.splice(0, this.audits.length, ...this.snapshot.audits);
      }
      this.snapshot = null;
      return { rows: [] };
    }

    if (
      sql.includes("FROM circles_admin.operators o") &&
      sql.includes("JOIN circles_admin.sessions s") &&
      sql.includes("s.fingerprint = $3")
    ) {
      const [operatorId, openId, fingerprint, appId] = values ?? [];
      const operator = this.operators.find(
        candidate =>
          candidate.id === operatorId &&
          candidate.openId === openId &&
          candidate.active
      );
      const current = this.sessions.find(
        session =>
          session.operatorId === operatorId &&
          session.fingerprint === fingerprint &&
          session.appId === appId &&
          session.revokedAt === null &&
          session.visible !== false &&
          session.expiresAt.getTime() > Date.now()
      );
      return {
        rows:
          operator && current
            ? [
                {
                  operator_id: operator.id,
                  name: operator.name,
                  open_id: operator.openId,
                  role: operator.role,
                } as unknown as Row,
              ]
            : [],
      };
    }

    if (sql.includes("current_session_expires_at")) {
      const [operatorId, fingerprint, appId] = values ?? [];
      const current = this.sessions.find(
        session =>
          session.operatorId === operatorId &&
          session.fingerprint === fingerprint &&
          session.appId === appId &&
          session.revokedAt === null &&
          session.visible !== false &&
          session.expiresAt.getTime() > Date.now()
      );
      const otherActive = this.sessions.filter(
        session =>
          session.operatorId === operatorId &&
          session.fingerprint !== fingerprint &&
          session.appId === appId &&
          session.revokedAt === null &&
          session.visible !== false &&
          session.expiresAt.getTime() > Date.now()
      ).length;
      return {
        rows: current
          ? [
              {
                current_session_expires_at: current.expiresAt,
                other_active_session_count: otherActive,
              } as unknown as Row,
            ]
          : [],
      };
    }

    if (sql.includes("LEFT JOIN circles_admin.sessions s")) {
      const [after, limit, appId] = values ?? [];
      const rows = this.operators
        .filter(operator => operator.active && (!after || operator.id > after))
        .sort((left, right) => left.id.localeCompare(right.id))
        .slice(0, Number(limit))
        .map(operator => {
          const active = this.sessions.filter(
            session =>
              session.operatorId === operator.id &&
              session.appId === appId &&
              session.revokedAt === null &&
              session.visible !== false &&
              session.expiresAt.getTime() > Date.now()
          );
          return {
            operator_id: operator.id,
            operator_name: operator.name,
            role: operator.role,
            active_session_count: active.length,
            next_session_expiry_at:
              active
                .map(session => session.expiresAt)
                .sort((left, right) => left.getTime() - right.getTime())[0] ??
              null,
          } as unknown as Row;
        });
      return { rows };
    }

    if (sql.includes("UPDATE circles_admin.sessions")) {
      const [operatorId, fingerprint, appId] = values ?? [];
      let rowCount = 0;
      for (const session of this.sessions) {
        if (
          session.operatorId === operatorId &&
          session.fingerprint !== fingerprint &&
          session.appId === appId &&
          session.revokedAt === null &&
          session.visible !== false &&
          session.expiresAt.getTime() > Date.now()
        ) {
          session.revokedAt = new Date();
          rowCount++;
        }
      }
      return { rows: [], rowCount };
    }

    if (sql.includes("INSERT INTO circles_admin.audit")) {
      if (this.failAudit)
        throw new Error("Synthetic append-only audit failure");
      const valuesList = values ?? [];
      this.audits.push({
        actorOperatorId: valuesList[1],
        actorRole: valuesList[3],
        action: valuesList[5],
        targetKind: valuesList[6],
        targetId: valuesList[7],
        note: valuesList[8],
      });
      return { rows: [], rowCount: 1 };
    }

    throw new Error(`Unexpected SQL in memory session pool: ${sql}`);
  }
}

function sessionSql(pool: MemorySessionPool): string {
  return pool.calls
    .filter(call => call.sql.includes("circles_admin.sessions"))
    .map(call => call.sql)
    .join("\n");
}

function pagingOperators(): OperatorRow[] {
  return [
    {
      id: OPERATOR_ID,
      name: actor.name,
      openId: "synthetic-owner",
      role: "owner",
      active: true,
    },
    ...Array.from({ length: SESSION_TEAM_PAGE_LIMIT }, (_, index) => ({
      id: randomUUID(),
      name: `Provisioned operator ${index + 1}`,
      openId: `operator-${index + 1}`,
      role: "admin" as const,
      active: true,
    })),
  ];
}

function pagingPool(sessions = [activeSession(CURRENT_FINGERPRINT)]) {
  return new MemorySessionPool(sessions, pagingOperators());
}

function teamCalls(pool: MemorySessionPool) {
  return pool.calls.filter(call =>
    call.sql.includes("LEFT JOIN circles_admin.sessions s")
  );
}

describe("session controls service", () => {
  beforeEach(() => {
    vi.stubEnv("CIRCLES_ADMIN_SESSION_SECRET", CURSOR_TEST_SECRET);
    vi.stubEnv("CIRCLES_ADMIN_APP_ID", OWN_APP_ID);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns only a current self summary for every live role without secret session data", async () => {
    const pool = new MemorySessionPool();
    pool.operators[0]!.role = "analyst";
    const posture = await loadSessionPosture(pool, { ...actor, role: "owner" });

    expect(posture).toEqual({
      self: {
        currentSessionExpiresAt: "2099-01-01T00:00:00.000Z",
        otherActiveSessionCount: 1,
        currentSessionPreserved: true,
      },
    });
    expect(JSON.stringify(posture)).not.toContain(CURRENT_FINGERPRINT);
    expect(JSON.stringify(posture)).not.toContain(SIBLING_FINGERPRINT);
    expect(sessionSql(pool)).not.toContain("created_at");
    expect(sessionSql(pool)).not.toContain("supabase_sessions");
    expect(pool.calls.map(call => call.sql)).toContain("COMMIT");
  });

  it("derives the app boundary server-side and excludes same-operator foreign-app sessions from self and team posture", async () => {
    const foreignSibling = activeSession(
      "f".repeat(64),
      OPERATOR_ID,
      new Date("2099-01-02T00:00:00.000Z"),
      FOREIGN_APP_ID
    );
    const noOwnAppSessionOperator: OperatorRow = {
      id: OTHER_OPERATOR_ID,
      name: "Foreign-app-only operator",
      openId: "foreign-app-only",
      role: "admin",
      active: true,
    };
    const foreignOnly = activeSession(
      OTHER_FINGERPRINT,
      OTHER_OPERATOR_ID,
      new Date("2099-01-03T00:00:00.000Z"),
      FOREIGN_APP_ID
    );
    const pool = new MemorySessionPool(
      [
        activeSession(CURRENT_FINGERPRINT),
        activeSession(SIBLING_FINGERPRINT),
        foreignSibling,
        foreignOnly,
      ],
      [
        {
          id: OPERATOR_ID,
          name: actor.name,
          openId: "synthetic-owner",
          role: "owner",
          active: true,
        },
        noOwnAppSessionOperator,
      ]
    );

    const posture = await loadSessionPosture(pool, actor, { team: true });

    expect(posture.self.otherActiveSessionCount).toBe(1);
    expect(posture.team?.operators).toEqual([
      {
        operatorName: actor.name,
        role: "owner",
        activeSessionCount: 2,
        nextSessionExpiryAt: "2099-01-01T00:00:00.000Z",
      },
      {
        operatorName: noOwnAppSessionOperator.name,
        role: "admin",
        activeSessionCount: 0,
        nextSessionExpiryAt: null,
      },
    ]);
    expect(pool.calls.map(call => call.values)).toContainEqual([
      OPERATOR_ID,
      actor.openId,
      CURRENT_FINGERPRINT,
      OWN_APP_ID,
    ]);
    expect(pool.calls.map(call => call.values)).toContainEqual([
      OPERATOR_ID,
      CURRENT_FINGERPRINT,
      OWN_APP_ID,
    ]);
    expect(teamCalls(pool)[0]?.values).toEqual([
      null,
      SESSION_TEAM_PAGE_LIMIT + 1,
      OWN_APP_ID,
    ]);
    expect(sessionSql(pool)).toContain("s.app_id = $4");
    expect(sessionSql(pool)).toContain("other_session.app_id = $3");
    expect(sessionSql(pool)).toContain("AND s.app_id = $3");
  });

  it("fails closed without the server-side application identity before opening a transaction", async () => {
    const pool = new MemorySessionPool();
    vi.stubEnv("CIRCLES_ADMIN_APP_ID", "");

    await expect(loadSessionPosture(pool, actor)).rejects.toMatchObject({
      status: 503,
    });
    expect(pool.calls).toEqual([]);
  });

  it("rejects a caller-supplied app ID rather than selecting the app boundary from request input", async () => {
    const pool = new MemorySessionPool();

    await expect(
      loadSessionPosture(pool, actor, {
        team: true,
        appId: FOREIGN_APP_ID,
      })
    ).rejects.toMatchObject({ status: 400 });
    expect(pool.calls).toEqual([]);
  });

  it("denies a team request after a live role downgrade while still deriving self authority from the durable session", async () => {
    const pool = new MemorySessionPool();
    pool.operators[0]!.role = "moderator";

    await expect(
      loadSessionPosture(pool, { ...actor, role: "owner" }, { team: "1" })
    ).rejects.toMatchObject({ status: 403 });
    expect(
      pool.calls.some(call =>
        call.sql.includes("LEFT JOIN circles_admin.sessions s")
      )
    ).toBe(false);
    expect(pool.calls.map(call => call.sql)).toContain("ROLLBACK");
  });

  it("pages through a PostgreSQL UUID version 7 ordering key", async () => {
    const pool = pagingPool();
    let sequence = 0;
    for (const operator of pool.operators) {
      if (operator.id === OPERATOR_ID) continue;
      sequence += 1;
      operator.id = `20000000-0000-7000-8000-${String(sequence).padStart(12, "0")}`;
    }
    const firstPage = await loadSessionPosture(pool, actor, { team: true });
    const cursor = firstPage.team?.nextCursor;
    expect(cursor).toBeDefined();
    const secondPage = await loadSessionPosture(pool, actor, {
      team: true,
      cursor,
    });
    expect(secondPage.team?.operators).toHaveLength(1);
    expect(teamCalls(pool)[1]?.values?.[0]).toMatch(
      /^20000000-0000-7000-8000-/
    );
  });

  it("returns an encrypted opaque cursor that does not contain the operator ordering UUID", async () => {
    const pool = pagingPool();

    const posture = await loadSessionPosture(pool, actor, { team: true });
    const cursor = posture.team?.nextCursor;
    expect(posture.team?.operators).toHaveLength(SESSION_TEAM_PAGE_LIMIT);
    expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(cursor?.length).toBeLessThanOrEqual(100);
    expect(Buffer.from(cursor!, "base64url").toString("utf8")).not.toContain(
      OPERATOR_ID
    );
    expect(JSON.stringify(posture)).not.toContain(OPERATOR_ID);
    const teamCall = teamCalls(pool)[0];
    expect(teamCall?.values).toEqual([
      null,
      SESSION_TEAM_PAGE_LIMIT + 1,
      OWN_APP_ID,
    ]);
  });

  it("rejects a modified authentication tag and unsupported cursor version", async () => {
    const pool = pagingPool();
    const firstPage = await loadSessionPosture(pool, actor, { team: true });
    const cursor = firstPage.team?.nextCursor;
    expect(cursor).toBeDefined();

    const wrongTag = Buffer.from(cursor!, "base64url");
    wrongTag[wrongTag.length - 1] ^= 1;
    const badVersion = Buffer.from(cursor!, "base64url");
    badVersion[0] = 2;

    await expect(
      loadSessionPosture(pool, actor, {
        team: true,
        cursor: wrongTag.toString("base64url"),
      })
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      loadSessionPosture(pool, actor, {
        team: true,
        cursor: badVersion.toString("base64url"),
      })
    ).rejects.toMatchObject({ status: 400 });
  });

  it("rejects a valid cursor when a different fresh session or operator presents it", async () => {
    const pool = pagingPool([
      activeSession(CURRENT_FINGERPRINT),
      activeSession(ALTERNATE_FINGERPRINT),
    ]);
    const firstPage = await loadSessionPosture(pool, actor, { team: true });
    const cursor = firstPage.team?.nextCursor;
    expect(cursor).toBeDefined();

    await expect(
      loadSessionPosture(
        pool,
        { ...actor, sessionFingerprint: ALTERNATE_FINGERPRINT },
        { team: true, cursor }
      )
    ).rejects.toMatchObject({ status: 400 });

    const otherActor: AdminIdentity = {
      ...actor,
      id: "different-source-user",
      operatorId: OTHER_OPERATOR_ID,
      name: "Another administrator",
      openId: "another-administrator",
      role: "admin",
      sessionFingerprint: OTHER_FINGERPRINT,
    };
    pool.operators.push({
      id: OTHER_OPERATOR_ID,
      name: otherActor.name,
      openId: "another-administrator",
      role: "admin",
      active: true,
    });
    pool.sessions.push(activeSession(OTHER_FINGERPRINT, OTHER_OPERATOR_ID));

    await expect(
      loadSessionPosture(pool, otherActor, { team: true, cursor })
    ).rejects.toMatchObject({ status: 400 });
  });

  it("uses a valid cursor only after current authorization and continues the same ordered seek", async () => {
    const pool = pagingPool();
    const firstPage = await loadSessionPosture(pool, actor, { team: true });
    const cursor = firstPage.team?.nextCursor;
    const sortedOperators = [...pool.operators].sort((left, right) =>
      left.id.localeCompare(right.id)
    );

    const secondPage = await loadSessionPosture(pool, actor, {
      team: true,
      cursor,
    });

    expect(
      secondPage.team?.operators.map(operator => operator.operatorName)
    ).toEqual(
      sortedOperators
        .slice(SESSION_TEAM_PAGE_LIMIT)
        .map(operator => operator.name)
    );
    expect(teamCalls(pool)[1]?.values).toEqual([
      sortedOperators[SESSION_TEAM_PAGE_LIMIT - 1]?.id,
      SESSION_TEAM_PAGE_LIMIT + 1,
      OWN_APP_ID,
    ]);
  });

  it("fails closed when issuing or consuming a team continuation needs the existing JWT signing secret", async () => {
    const cursorPool = pagingPool();
    const firstPage = await loadSessionPosture(cursorPool, actor, {
      team: true,
    });
    const cursor = firstPage.team?.nextCursor;
    expect(cursor).toBeDefined();

    vi.stubEnv("CIRCLES_ADMIN_SESSION_SECRET", "");

    await expect(
      loadSessionPosture(cursorPool, actor, { team: true, cursor })
    ).rejects.toMatchObject({ status: 503 });
    await expect(
      loadSessionPosture(pagingPool(), actor, { team: true })
    ).rejects.toMatchObject({ status: 503 });
  });

  it("rejects a revoked current session before any posture or revocation update", async () => {
    const pool = new MemorySessionPool([
      {
        ...activeSession(CURRENT_FINGERPRINT),
        revokedAt: new Date("2026-01-01"),
      },
      activeSession(SIBLING_FINGERPRINT),
    ]);

    await expect(revokeOtherSessions(pool, actor)).rejects.toMatchObject({
      status: 403,
    });
    expect(
      pool.calls.some(call =>
        call.sql.includes("UPDATE circles_admin.sessions")
      )
    ).toBe(false);
  });

  it("rejects a same-operator foreign-app current fingerprint before any revoke update", async () => {
    const foreignCurrent = activeSession(
      OTHER_FINGERPRINT,
      OPERATOR_ID,
      new Date("2099-01-02T00:00:00.000Z"),
      FOREIGN_APP_ID
    );
    const pool = new MemorySessionPool([
      activeSession(CURRENT_FINGERPRINT),
      activeSession(SIBLING_FINGERPRINT),
      foreignCurrent,
    ]);

    await expect(
      revokeOtherSessions(pool, {
        ...actor,
        sessionFingerprint: OTHER_FINGERPRINT,
      })
    ).rejects.toMatchObject({ status: 403 });
    expect(
      pool.calls.some(call =>
        call.sql.includes("UPDATE circles_admin.sessions")
      )
    ).toBe(false);
    expect(
      pool.sessions.find(session => session.fingerprint === SIBLING_FINGERPRINT)
        ?.revokedAt
    ).toBeNull();
    expect(
      pool.sessions.find(session => session.fingerprint === OTHER_FINGERPRINT)
        ?.revokedAt
    ).toBeNull();
  });

  it("revokes only other active sessions for the mapped operator, preserves current and provider bindings, and records only a count", async () => {
    const expired = activeSession(
      "c".repeat(64),
      OPERATOR_ID,
      new Date("2000-01-01T00:00:00.000Z")
    );
    const revoked = {
      ...activeSession("d".repeat(64)),
      revokedAt: new Date("2026-01-01"),
    };
    const foreignOperator = activeSession("e".repeat(64), OTHER_OPERATOR_ID);
    const foreignAppSibling = activeSession(
      "f".repeat(64),
      OPERATOR_ID,
      new Date("2099-01-02T00:00:00.000Z"),
      FOREIGN_APP_ID
    );
    const pool = new MemorySessionPool([
      activeSession(CURRENT_FINGERPRINT),
      activeSession(SIBLING_FINGERPRINT),
      expired,
      revoked,
      foreignOperator,
      foreignAppSibling,
    ]);

    const result = await revokeOtherSessions(pool, actor);

    expect(result).toEqual({
      revokedSessionCount: 1,
      currentSessionPreserved: true,
    });
    expect(JSON.stringify(result)).not.toContain(CURRENT_FINGERPRINT);
    expect(
      pool.sessions.find(session => session.fingerprint === CURRENT_FINGERPRINT)
        ?.revokedAt
    ).toBeNull();
    expect(
      pool.sessions.find(session => session.fingerprint === SIBLING_FINGERPRINT)
        ?.revokedAt
    ).toBeInstanceOf(Date);
    expect(
      pool.sessions.find(session => session.fingerprint === expired.fingerprint)
        ?.revokedAt
    ).toBeNull();
    expect(
      pool.sessions.find(
        session => session.fingerprint === foreignOperator.fingerprint
      )?.revokedAt
    ).toBeNull();
    expect(
      pool.sessions.find(
        session => session.fingerprint === foreignAppSibling.fingerprint
      )?.revokedAt
    ).toBeNull();
    expect(pool.providerBindings.get(SIBLING_FINGERPRINT)).toBe(
      "provider-binding-retained"
    );
    expect(pool.audits).toEqual([
      expect.objectContaining({
        actorOperatorId: OPERATOR_ID,
        actorRole: "owner",
        action: "session.revoke-others",
        targetKind: "operator",
        targetId: OPERATOR_ID,
        note: "Revoked 1 other active durable session(s); current session preserved.",
      }),
    ]);
    const update = pool.calls.find(call =>
      call.sql.includes("UPDATE circles_admin.sessions")
    );
    expect(update?.values).toEqual([
      OPERATOR_ID,
      CURRENT_FINGERPRINT,
      OWN_APP_ID,
    ]);
    expect(update?.values).not.toContain(actor.id);
    expect(update?.sql).toContain("fingerprint <> $2");
    expect(update?.sql).toContain("app_id = $3");
    expect(sessionSql(pool)).not.toContain("created_at");
    expect(pool.calls.map(call => call.sql).join("\n")).not.toContain(
      "supabase_sessions"
    );
  });

  it("rolls back the session update when the immutable audit outcome cannot be appended", async () => {
    const pool = new MemorySessionPool();
    pool.failAudit = true;

    await expect(revokeOtherSessions(pool, actor)).rejects.toThrow(
      "Synthetic append-only audit failure"
    );
    expect(
      pool.sessions.find(session => session.fingerprint === CURRENT_FINGERPRINT)
        ?.revokedAt
    ).toBeNull();
    expect(
      pool.sessions.find(session => session.fingerprint === SIBLING_FINGERPRINT)
        ?.revokedAt
    ).toBeNull();
    expect(pool.audits).toEqual([]);
    expect(pool.calls.map(call => call.sql)).toContain("ROLLBACK");
  });

  it("has no caller-supplied target or operator identity in the revocation contract", () => {
    expect(revokeOtherSessions).toHaveLength(2);
    expect(isEmptySessionRevocationRequest({})).toBe(true);
    expect(
      isEmptySessionRevocationRequest({ operatorId: OTHER_OPERATOR_ID })
    ).toBe(false);
    expect(isEmptySessionRevocationRequest({ target: "another-session" })).toBe(
      false
    );
  });
});
