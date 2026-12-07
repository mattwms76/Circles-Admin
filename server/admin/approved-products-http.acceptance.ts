// Author: Grok
import { readFileSync, writeFileSync } from "node:fs";
import express from "express";
import { Pool } from "pg";
import { expect, it, vi } from "vitest";
import type { AdminIdentity } from "./types";

// Harness-only seams: SDK authentication, pool acquisition and provider TOTP
// issuance. Every returned pool is real local PostgreSQL; no query results mocked.
const seam = vi.hoisted(() => ({
  authenticate: vi.fn(),
  verify: vi.fn(),
  pool: vi.fn(),
}));
vi.mock("../_core/sdk", () => ({
  AdminAuthenticationError: class AdminAuthenticationError extends Error {},
  sdk: { authenticateAdminRequest: seam.authenticate },
}));
vi.mock("../db", () => ({
  getAdminPool: seam.pool,
  adminDatabaseStatus: () => ({ configured: true, message: "owned fixture" }),
  AdminDatabaseUnavailableError: class AdminDatabaseUnavailableError extends Error {},
}));
vi.mock("./supabase-auth", () => ({
  verifySupabaseStepUpToken: seam.verify,
  SupabaseAdminAuthenticationError: class SupabaseAdminAuthenticationError extends Error {},
  getSupabaseBrowserConfiguration: () => ({
    enabled: false,
    url: null,
    publishableKey: null,
    requireMfa: true,
  }),
  exchangeSupabaseAccessToken: vi.fn(),
  verifySupabaseBearerOnly: vi.fn(),
}));
import { registerAdminRoutes } from "./routes";
import { registerRequestBodyMiddleware } from "../_core/request-body";
import { inspectSourceParityStatus } from "./parity-service";
import {
  nativeCapabilityIssues,
  reportThresholdAuthorityCapabilityIssues,
} from "./parity-capabilities";
import { readReportReviewThresholdReadiness } from "./report-review-threshold";
import { checkReviewHandoffStorage } from "./review-handoffs";

const APP = "approved-http-fixture-app";
const OP = "00000000-0000-4000-8000-000000000001";
const OP2 = "00000000-0000-4000-8000-000000000002";
const OP3 = "00000000-0000-4000-8000-000000000003";
const AUTH = "00000000-0000-4000-8000-000000000101";
const AUTH2 = "00000000-0000-4000-8000-000000000102";
const AUTH3 = "00000000-0000-4000-8000-000000000103";
const PROVIDER = "00000000-0000-4000-8000-000000000201";
const PROVIDER2 = "00000000-0000-4000-8000-000000000202";
const PROVIDER3 = "00000000-0000-4000-8000-000000000203";
const FP = "a".repeat(64),
  FP2 = "b".repeat(64),
  FP3 = "c".repeat(64);
const actors: Record<string, AdminIdentity> = {
  primary: {
    id: "1",
    operatorId: OP,
    name: "Synthetic Admin",
    email: "one@example.invalid",
    role: "admin",
    openId: "approved-actor",
    isPlatformAdmin: true,
    sessionFingerprint: FP,
    expiresAt: new Date(Date.now() + 3_600_000),
  },
  reviewer: {
    id: "4",
    operatorId: OP2,
    name: "Synthetic Reviewer",
    email: "two@example.invalid",
    role: "moderator",
    openId: "approved-reviewer",
    isPlatformAdmin: false,
    sessionFingerprint: FP2,
    expiresAt: new Date(Date.now() + 3_600_000),
  },
  other: {
    id: "5",
    operatorId: OP3,
    name: "Synthetic Other Admin",
    email: "three@example.invalid",
    role: "admin",
    openId: "approved-other",
    isPlatformAdmin: true,
    sessionFingerprint: FP3,
    expiresAt: new Date(Date.now() + 3_600_000),
  },
};
const seedSettings = {
  appName: "Circles",
  supportEmail: "support@example.test",
  description: "Synthetic approved HTTP fixture",
  registrationsOpen: true,
  circleCreationEnabled: true,
  liveStreamingEnabled: true,
  maintenanceMode: false,
  maxUploadMb: 20,
  reportThreshold: 3,
};
type CheckResult = { label: string; passed: boolean; error?: string };

it("executes approved products through actual Express/routes/services and owned PG17", async () => {
  const postApp = process.env.CIRCLES_APPROVED_HTTP_PHASE === "post-app";
  const socket = process.env.CIRCLES_APPROVED_HTTP_SOCKET;
  const output = process.env.CIRCLES_APPROVED_HTTP_OUTPUT;
  if (
    !socket?.startsWith("/tmp/circles-schema-b22-central.") ||
    !output?.startsWith("/home/ubuntu/circles-approved-products/parent-http/")
  )
    throw new Error("Owned approved HTTP fixture required");
  if (
    readFileSync(`${socket}/.schema-owned`, "utf8").trim() !==
    process.env.CIRCLES_APPROVED_HTTP_OWNER_PID
  )
    throw new Error("Owned marker mismatch");
  const pidFields = readFileSync(`${socket}/data/postmaster.pid`, "utf8").split(
    "\n"
  );
  if (!/^\d+$/.test(pidFields[0]) || pidFields[1] !== `${socket}/data`)
    throw new Error("Owned PID/data mismatch");
  const options = {
    host: socket,
    port: 55561,
    database: "postgres",
    connectionTimeoutMillis: 5000,
    statement_timeout: 8000,
    idle_in_transaction_session_timeout: 12000,
    max: 3,
  };
  const owner = new Pool({ ...options, user: "postgres" });
  const runtime = new Pool({ ...options, user: "circles_admin_runtime" });
  const auth = new Pool({ ...options, user: "supabase_admin", max: 1 });
  const inspector = new Pool({ ...options, user: "fixture_superuser", max: 1 });
  const consumer = new Pool({ ...options, user: "postgres", max: 1 });
  const checks: CheckResult[] = [];
  let current = "primary",
    origin = "";
  let server: ReturnType<express.Express["listen"]> | undefined;
  let sequence = postApp ? 2000 : 1000,
    httpRequests = 0;
  let listenerInstances = 0;
  const requestId = () =>
    `00000000-0000-4000-8000-${String(++sequence).padStart(12, "0")}`;
  const close = async () => {
    if (server) {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server!.close(error => (error ? reject(error) : resolve()))
      );
      server = undefined;
    }
  };
  const start = async () => {
    await close();
    const app = express();
    registerRequestBodyMiddleware(app);
    registerAdminRoutes(app);
    server = await new Promise<NonNullable<typeof server>>(resolve => {
      const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
    });
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Owned listener missing");
    origin = `http://127.0.0.1:${address.port}`;
    listenerInstances++;
  };
  // Each independent check group gets a fresh real route/listener instance. The
  // actual route's 30/minute limiter is not mocked or configured away.
  const check = async (
    label: string,
    work: () => Promise<void>,
    critical = false
  ) => {
    await start();
    current = "primary";
    try {
      await work();
      checks.push({ label, passed: true });
      console.log(`PASS ${label}`);
    } catch (error) {
      checks.push({
        label,
        passed: false,
        error: error instanceof Error ? error.message : String(error),
      });
      console.log(`FAIL ${label}`);
      if (critical) throw error;
    }
  };
  const post = async (
    path: string,
    body: object,
    id = requestId(),
    extra: Record<string, string> = {}
  ) => {
    httpRequests++;
    const response = await fetch(`${origin}${path}`, {
      method: "POST",
      signal: AbortSignal.timeout(15000),
      headers: {
        "content-type": "application/json",
        origin: "https://admin.fixture.invalid",
        "x-circles-admin": "1",
        "x-fixture-auth": "owned",
        "x-admin-step-up": "synthetic-presented-totp",
        "x-request-id": id,
        ...extra,
      },
      body: JSON.stringify(body),
    });
    expect(response.headers.get("cache-control")).toContain("no-store");
    const bodyResult = await response.json();
    return { status: response.status, body: bodyResult, request: id };
  };
  const native = (body: object, id?: string, extra?: Record<string, string>) =>
    post("/api/admin/native-action", body, id, extra);
  const settings = (
    value: object,
    id?: string,
    extra?: Record<string, string>
  ) =>
    post(
      "/api/admin/action",
      {
        action: {
          type: "settings.update",
          value,
          note: "Approved synthetic threshold edit",
        },
      },
      id,
      extra
    );
  const get = async (path: string, extra: Record<string, string> = {}) => {
    httpRequests++;
    const response = await fetch(`${origin}${path}`, {
      headers: { "x-fixture-auth": "owned", ...extra },
      signal: AbortSignal.timeout(15000),
    });
    expect(response.headers.get("cache-control")).toContain("no-store");
    return { status: response.status, body: await response.json() };
  };
  const resetSettings = () =>
    owner.query(
      "UPDATE circles_admin.settings SET value=$1::jsonb WHERE singleton=true",
      [JSON.stringify(seedSettings)]
    );
  const badge = (value: boolean, userId = "2") => ({
    type: "user.verification",
    userId,
    value,
    note: "Operator approved public badge",
  });
  const pause = (value: boolean, circleId = "10") => ({
    type: "circle.pause",
    circleId,
    value,
    note: "Operator approved circle pause",
  });
  const handoff = (
    caseId: string,
    action = "claim",
    assigneeOperatorId?: string,
    id?: string
  ) =>
    post(
      "/api/admin/review-handoffs",
      {
        circleId: "10",
        caseId,
        action,
        ...(assigneeOperatorId ? { assigneeOperatorId } : {}),
      },
      id
    );
  const appRole = async (
    work: (client: import("pg").PoolClient) => Promise<void>
  ) => {
    const client = await consumer.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
      await client.query("SET LOCAL ROLE circles_app_runtime");
      await work(client);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  };
  let grantReceipt = "",
    revokeReceipt = "",
    pauseReceipt = "",
    unpauseReceipt = "";
  let poolCleanup = false;
  try {
    const facts = await inspector.query(
      "SELECT current_setting('data_directory') AS data,current_setting('listen_addresses') AS listen,current_setting('server_version') AS version LIMIT 1"
    );
    expect(facts.rows[0]).toEqual({
      data: `${socket}/data`,
      listen: "",
      version: "17.11",
    });
    const creator = await owner.query(
      "SELECT current_user AS name,rolsuper,rolcreaterole,rolbypassrls FROM pg_catalog.pg_roles WHERE rolname=current_user LIMIT 1"
    );
    expect(creator.rows[0]).toEqual({
      name: "postgres",
      rolsuper: false,
      rolcreaterole: true,
      rolbypassrls: true,
    });
    vi.stubEnv("CIRCLES_ADMIN_APP_ID", APP);
    vi.stubEnv(
      "CIRCLES_ADMIN_FRONTEND_ORIGIN",
      "https://admin.fixture.invalid"
    );
    for (const name of [
      "CIRCLES_ADMIN_FEATURE_SETTINGS_ENABLED",
      "CIRCLES_ADMIN_FEATURE_SETTINGS_REVIEWED_RECEIPT_JSON",
      "CIRCLES_ADMIN_FEATURE_SETTINGS_VERIFIED_SOURCE_MANIFEST_SHA256",
      "CIRCLES_ADMIN_FEATURE_SETTINGS_VERIFIED_CONSUMER_ARTIFACT_SHA256",
      "CIRCLES_ADMIN_FEATURE_SETTINGS_VERIFIED_DEPLOYMENT_ID",
    ])
      vi.stubEnv(name, "");
    seam.pool.mockReturnValue(runtime);
    seam.authenticate.mockImplementation(async req => {
      if (req.get("x-fixture-auth") !== "owned")
        throw new Error("Fixture auth absent");
      return actors[current];
    });
    seam.verify.mockImplementation(async token => {
      if (token !== "synthetic-presented-totp")
        throw new Error("Fixture TOTP refusal");
      const pair =
        current === "reviewer"
          ? [AUTH2, PROVIDER2]
          : current === "other"
            ? [AUTH3, PROVIDER3]
            : [AUTH, PROVIDER];
      return {
        authUserId: pair[0],
        providerSessionId: pair[1],
        tokenExpiresAt: new Date(Date.now() + 3_600_000),
      };
    });
    if (postApp) {
      await check(
        "actual post-app Admin restore refuses author_deleted hold, denied replay never resurrects or rewrites evidence/clock",
        async () => {
          const source = await inspectSourceParityStatus(
            runtime,
            actors.primary
          );
          expect(source.ready).toBe(true);
          expect(source.sourceWritesReady).toBe(true);
          expect(await nativeCapabilityIssues(runtime)).toEqual([]);
          const authority = (
            await owner.query(
              `SELECT o.role AS operator_role,u.id AS source_id,u.role::text AS source_role,circles_admin.supabase_session_allowed($2::text) AS provider_allowed FROM circles_admin.operators o JOIN circles_app.users u ON u."openId"=o.open_id WHERE o.id=$1::uuid LIMIT 1`,
              [OP, FP]
            )
          ).rows[0];
          expect(authority).toEqual({
            operator_role: "admin",
            source_id: 1,
            source_role: "admin",
            provider_allowed: true,
          });
          const before = (
            await owner.query(
              `SELECT source,"createdAt","purgeAfter","purgedAt" FROM circles_app."contentTakedowns" WHERE "targetType"='post' AND "targetId"=103 LIMIT 1`
            )
          ).rows[0];
          expect(before).toMatchObject({
            source: "author_deleted",
            purgedAt: null,
          });
          const postBefore = (
            await owner.query(
              `SELECT id,"authorId","createdAt",text FROM circles_app.posts WHERE id=103 LIMIT 1`
            )
          ).rows[0];
          expect(postBefore).toMatchObject({ id: 103, authorId: 2 });
          const action = {
            type: "post.restore",
            id: "103",
            note: "Refuse restoration of actual author deletion",
          };
          const refusal = await native(action);
          expect(refusal.status).toBe(403);
          expect((await native(action, refusal.request)).status).toBe(403);
          expect(
            (
              await owner.query(
                `SELECT source,"createdAt","purgeAfter","purgedAt" FROM circles_app."contentTakedowns" WHERE "targetType"='post' AND "targetId"=103 LIMIT 1`
              )
            ).rows[0]
          ).toEqual(before);
          expect(
            (
              await owner.query(
                `SELECT id,"authorId","createdAt",text FROM circles_app.posts WHERE id=103 LIMIT 1`
              )
            ).rows[0]
          ).toEqual(postBefore);
          expect(
            (
              await owner.query(
                "SELECT count(*)::int AS n FROM circles_admin.audit WHERE request_id=$1 LIMIT 1",
                [refusal.request]
              )
            ).rows[0].n
          ).toBe(0);
          expect(
            (
              await owner.query(
                "SELECT count(*)::int AS n FROM circles_app.posts WHERE id=106 LIMIT 1"
              )
            ).rows[0].n
          ).toBe(0);
        },
        true
      );
      return;
    }
    await owner.query(
      `INSERT INTO circles_app.users(id,"openId",name,role) VALUES (1,'approved-actor','Synthetic Admin','admin'),(2,'approved-author','Synthetic Author','user'),(3,'approved-reporter','Synthetic Reporter','user'),(4,'approved-reviewer','Synthetic Reviewer','user'),(5,'approved-other','Synthetic Other Admin','admin'),(6,'approved-reporter-two','Synthetic Reporter Two','user')`
    );
    await owner.query(
      `INSERT INTO circles_app."userAgeRecords"("userId","dateOfBirth",status,"verificationMethod","verificationStatus") SELECT n,'2000-01-01','accepted','fixture','verified' FROM generate_series(1,6)n`
    );
    for (const [key, authId, provider] of [
      ["primary", AUTH, PROVIDER],
      ["reviewer", AUTH2, PROVIDER2],
      ["other", AUTH3, PROVIDER3],
    ]) {
      const a = actors[key];
      await owner.query(
        "INSERT INTO circles_admin.operators(id,name,email,open_id,role) VALUES ($1,$2,$3,$4,$5)",
        [a.operatorId, a.name, a.email, a.openId, a.role]
      );
      await owner.query(
        "INSERT INTO circles_admin.sessions(fingerprint,operator_id,app_id,expires_at,auth_provider) VALUES ($1,$2,$3,now()+interval '1 hour','supabase')",
        [a.sessionFingerprint, a.operatorId, APP]
      );
      await auth.query("INSERT INTO auth.users(id) VALUES ($1)", [authId]);
      await auth.query(
        "INSERT INTO auth.sessions(id,user_id,aal,not_after) VALUES ($1,$2,'aal2',now()+interval '1 hour')",
        [provider, authId]
      );
      await owner.query(
        "INSERT INTO circles_admin.auth_subjects(auth_user_id,operator_id) VALUES ($1,$2)",
        [authId, a.operatorId]
      );
      await owner.query(
        "INSERT INTO circles_admin.supabase_sessions(fingerprint,auth_user_id,provider_session_id,token_expires_at) VALUES ($1,$2,$3,now()+interval '1 hour')",
        [a.sessionFingerprint, authId, provider]
      );
    }
    await owner.query(
      `INSERT INTO circles_app.circles(id,"ownerId",name,description,category,space) VALUES (10,1,'Approved circle','Synthetic authorized circle','test','adult'),(11,5,'Other circle','Synthetic unrelated circle','test','adult')`
    );
    await owner.query(
      `INSERT INTO circles_app.memberships("circleId","userId",role) VALUES (10,1,'owner'),(10,2,'member'),(10,3,'member'),(10,4,'moderator'),(10,5,'moderator'),(10,6,'member'),(11,5,'owner')`
    );
    await owner.query(
      `INSERT INTO circles_app.posts(id,"authorId","circleId",text,space) SELECT n,2,10,'private synthetic content','adult' FROM generate_series(100,105)n`
    );
    await owner.query(
      `INSERT INTO circles_app.posts(id,"authorId",text,space) VALUES (110,2,'global synthetic post','adult')`
    );
    await owner.query(
      `INSERT INTO circles_app."moderationCases"(id,"circleId","postId","sourcePostId","subjectUserId",status,"reportCount") SELECT n,10,n-100,n-100,2,CASE WHEN n=201 THEN 'kept' ELSE 'open' END,99 FROM generate_series(200,205)n`
    );
    await owner.query(
      `INSERT INTO circles_app.reports("postId","reporterId",reason) VALUES (100,3,'review one'),(100,6,'review two'),(101,3,'final one'),(101,6,'final two')`
    );
    await resetSettings();

    await check(
      "fresh exact approved whole source, sealed capabilities, independent threshold and assignment readiness",
      async () => {
        const source = await inspectSourceParityStatus(runtime, actors.primary);
        if (!source.ready || !source.sourceWritesReady)
          console.log("SAFE source issues", source.issues);
        expect(source.tableCount).toBe(49);
        expect(source.ready).toBe(true);
        expect(source.sourceWritesReady).toBe(true);
        const issues = await nativeCapabilityIssues(runtime);
        if (issues.length) console.log("SAFE native issues", issues);
        expect(issues).toEqual([]);
        expect(await reportThresholdAuthorityCapabilityIssues(runtime)).toEqual(
          []
        );
        expect(await readReportReviewThresholdReadiness(runtime)).toMatchObject(
          { ready: true, threshold: 3 }
        );
        expect(await checkReviewHandoffStorage(runtime)).toBe(true);
        const ready = await get("/api/admin/readiness");
        expect(ready.status).toBe(200);
      },
      true
    );

    await check(
      "G07 independent integer 1..100 threshold-only edits atomic/audited without any G06 receipt",
      async () => {
        await resetSettings();
        for (const value of [1, 100, 2]) {
          const saved = await settings({
            ...seedSettings,
            reportThreshold: value,
          });
          expect(saved.status).toBe(201);
          const state = await owner.query(
            "SELECT value->'reportThreshold' AS threshold,(SELECT count(*)::int FROM circles_admin.audit WHERE request_id=$1) AS receipts,(SELECT request_metadata->'reportThresholdChanged' FROM circles_admin.audit WHERE request_id=$1 LIMIT 1) AS changed FROM circles_admin.settings WHERE singleton=true LIMIT 1",
            [saved.request]
          );
          expect(state.rows[0]).toEqual({
            threshold: value,
            receipts: 1,
            changed: true,
          });
          expect(
            (
              await settings(
                { ...seedSettings, reportThreshold: value },
                saved.request
              )
            ).status
          ).toBe(200);
        }
        for (const value of [0, 101, 1.5, "2", null])
          expect(
            (await settings({ ...seedSettings, reportThreshold: value })).status
          ).toBe(400);
        // G06 feature change is independently denied; G07 has not enabled it.
        expect(
          (
            await settings({
              ...seedSettings,
              reportThreshold: 2,
              registrationsOpen: false,
            })
          ).status
        ).toBe(409);
        await expect(
          owner.query(
            "UPDATE circles_admin.settings SET value=jsonb_set(value,'{reportThreshold}','2.5'::jsonb) WHERE singleton=true"
          )
        ).rejects.toMatchObject({ code: "22P02" });
      }
    );
    await check(
      "G07 fresh step-up and current source-role denial including matching thresholdChanged receipt",
      async () => {
        await resetSettings();
        await owner.query(
          "DELETE FROM circles_admin.step_up_windows WHERE operator_id=$1",
          [OP]
        );
        expect(
          (
            await settings({ ...seedSettings, reportThreshold: 4 }, undefined, {
              "x-admin-step-up": "",
            })
          ).status
        ).toBe(401);
        expect(
          (
            await settings({ ...seedSettings, reportThreshold: 4 }, undefined, {
              "x-admin-step-up": "refused-fixture-token",
            })
          ).status
        ).toBe(401);
        const saved = await settings({ ...seedSettings, reportThreshold: 4 });
        expect(saved.status).toBe(201);
        await owner.query(
          "UPDATE circles_app.users SET role='user' WHERE id=1"
        );
        try {
          expect(
            (await settings({ ...seedSettings, reportThreshold: 5 })).status
          ).toBe(403);
          expect(
            (
              await settings(
                { ...seedSettings, reportThreshold: 4 },
                saved.request
              )
            ).status
          ).toBe(403);
        } finally {
          await owner.query(
            "UPDATE circles_app.users SET role='admin' WHERE id=1"
          );
        }
        expect(
          (
            await settings(
              { ...seedSettings, reportThreshold: 4 },
              saved.request
            )
          ).status
        ).toBe(200);
        await owner.query(
          "DELETE FROM circles_admin.step_up_windows WHERE operator_id=$1",
          [OP]
        );
        expect(
          (
            await settings(
              { ...seedSettings, reportThreshold: 4 },
              saved.request,
              { "x-admin-step-up": "" }
            )
          ).status
        ).toBe(401);
      }
    );
    await check(
      "G07 actual Admin scoped queue current unique counts, re-report uniqueness and final case never reopens",
      async () => {
        await settings({ ...seedSettings, reportThreshold: 2 });
        const load = async () => {
          const r = await get(
            "/api/admin/data?table=moderationCases&scope=10&limit=20"
          );
          expect(r.status).toBe(200);
          return r.body.rows as Array<Record<string, unknown>>;
        };
        let rows = await load();
        const open = rows.find(r => r.id === 200),
          final = rows.find(r => r.id === 201);
        expect(open).toMatchObject({
          reportCount: 99,
          currentOpenReportCount: 2,
          reviewRequired: true,
          reviewThreshold: 2,
        });
        expect(final).toMatchObject({ status: "kept", reviewRequired: false });
        await owner.query(
          `INSERT INTO circles_app.reports("postId","reporterId",reason) VALUES (100,3,'same reporter changed reason') ON CONFLICT ("postId","reporterId") DO UPDATE SET reason=EXCLUDED.reason`
        );
        rows = await load();
        expect(rows.find(r => r.id === 200)?.currentOpenReportCount).toBe(2);
        await owner.query(
          `DELETE FROM circles_app.reports WHERE "postId"=100 AND "reporterId"=6`
        );
        rows = await load();
        expect(rows.find(r => r.id === 200)).toMatchObject({
          reportCount: 99,
          currentOpenReportCount: 1,
          reviewRequired: false,
        });
        await settings({ ...seedSettings, reportThreshold: 1 });
        rows = await load();
        expect(rows.find(r => r.id === 201)).toMatchObject({
          status: "kept",
          reviewRequired: false,
        });
        const untouched = await owner.query(
          `SELECT (SELECT count(*)::int FROM circles_app."contentTakedowns") AS takedowns,(SELECT count(*)::int FROM circles_app."accountSuspensions") AS suspensions,(SELECT count(*)::int FROM circles_app."moderationActions") AS actions LIMIT 1`
        );
        expect(untouched.rows[0]).toEqual({
          takedowns: 0,
          suspensions: 0,
          actions: 0,
        });
      }
    );
    await check(
      "G07 exact threshold reader ACL and actual body drift reject edits and clear advisory availability",
      async () => {
        const signature =
          "circles_admin.read_mobile_report_review_threshold_v1()";
        await inspector.query(
          `GRANT EXECUTE ON FUNCTION ${signature} TO authenticated`
        );
        try {
          expect(
            (await readReportReviewThresholdReadiness(runtime)).ready
          ).toBe(false);
          expect(
            (await settings({ ...seedSettings, reportThreshold: 2 })).status
          ).toBe(409);
        } finally {
          await inspector.query(
            `REVOKE EXECUTE ON FUNCTION ${signature} FROM authenticated`
          );
        }
        const def = (
          await inspector.query(
            "SELECT pg_get_functiondef('circles_admin.read_mobile_report_review_threshold_v1()'::regprocedure) AS definition LIMIT 1"
          )
        ).rows[0].definition as string;
        await inspector.query(
          def.replace("DECLARE", "DECLARE\n-- owned fixture body drift")
        );
        try {
          expect(
            (await readReportReviewThresholdReadiness(runtime)).ready
          ).toBe(false);
          expect(
            (await settings({ ...seedSettings, reportThreshold: 2 })).status
          ).toBe(409);
        } finally {
          await inspector.query(def);
        }
        expect((await readReportReviewThresholdReadiness(runtime)).ready).toBe(
          true
        );
      }
    );

    await check(
      "G13 desired badge grant/revoke, late receipt acknowledges without state reapplication",
      async () => {
        const original = await owner.query(
          `SELECT role,"openId","updatedAt" FROM circles_app.users WHERE id=2 LIMIT 1`
        );
        const grant = await native(badge(true));
        expect(grant.status).toBe(201);
        grantReceipt = grant.request;
        expect((await native(badge(true), grant.request)).status).toBe(200);
        const revoke = await native(badge(false));
        expect(revoke.status).toBe(201);
        revokeReceipt = revoke.request;
        expect((await native(badge(true), grant.request)).status).toBe(200);
        expect(
          (
            await owner.query(
              `SELECT "operatorVerified" AS badge FROM circles_app.users WHERE id=2 LIMIT 1`
            )
          ).rows[0].badge
        ).toBe(false);
        expect(
          (
            await owner.query(
              `SELECT role,"openId","updatedAt" FROM circles_app.users WHERE id=2 LIMIT 1`
            )
          ).rows
        ).toEqual(original.rows);
        const audit = await owner.query(
          "SELECT request_metadata FROM circles_admin.audit WHERE request_id=$1 LIMIT 1",
          [grant.request]
        );
        expect(audit.rows[0].request_metadata.metadata.meaning).toBe(
          "operator-approved-not-identity-verification"
        );
      }
    );
    await check(
      "G13 no self true/false even actual matching replay after fresh source mapping becomes target",
      async () => {
        expect((await native(badge(true, "1"))).status).toBe(403);
        expect((await native(badge(false, "1"))).status).toBe(403);
        // Move the current source mapping in this synthetic fixture so successful
        // actual receipts now target the current actor. No invented receipt inserted.
        await owner.query(
          `UPDATE circles_app.users SET "openId"='approved-retired' WHERE id=1; UPDATE circles_app.users SET "openId"='approved-actor',role='admin' WHERE id=2`
        );
        try {
          expect((await native(badge(true), grantReceipt)).status).toBe(403);
          expect((await native(badge(false), revokeReceipt)).status).toBe(403);
        } finally {
          await owner.query(
            `UPDATE circles_app.users SET "openId"='approved-author',role='user' WHERE id=2; UPDATE circles_app.users SET "openId"='approved-actor' WHERE id=1`
          );
        }
      }
    );
    await check(
      "G13 moderator/source demotion/fresh-step-up and direct consumer flags denied",
      async () => {
        current = "reviewer";
        expect((await native(badge(true))).status).toBe(403);
        current = "primary";
        expect(
          (await native(badge(true), undefined, { "x-admin-step-up": "" }))
            .status
        ).toBe(401);
        await owner.query(
          "UPDATE circles_app.users SET role='user' WHERE id=1"
        );
        try {
          expect((await native(badge(true))).status).toBe(403);
          expect((await native(badge(true), grantReceipt)).status).toBe(403);
        } finally {
          await owner.query(
            "UPDATE circles_app.users SET role='admin' WHERE id=1"
          );
        }
        await appRole(async client => {
          await expect(
            client.query(
              `UPDATE circles_app.users SET "operatorVerified"=true WHERE id=2`
            )
          ).rejects.toMatchObject({ code: "42501" });
        });
        await appRole(async client => {
          await expect(
            client.query(
              `INSERT INTO circles_app.users("openId","operatorVerified") VALUES ('forbidden-direct',true)`
            )
          ).rejects.toMatchObject({ code: "42501" });
        });
        await expect(
          runtime.query(
            `UPDATE circles_app.users SET "operatorVerified"=true WHERE id=2`
          )
        ).rejects.toMatchObject({ code: "42501" });
      }
    );
    await check(
      "G13 full seven-context receipt scope and payload/record collision rejection",
      async () => {
        const receipt = await owner.query(
          "SELECT actor_operator_id::text,request_id::text,action,target_kind,target_id,request_digest,note FROM circles_admin.audit WHERE actor_operator_id=$1 AND request_id=$2 LIMIT 1",
          [OP, grantReceipt]
        );
        expect(receipt.rows[0]).toMatchObject({
          actor_operator_id: OP,
          request_id: grantReceipt,
          action: "user.verification",
          target_kind: "user",
          target_id: "2",
          note: badge(true).note,
        });
        expect(receipt.rows[0].request_digest).toMatch(/^[a-f0-9]{64}$/);
        for (const body of [
          { ...badge(true), userId: "3" },
          { ...badge(true), value: false },
          { ...badge(true), note: "Different approved badge note" },
          pause(true),
        ])
          expect((await native(body, grantReceipt)).status).toBe(409);
        // Actual receipts are immutable even to their nonsuper schema owner.
        // Preserve this protection, rather than disable triggers or invent receipts.
        await expect(
          owner.query(
            "UPDATE circles_admin.audit SET note='Changed stored note' WHERE actor_operator_id=$1 AND request_id=$2",
            [OP, grantReceipt]
          )
        ).rejects.toMatchObject({
          code: "P0001",
          message: "circles_admin.audit is immutable",
        });
        // Actor and request keys are independent, not somebody else's replay.
        current = "other";
        const separate = await native(badge(true), grantReceipt);
        // Source audit request IDs are globally bound, so another actor cannot
        // acknowledge or replace this receipt under the existing source key.
        expect(separate.status).toBe(409);
        current = "primary";
        const separateRequest = await native(badge(true));
        expect(separateRequest.status).toBe(201);
        expect(separateRequest.body.idempotent).toBe(false);
        expect(
          (
            await owner.query(
              "SELECT count(*)::int AS receipts FROM circles_admin.audit WHERE request_id=$1 LIMIT 1",
              [grantReceipt]
            )
          ).rows[0].receipts
        ).toBe(1);
      }
    );

    await check(
      "G14 pause ends actual circle source streams and clears leases/signals; global source unaffected",
      async () => {
        await owner.query(
          `INSERT INTO circles_app.streams(id,"hostId",title,"circleId",status,"readyAt") VALUES (300,2,'Circle source stream',10,'live',now()),(301,5,'Global source stream',NULL,'live',now()); INSERT INTO circles_app."activeHostLeases"("hostId","streamId","lastHeartbeatAt") VALUES (2,300,now()),(5,301,now()); INSERT INTO circles_app."liveSignals"("streamId","fromId","toId",kind,payload) VALUES (300,2,3,'offer','{}'),(301,5,3,'offer','{}')`
        );
        const result = await native(pause(true));
        expect(result.status).toBe(201);
        pauseReceipt = result.request;
        const state = await owner.query(
          `SELECT (SELECT paused FROM circles_app.circles WHERE id=10) AS paused,(SELECT status::text FROM circles_app.streams WHERE id=300) AS circle_status,(SELECT "endedAt" IS NOT NULL FROM circles_app.streams WHERE id=300) AS ended,(SELECT "streamId" FROM circles_app."activeHostLeases" WHERE "hostId"=2) AS lease,(SELECT count(*)::int FROM circles_app."liveSignals" WHERE "streamId"=300) AS signals,(SELECT status::text FROM circles_app.streams WHERE id=301) AS global_status LIMIT 1`
        );
        expect(state.rows[0]).toEqual({
          paused: true,
          circle_status: "ended",
          ended: true,
          lease: null,
          signals: 0,
          global_status: "live",
        });
        const audit = await owner.query(
          "SELECT request_metadata FROM circles_admin.audit WHERE request_id=$1 LIMIT 1",
          [result.request]
        );
        expect(audit.rows[0].request_metadata.metadata.endedStreamIds).toEqual([
          300,
        ]);
        expect(
          audit.rows[0].request_metadata.metadata.externalTermination
        ).toBe("post-commit-eventual");
      }
    );
    await check(
      "G14 unpause never resurrects source streams; late pause/unpause receipts never reapply",
      async () => {
        const result = await native(pause(false));
        expect(result.status).toBe(201);
        unpauseReceipt = result.request;
        expect((await native(pause(true), pauseReceipt)).status).toBe(200);
        expect(
          (
            await owner.query(
              "SELECT paused FROM circles_app.circles WHERE id=10 LIMIT 1"
            )
          ).rows[0].paused
        ).toBe(false);
        expect(
          (
            await owner.query(
              "SELECT status::text FROM circles_app.streams WHERE id=300 LIMIT 1"
            )
          ).rows[0].status
        ).toBe("ended");
        expect((await native(pause(true))).status).toBe(201);
        expect((await native(pause(false), unpauseReceipt)).status).toBe(200);
        expect(
          (
            await owner.query(
              "SELECT paused FROM circles_app.circles WHERE id=10 LIMIT 1"
            )
          ).rows[0].paused
        ).toBe(true);
      }
    );
    await check(
      "G14 current source role/moderator/fresh-step-up/consumer pause denials and authorized reads preserved",
      async () => {
        current = "reviewer";
        expect((await native(pause(false))).status).toBe(403);
        const page = await get(
          "/api/admin/data?table=moderationCases&scope=10&limit=20"
        );
        expect(page.status).toBe(200);
        current = "primary";
        expect(
          (await native(pause(false), undefined, { "x-admin-step-up": "" }))
            .status
        ).toBe(401);
        await owner.query(
          "UPDATE circles_app.users SET role='user' WHERE id=1"
        );
        try {
          expect((await native(pause(false))).status).toBe(403);
          expect((await native(pause(true), pauseReceipt)).status).toBe(403);
        } finally {
          await owner.query(
            "UPDATE circles_app.users SET role='admin' WHERE id=1"
          );
        }
        await appRole(async client => {
          expect(
            (
              await client.query(
                "SELECT paused FROM circles_app.circles WHERE id=10 LIMIT 1"
              )
            ).rows[0].paused
          ).toBe(true);
        });
        await appRole(async client => {
          await expect(
            client.query(
              "UPDATE circles_app.circles SET paused=false WHERE id=10"
            )
          ).rejects.toMatchObject({ code: "42501" });
        });
        await appRole(async client => {
          await expect(
            client.query(
              `INSERT INTO circles_app.circles("ownerId",name,description,category,space,paused) VALUES (1,'Forbidden','Fixture','test','adult',false)`
            )
          ).rejects.toMatchObject({ code: "42501" });
        });
      }
    );

    await check(
      "G12 explicit assigned origin survives all assignee provider session loss and remains unavailable to claimant",
      async () => {
        const result = await handoff("202", "assign", OP2);
        expect(result.status).toBe(200);
        expect(result.body.item.claimOrigin).toBe("assigned");
        await auth.query(
          "UPDATE auth.sessions SET not_after=now()-interval '1 minute' WHERE id=$1",
          [PROVIDER2]
        );
        const listed = await get("/api/admin/review-handoffs?circleId=10");
        expect(listed.status).toBe(200);
        expect(
          listed.body.items.find((r: { caseId: string }) => r.caseId === "202")
        ).toMatchObject({
          claimOrigin: "assigned",
          assigneeName: "Synthetic Reviewer",
        });
        expect((await handoff("202")).status).toBe(409);
        expect(
          (
            await owner.query(
              "SELECT claim_origin,assignee_operator_id::text FROM circles_admin.review_handoffs WHERE case_id=202 LIMIT 1"
            )
          ).rows[0]
        ).toEqual({ claim_origin: "assigned", assignee_operator_id: OP2 });
        // Retention does not authenticate the logged-out assignee's own request.
        current = "reviewer";
        expect(
          (await get("/api/admin/review-handoffs?circleId=10")).status
        ).not.toBe(200);
        current = "primary";
        await auth.query(
          "UPDATE auth.sessions SET not_after=now()+interval '1 hour' WHERE id=$1",
          [PROVIDER2]
        );
      }
    );
    await check(
      "G12 self origin not reclaimable while any provider-bound session remains, reclaimable only after all loss",
      async () => {
        current = "reviewer";
        const claimed = await handoff("203");
        expect(claimed.status).toBe(200);
        expect(claimed.body.item.claimOrigin).toBe("self");
        current = "primary";
        const another = "d".repeat(64);
        await owner.query(
          "INSERT INTO circles_admin.sessions(fingerprint,operator_id,app_id,expires_at,auth_provider) VALUES ($1,$2,$3,now()+interval '1 hour','supabase')",
          [another, OP2, APP]
        );
        await owner.query(
          "INSERT INTO circles_admin.supabase_sessions(fingerprint,auth_user_id,provider_session_id,token_expires_at) VALUES ($1,$2,$3,now()+interval '1 hour')",
          [another, AUTH2, PROVIDER2]
        );
        await owner.query(
          "UPDATE circles_admin.sessions SET revoked_at=now() WHERE fingerprint=$1",
          [FP2]
        );
        expect((await handoff("203")).status).toBe(409);
        await owner.query(
          "UPDATE circles_admin.sessions SET revoked_at=now() WHERE fingerprint=$1",
          [another]
        );
        const reclaimed = await handoff("203");
        expect(reclaimed.status).toBe(200);
        expect(reclaimed.body.item).toMatchObject({
          claimOrigin: "self",
          claimedByCurrentActor: true,
        });
        await owner.query(
          "UPDATE circles_admin.sessions SET revoked_at=NULL WHERE fingerprint=$1",
          [FP2]
        );
      }
    );
    await check(
      "G12 legacy retention, current qualification/resource closure and unrelated mappings unchanged",
      async () => {
        await owner.query(
          "INSERT INTO circles_admin.review_handoffs(case_id,circle_id,assignee_operator_id) VALUES (204,10,$1)",
          [OP2]
        );
        await auth.query(
          "UPDATE auth.sessions SET not_after=now()-interval '1 minute' WHERE id=$1",
          [PROVIDER2]
        );
        expect((await handoff("204")).status).toBe(409);
        expect(
          (
            await owner.query(
              "SELECT claim_origin FROM circles_admin.review_handoffs WHERE case_id=204 LIMIT 1"
            )
          ).rows[0].claim_origin
        ).toBe("legacy");
        await owner.query(
          `UPDATE circles_app.memberships SET role='member' WHERE "circleId"=10 AND "userId"=4`
        );
        const reclaimed = await handoff("204");
        expect(reclaimed.status).toBe(200);
        expect(reclaimed.body.item.claimedByCurrentActor).toBe(true);
        // Cleanup removes assigned work only after lost current source qualification.
        expect(
          (
            await owner.query(
              "SELECT count(*)::int AS n FROM circles_admin.review_handoffs WHERE case_id=202 LIMIT 1"
            )
          ).rows[0].n
        ).toBe(0);
        await owner.query(
          `UPDATE circles_app.memberships SET role='moderator' WHERE "circleId"=10 AND "userId"=4`
        );
        await auth.query(
          "UPDATE auth.sessions SET not_after=now()+interval '1 hour' WHERE id=$1",
          [PROVIDER2]
        );
        await owner.query(
          `UPDATE circles_app."moderationCases" SET status='kept' WHERE id=204`
        );
        expect((await handoff("204")).status).toBe(403);
        expect(
          (
            await post("/api/admin/review-handoffs", {
              circleId: "11",
              caseId: "205",
              action: "claim",
            })
          ).status
        ).toBe(403);
        expect(
          (
            await owner.query(
              "SELECT count(*)::int AS n FROM circles_admin.auth_subjects WHERE auth_user_id=ANY($1::uuid[]) LIMIT 1",
              [[AUTH, AUTH2, AUTH3]]
            )
          ).rows[0].n
        ).toBe(3);
      }
    );

    await check(
      "atomic audit-failure rollback for threshold, badge, pause source stream cleanup and handoff",
      async () => {
        await resetSettings();
        await owner.query(
          `UPDATE circles_app.users SET "operatorVerified"=false WHERE id=3; UPDATE circles_app.circles SET paused=false WHERE id=11; INSERT INTO circles_app.streams(id,"hostId",title,"circleId",status,"readyAt") VALUES (302,5,'Rollback circle stream',11,'live',now()); UPDATE circles_app."activeHostLeases" SET "streamId"=302,"lastHeartbeatAt"=now() WHERE "hostId"=5; INSERT INTO circles_app."liveSignals"("streamId","fromId","toId",kind,payload) VALUES (302,5,3,'offer','{}')`
        );
        await owner.query(
          `CREATE FUNCTION circles_admin.approved_http_audit_failure() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$ BEGIN RAISE EXCEPTION 'owned fixture audit failure'; END $$; CREATE TRIGGER approved_http_audit_failure BEFORE INSERT ON circles_admin.audit FOR EACH ROW EXECUTE FUNCTION circles_admin.approved_http_audit_failure()`
        );
        const ids: string[] = [];
        try {
          const t = await settings({ ...seedSettings, reportThreshold: 7 });
          ids.push(t.request);
          expect(t.status).toBe(503);
          const b = await native(badge(true, "3"));
          ids.push(b.request);
          expect(b.status).toBe(409);
          const p = await native(pause(true, "11"));
          ids.push(p.request);
          expect(p.status).toBe(409);
          const h = await handoff("205");
          ids.push(h.request);
          expect(h.status).not.toBe(200);
        } finally {
          await owner.query(
            "DROP TRIGGER approved_http_audit_failure ON circles_admin.audit; DROP FUNCTION circles_admin.approved_http_audit_failure()"
          );
        }
        const state = await owner.query(
          `SELECT (SELECT value->'reportThreshold' FROM circles_admin.settings WHERE singleton=true) AS threshold,(SELECT "operatorVerified" FROM circles_app.users WHERE id=3) AS badge,(SELECT paused FROM circles_app.circles WHERE id=11) AS paused,(SELECT status::text FROM circles_app.streams WHERE id=302) AS status,(SELECT "streamId" FROM circles_app."activeHostLeases" WHERE "hostId"=5) AS lease,(SELECT count(*)::int FROM circles_app."liveSignals" WHERE "streamId"=302) AS signals,(SELECT count(*)::int FROM circles_admin.review_handoffs WHERE case_id=205) AS handoffs,(SELECT count(*)::int FROM circles_admin.audit WHERE request_id=ANY($1::uuid[])) AS receipts LIMIT 1`,
          [ids]
        );
        expect(state.rows[0]).toEqual({
          threshold: 3,
          badge: false,
          paused: false,
          status: "live",
          lease: 302,
          signals: 1,
          handoffs: 0,
          receipts: 0,
        });
      }
    );
    await check(
      "actual partial-source column drift and sealed product ACL/body drift reject HTTP writes/replays",
      async () => {
        await owner.query(
          `ALTER TABLE circles_app.circles RENAME COLUMN paused TO approved_http_partial_paused`
        );
        try {
          expect(
            (await inspectSourceParityStatus(runtime, actors.primary)).ready
          ).toBe(false);
          expect((await native(badge(true))).status).toBe(503);
          expect(
            (await settings({ ...seedSettings, reportThreshold: 5 })).status
          ).toBe(409);
        } finally {
          await owner.query(
            `ALTER TABLE circles_app.circles RENAME COLUMN approved_http_partial_paused TO paused`
          );
        }
        const signature =
          "circles_admin.native_user_set_verification(uuid,text,text,text,uuid,text,text,integer,boolean)";
        await inspector.query(
          `GRANT EXECUTE ON FUNCTION ${signature} TO authenticated`
        );
        try {
          expect((await native(badge(true))).status).toBe(503);
          expect((await native(badge(true), grantReceipt)).status).toBe(503);
        } finally {
          await inspector.query(
            `REVOKE EXECUTE ON FUNCTION ${signature} FROM authenticated`
          );
        }
        const definition = (
          await inspector.query(
            `SELECT pg_get_functiondef('${signature}'::regprocedure) AS definition LIMIT 1`
          )
        ).rows[0].definition as string;
        await inspector.query(
          definition.replace("DECLARE", "DECLARE\n-- owned product body drift")
        );
        try {
          expect((await native(badge(true))).status).toBe(503);
          expect((await native(badge(true), grantReceipt)).status).toBe(503);
        } finally {
          await inspector.query(definition);
        }
        expect(
          (await inspectSourceParityStatus(runtime, actors.primary)).ready
        ).toBe(true);
        expect(await nativeCapabilityIssues(runtime)).toEqual([]);
      }
    );
    await check(
      "strict desired-state bodies and complete old receipts acknowledge deleted targets without resurrection",
      async () => {
        for (const body of [
          { ...badge(true), value: "true" },
          { ...badge(true), operatorVerified: true },
          { ...pause(true), value: 1 },
          { ...pause(true), paused: true },
        ])
          expect((await native(body)).status).toBe(400);
        await owner.query(
          `INSERT INTO circles_app.users(id,"openId",name) VALUES (7,'approved-deleted-target','Deleted target'); INSERT INTO circles_app.circles(id,"ownerId",name,description,category,space) VALUES (12,1,'Deleted circle','Synthetic','test','adult')`
        );
        const badgeAction = badge(true, "7");
        const circleAction = pause(true, "12");
        const badgeSaved = await native(badgeAction);
        const circleSaved = await native(circleAction);
        expect(badgeSaved.status).toBe(201);
        expect(circleSaved.status).toBe(201);
        await owner.query(
          "DELETE FROM circles_app.users WHERE id=7; DELETE FROM circles_app.circles WHERE id=12"
        );
        // Direct008/009 new operations require current targets. Parent010 only
        // acknowledges complete prior receipts after fresh current authority.
        expect((await native(badgeAction, badgeSaved.request)).status).toBe(
          200
        );
        expect((await native(circleAction, circleSaved.request)).status).toBe(
          200
        );
        expect((await native(badgeAction)).status).toBe(404);
        expect((await native(circleAction)).status).toBe(404);
        expect(
          (
            await owner.query(
              "SELECT (SELECT count(*)::int FROM circles_app.users WHERE id=7) AS users,(SELECT count(*)::int FROM circles_app.circles WHERE id=12) AS circles LIMIT 1"
            )
          ).rows[0]
        ).toEqual({ users: 0, circles: 0 });
      }
    );
    await check(
      "complete seven-field matching receipts still reject false/string/null desired-state metadata",
      async () => {
        // Fixture-only BEFORE INSERT corruption at real native audit append.
        // No receipt is manually inserted or updated, and the unchanged audit
        // immutability trigger is never disabled. These deliberately malformed
        // local rows are denial fixtures, not valid approval/provider receipts.
        for (const [index, malformed] of [
          "false",
          '"true"',
          "null",
        ].entries()) {
          const userId = 80 + index,
            circleId = 130 + index;
          await owner.query(
            `INSERT INTO circles_app.users(id,"openId",name) VALUES ($1,$2,'Metadata denial target')`,
            [userId, `approved-meta-${index}`]
          );
          await owner.query(
            `INSERT INTO circles_app.circles(id,"ownerId",name,description,category,space) VALUES ($1,1,'Metadata denial circle','Synthetic','test','adult')`,
            [circleId]
          );
          await owner.query(
            `CREATE FUNCTION circles_admin.approved_http_corrupt_metadata() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$ DECLARE field text; BEGIN field := CASE WHEN NEW.action='user.verification' THEN 'value' WHEN NEW.action='circle.pause' THEN 'paused' END; IF field IS NOT NULL THEN NEW.request_metadata := jsonb_set(NEW.request_metadata,ARRAY['metadata',field],'${malformed}'::jsonb); END IF; RETURN NEW; END $$; CREATE TRIGGER approved_http_corrupt_metadata BEFORE INSERT ON circles_admin.audit FOR EACH ROW EXECUTE FUNCTION circles_admin.approved_http_corrupt_metadata()`
          );
          let b: Awaited<ReturnType<typeof native>> | undefined;
          let p: Awaited<ReturnType<typeof native>> | undefined;
          try {
            b = await native(badge(true, String(userId)));
            p = await native(pause(true, String(circleId)));
            expect(b.status).toBe(201);
            expect(p.status).toBe(201);
          } finally {
            await owner.query(
              "DROP TRIGGER approved_http_corrupt_metadata ON circles_admin.audit; DROP FUNCTION circles_admin.approved_http_corrupt_metadata()"
            );
          }
          if (!b || !p)
            throw new Error("Actual malformed metadata fixture append missing");
          const receipts = await owner.query(
            "SELECT request_metadata FROM circles_admin.audit WHERE request_id=ANY($1::uuid[]) ORDER BY request_id LIMIT 2",
            [[b.request, p.request]]
          );
          expect(
            receipts.rows.map(
              r =>
                r.request_metadata.metadata.value ??
                r.request_metadata.metadata.paused ??
                null
            )
          ).toEqual([JSON.parse(malformed), JSON.parse(malformed)]);
          expect(
            (await native(badge(true, String(userId)), b.request)).status
          ).toBe(409);
          expect(
            (await native(pause(true, String(circleId)), p.request)).status
          ).toBe(409);
          expect(
            (
              await owner.query(
                `SELECT (SELECT "operatorVerified" FROM circles_app.users WHERE id=$1) AS badge,(SELECT paused FROM circles_app.circles WHERE id=$2) AS paused LIMIT 1`,
                [userId, circleId]
              )
            ).rows[0]
          ).toEqual({ badge: true, paused: true });
        }
      }
    );
    const failures = checks.filter(c => !c.passed);
    expect(
      failures.map(c => c.label),
      "failed check groups; exact assertions retained in http-results.json"
    ).toEqual([]);
  } finally {
    await close();
    await Promise.all([
      owner.end(),
      runtime.end(),
      auth.end(),
      inspector.end(),
      consumer.end(),
    ]);
    poolCleanup = true;
    writeFileSync(
      `${output}/${postApp ? "http-post-app-results.json" : "http-results.json"}`,
      JSON.stringify(
        {
          success: checks.length > 0 && checks.every(c => c.passed),
          phase: postApp
            ? "post-app-author-restore-refusal"
            : "approved-products",
          checks,
          checkGroups: checks.length,
          passedGroups: checks.filter(c => c.passed).length,
          assertions: expect.getState().assertionCalls,
          httpRequests,
          listenerInstances,
          listenersClosed: !server,
          poolsEnded: poolCleanup,
          syntheticPresentedTokenChecks: seam.verify.mock.calls.length,
          proof:
            "actual Admin HTTP/routes/services/private native SQL and source metadata; SDK authentication/pool acquisition/provider TOTP issuance synthetic. SQL-only consumer flags are ACL proof, NOT app HTTP posting/live proof.",
        },
        null,
        2
      ) + "\n"
    );
    vi.unstubAllEnvs();
  }
});
