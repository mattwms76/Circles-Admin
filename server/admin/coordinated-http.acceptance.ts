// Author: Grok
import { readFileSync, writeFileSync } from "node:fs";
import express from "express";
import { Pool } from "pg";
import { expect, it, vi } from "vitest";
import type { AdminIdentity } from "./types";

// Only these two connection/authentication seams are test doubles. Routes,
// validation, source/capability probes, transactions and native SQL are real.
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
import { nativeCapabilityIssues } from "./parity-capabilities";

const OP = "00000000-0000-4000-8000-000000000001";
const AUTH = "00000000-0000-4000-8000-000000000101";
const PROVIDER = "00000000-0000-4000-8000-000000000201";
const FP = "a".repeat(64);
const appId = "central-fixture-app";
const actor: AdminIdentity = {
  id: "1",
  operatorId: OP,
  name: "Synthetic Admin",
  email: "fixture@example.invalid",
  role: "admin",
  openId: "central-actor",
  isPlatformAdmin: true,
  sessionFingerprint: FP,
  expiresAt: new Date(Date.now() + 3_600_000),
};
const evidence: string[] = [];

it("accepts the combined exact source, HTTP native replay and metrics contracts in an owned PG17 fixture", async () => {
  const socket = process.env.CIRCLES_CENTRAL_SOCKET;
  const output = process.env.CIRCLES_CENTRAL_OUTPUT;
  if (
    !socket?.startsWith("/tmp/circles-schema-b22-central.") ||
    !output?.startsWith("/home/ubuntu/circles-cross-app/central-http/")
  )
    throw new Error("Owned central fixture required");
  if (
    readFileSync(`${socket}/.schema-owned`, "utf8").trim() !==
    process.env.CIRCLES_CENTRAL_OWNER_PID
  )
    throw new Error("Owned marker mismatch");
  const options = {
    host: socket,
    port: 55561,
    database: "postgres",
    connectionTimeoutMillis: 5000,
    statement_timeout: 8000,
    max: 3,
  };
  const owner = new Pool({ ...options, user: "postgres" });
  const runtime = new Pool({ ...options, user: "circles_admin_runtime" });
  const authOwner = new Pool({ ...options, user: "supabase_admin", max: 1 });
  const inspector = new Pool({ ...options, user: "fixture_superuser", max: 1 });
  const consumer = new Pool({
    ...options,
    // The immutable source role is NOLOGIN. Bind this owned fixture session
    // explicitly instead of altering role metadata to manufacture admission.
    user: "postgres",
    max: 1,
  });
  let server: ReturnType<express.Express["listen"]> | undefined;
  const check = async (label: string, work: () => Promise<void>) => {
    await work();
    evidence.push(label);
    console.log(`PASS ${label}`);
  };
  try {
    const facts = await inspector.query(
      "SELECT current_setting('data_directory') AS data, current_setting('listen_addresses') AS listen, current_setting('server_version') AS version LIMIT 1"
    );
    expect(facts.rows[0]).toEqual({
      data: `${socket}/data`,
      listen: "",
      version: "17.11",
    });
    vi.stubEnv("CIRCLES_ADMIN_APP_ID", appId);
    vi.stubEnv(
      "CIRCLES_ADMIN_FRONTEND_ORIGIN",
      "https://admin.fixture.invalid"
    );
    seam.pool.mockReturnValue(runtime);
    seam.authenticate.mockImplementation(async req => {
      if (req.get("x-fixture-auth") !== "owned")
        throw new Error("Fixture authentication absent");
      return actor;
    });
    seam.verify.mockImplementation(async token => {
      if (token !== "synthetic-presented-totp")
        throw new Error("Fixture TOTP refusal");
      return {
        authUserId: AUTH,
        providerSessionId: PROVIDER,
        tokenExpiresAt: new Date(Date.now() + 3_600_000),
      };
    });
    await owner.query(
      `INSERT INTO circles_app.users(id,"openId",name,role) VALUES (1,'central-actor','Synthetic Admin','admin'),(2,'central-author','Synthetic Author','user'),(3,'central-reporter','Synthetic Reporter','user')`
    );
    await owner.query(
      `INSERT INTO circles_app."userAgeRecords"("userId","dateOfBirth",status,"verificationMethod","verificationStatus") VALUES (1,'2000-01-01','accepted','fixture','verified'),(2,'2000-01-01','accepted','fixture','verified')`
    );
    await owner.query(
      `INSERT INTO circles_admin.operators(id,name,email,open_id,role) VALUES ($1,'Synthetic Admin','fixture@example.invalid','central-actor','admin')`,
      [OP]
    );
    await owner.query(
      `INSERT INTO circles_admin.sessions(fingerprint,operator_id,app_id,expires_at,auth_provider) VALUES ($1,$2,$3,now()+interval '1 hour','supabase')`,
      [FP, OP, appId]
    );
    await authOwner.query(`INSERT INTO auth.users(id) VALUES ($1);`, [AUTH]);
    await authOwner.query(
      `INSERT INTO auth.sessions(id,user_id,aal,not_after) VALUES ($1,$2,'aal2',now()+interval '1 hour')`,
      [PROVIDER, AUTH]
    );
    await owner.query(
      `INSERT INTO circles_admin.auth_subjects(auth_user_id,operator_id) VALUES ($1,$2)`,
      [AUTH, OP]
    );
    await owner.query(
      `INSERT INTO circles_admin.supabase_sessions(fingerprint,auth_user_id,provider_session_id,token_expires_at) VALUES ($1,$2,$3,now()+interval '1 hour')`,
      [FP, AUTH, PROVIDER]
    );
    await owner.query(
      `INSERT INTO circles_app.posts(id,"authorId",text,space,"createdAt") SELECT n,2,'private fixture never projected','adult','2026-12-01Z'::timestamptz FROM generate_series(100,109)n`
    );
    await check(
      "actual runtime exact49 source and sealed native capability readiness",
      async () => {
        const source = await inspectSourceParityStatus(runtime, actor);
        if (!source.ready || !source.sourceWritesReady)
          console.log("SAFE readiness issues", source.issues);
        expect(source.tableCount).toBe(49);
        expect(source.ready).toBe(true);
        expect(source.sourceWritesReady).toBe(true);
        expect(await nativeCapabilityIssues(runtime)).toEqual([]);
      }
    );
    const app = express();
    registerRequestBodyMiddleware(app);
    registerAdminRoutes(app);
    server = await new Promise<NonNullable<typeof server>>(resolve => {
      const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
    });
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Owned HTTP listener missing");
    const origin = `http://127.0.0.1:${address.port}`;
    let sequence = 1000;
    const requestId = () =>
      `00000000-0000-4000-8000-${String(++sequence).padStart(12, "0")}`;
    const native = async (
      body: object,
      request = requestId(),
      extra: Record<string, string> = {}
    ) => {
      const response = await fetch(`${origin}/api/admin/native-action`, {
        method: "POST",
        signal: AbortSignal.timeout(15_000),
        headers: {
          "content-type": "application/json",
          origin: "https://admin.fixture.invalid",
          "x-circles-admin": "1",
          "x-fixture-auth": "owned",
          "x-admin-step-up": "synthetic-presented-totp",
          "x-request-id": request,
          ...extra,
        },
        body: JSON.stringify(body),
      });
      expect(response.headers.get("cache-control")).toContain("no-store");
      return { status: response.status, body: await response.json(), request };
    };
    const suspension = {
      type: "user.suspend",
      userId: "2",
      note: "Reviewed account safety",
    };
    await check(
      "HTTP new suspension and source/Admin audit atomicity",
      async () => {
        const result = await native(suspension);
        expect(result.status).toBe(201);
        const state = await owner.query(
          `SELECT EXISTS(SELECT 1 FROM circles_app."accountSuspensions" WHERE "userId"=2) AS held, (SELECT count(*)::int FROM circles_app."safetyAdminActions" WHERE action='suspend') AS source_audits, (SELECT count(*)::int FROM circles_admin.audit WHERE request_id=$1) AS receipts LIMIT 1`,
          [result.request]
        );
        expect(state.rows[0]).toEqual({
          held: true,
          source_audits: 1,
          receipts: 1,
        });
        expect((await native(suspension, result.request)).status).toBe(200);
        expect(
          (
            await native(
              { ...suspension, note: "Conflicting account note" },
              result.request
            )
          ).status
        ).toBe(409);
      }
    );
    await check(
      "HTTP new reinstatement with DB-authoritative state",
      async () => {
        expect(
          (
            await native({
              type: "user.unsuspend",
              userId: "2",
              note: "Reviewed reinstatement",
            })
          ).status
        ).toBe(201);
        expect(
          (
            await owner.query(
              `SELECT EXISTS(SELECT 1 FROM circles_app."accountSuspensions" WHERE "userId"=2) AS held LIMIT 1`
            )
          ).rows[0].held
        ).toBe(false);
      }
    );
    const takedown = {
      type: "post.takedown",
      id: "100",
      note: "Reviewed standalone takedown",
    };
    let takedownReceipt = "";
    await check(
      "HTTP new standalone takedown and full matching replay",
      async () => {
        const result = await native(takedown);
        takedownReceipt = result.request;
        expect(result.status).toBe(201);
        expect((await native(takedown, result.request)).status).toBe(200);
        expect(
          (await native({ ...takedown, id: "101" }, result.request)).status
        ).toBe(409);
      }
    );
    const restore = {
      type: "post.restore",
      id: "100",
      note: "Reviewed standalone restore",
    };
    let restoreReceipt = "";
    await check(
      "HTTP new restore, late-removal acknowledgement and post-purge replay",
      async () => {
        const result = await native(restore);
        restoreReceipt = result.request;
        expect(result.status).toBe(201);
        await owner.query(
          `INSERT INTO circles_app."contentTakedowns"("targetType","targetId",reason,source) VALUES ('post',100,'later author deletion','author_deleted')`
        );
        expect((await native(restore, result.request)).status).toBe(200);
        expect((await native(restore)).status).toBe(403);
        expect(
          (
            await owner.query(
              `SELECT source FROM circles_app."contentTakedowns" WHERE "targetId"=100 LIMIT 1`
            )
          ).rows[0].source
        ).toBe("author_deleted");
        await owner.query(
          `UPDATE circles_app."contentTakedowns" SET "purgedAt"=now() WHERE "targetId"=100; DELETE FROM circles_app.posts WHERE id=100`
        );
        expect((await native(restore, result.request)).status).toBe(200);
        expect((await native(restore)).status).toBe(409);
      }
    );
    await check(
      "HTTP matching receipt still requires fresh current source authority",
      async () => {
        await owner.query(
          `UPDATE circles_app.users SET role='user' WHERE id=1`
        );
        expect((await native(restore, restoreReceipt)).status).toBe(403);
        await owner.query(
          `UPDATE circles_app.users SET role='admin' WHERE id=1`
        );
        expect((await native(restore, restoreReceipt)).status).toBe(200);
        expect(
          (await native(takedown, takedownReceipt, { "x-admin-step-up": "" }))
            .status
        ).toBe(401);
      }
    );
    await check(
      "HTTP source/Admin audit rollback leaves no hold or receipt",
      async () => {
        await owner.query(
          `CREATE FUNCTION circles_admin.central_test_audit_failure() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$ BEGIN IF NEW.target_id='101' THEN RAISE EXCEPTION 'fixture audit failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER central_test_audit_failure BEFORE INSERT ON circles_admin.audit FOR EACH ROW EXECUTE FUNCTION circles_admin.central_test_audit_failure()`
        );
        const result = await native({ ...takedown, id: "101" });
        expect(result.status).toBe(409);
        const state = await owner.query(
          `SELECT EXISTS(SELECT 1 FROM circles_app."contentTakedowns" WHERE "targetId"=101) AS held, EXISTS(SELECT 1 FROM circles_app."safetyAdminActions" WHERE "targetId"=101) AS source_audit, EXISTS(SELECT 1 FROM circles_admin.audit WHERE request_id=$1) AS receipt LIMIT 1`,
          [result.request]
        );
        expect(state.rows[0]).toEqual({
          held: false,
          source_audit: false,
          receipt: false,
        });
        await owner.query(
          `DROP TRIGGER central_test_audit_failure ON circles_admin.audit; DROP FUNCTION circles_admin.central_test_audit_failure()`
        );
      }
    );
    await check(
      "HTTP retained metrics strict query, real SQL projection, and current provider loss",
      async () => {
        const headers = {
          "x-fixture-auth": "owned",
          "x-admin-step-up": "synthetic-presented-totp",
        };
        const base = `${origin}/api/admin/retained-metrics?from=2026-12-01T00%3A00%3A00.000Z&to=2026-12-03T00%3A00%3A00.000Z`;
        const measured = await fetch(base, {
          headers,
          signal: AbortSignal.timeout(15000),
        });
        expect(measured.status).toBe(200);
        expect(measured.headers.get("cache-control")).toBe("private, no-store");
        const dto = await measured.json();
        expect(dto.unavailableReason).toBe(null);
        expect(dto.metrics.publicPosts.value).toBe(9);
        expect(dto.legacyTotals).toBe(null);
        expect(JSON.stringify(dto)).not.toMatch(
          /openId|dateOfBirth|sessionFingerprint|private fixture/
        );
        expect((await fetch(base + "&extra=1", { headers })).status).toBe(400);
        expect((await fetch(base)).status).not.toBe(200);
        await authOwner.query(
          `UPDATE auth.users SET banned_until=now()+interval '1 hour' WHERE id=$1`,
          [AUTH]
        );
        expect((await fetch(base, { headers })).status).toBe(401);
        await authOwner.query(
          `UPDATE auth.users SET banned_until=NULL WHERE id=$1`,
          [AUTH]
        );
      }
    );
    await check(
      "HTTP settings branding/replay/malformed/threshold denials and unchanged DB decimal rejection",
      async () => {
        const seed = {
          appName: "Circles",
          supportEmail: "support@example.test",
          description: "Synthetic HTTP settings fixture",
          registrationsOpen: true,
          circleCreationEnabled: true,
          liveStreamingEnabled: true,
          maintenanceMode: false,
          maxUploadMb: 20,
          reportThreshold: 3,
        };
        const reset = async () => {
          await owner.query(
            `UPDATE circles_admin.settings SET value=$1::jsonb WHERE singleton=true`,
            [JSON.stringify(seed)]
          );
        };
        const settings = async (value: object, request = requestId()) => {
          const response = await fetch(`${origin}/api/admin/action`, {
            method: "POST",
            signal: AbortSignal.timeout(15_000),
            headers: {
              "content-type": "application/json",
              origin: "https://admin.fixture.invalid",
              "x-circles-admin": "1",
              "x-fixture-auth": "owned",
              "x-admin-step-up": "synthetic-presented-totp",
              "x-request-id": request,
            },
            body: JSON.stringify({
              action: {
                type: "settings.update",
                value,
                note: "Synthetic HTTP branding check",
              },
            }),
          });
          return {
            status: response.status,
            body: await response.json(),
            request,
          };
        };
        await reset();
        const branding = { ...seed, appName: "HTTP branding only" };
        const saved = await settings(branding);
        expect(saved.status).toBe(201);
        expect((await settings(branding, saved.request)).status).toBe(200);
        expect(
          (
            await owner.query(
              `SELECT count(*)::int AS receipts FROM circles_admin.audit WHERE request_id=$1 LIMIT 1`,
              [saved.request]
            )
          ).rows[0].receipts
        ).toBe(1);
        await reset();
        const denied = await settings({
          ...branding,
          registrationsOpen: false,
        });
        expect(denied.status).toBe(409);
        // The complete unchanged 0001 CHECK rejects 20.0 at the database
        // boundary. Minimal legacy fixture tests cover raw decimal repair;
        // never drop this real constraint to manufacture a positive fixture.
        await expect(
          owner.query(
            `UPDATE circles_admin.settings SET value=jsonb_set(value,'{maxUploadMb}','20.0'::jsonb) WHERE singleton=true`
          )
        ).rejects.toMatchObject({ code: "22P02" });
        expect(
          (
            await owner.query(
              `SELECT value->>'maxUploadMb' AS cap FROM circles_admin.settings WHERE singleton=true LIMIT 1`
            )
          ).rows[0].cap
        ).toBe("20");
        await reset();
        await owner.query(
          `UPDATE circles_admin.settings SET value=value-'registrationsOpen' WHERE singleton=true`
        );
        const malformed = await settings(branding);
        expect(malformed.status).toBe(409);
        await reset();
        const threshold = await settings({ ...branding, reportThreshold: 4 });
        expect(threshold.status).toBe(409);
        expect(threshold.body.error).toBe(
          "Report threshold updates are not implemented"
        );
        const failedIds = [
          denied.request,
          malformed.request,
          threshold.request,
        ];
        expect(
          (
            await owner.query(
              `SELECT count(*)::int AS receipts FROM circles_admin.audit WHERE request_id=ANY($1::uuid[]) LIMIT 1`,
              [failedIds]
            )
          ).rows[0].receipts
        ).toBe(0);
      }
    );
    await check(
      "HTTP synthetic opt-in feature write, atomic receipt, and real app-only v2 reader projection",
      async () => {
        // Mechanical fixture acceptance ONLY. This is not a reviewed deployment
        // receipt, provider/storage/native proof, or a production rollout input.
        const sourceManifestSha256 = "1".repeat(64);
        const consumerArtifactSha256 = "2".repeat(64);
        const deploymentId = "synthetic-only-not-deployable";
        const receipt = {
          contract: "circles-feature-settings-v2-admission",
          sourceManifestSha256,
          consumerArtifactSha256,
          deploymentId,
          acceptedAt: "2026-01-01T00:00:00.000Z",
          admissionSemantics: "statement-snapshot-not-commit-cancellation",
          externalStorageSemantics:
            "admission-and-claim-recheck-not-provider-rollback",
        };
        const variables = [
          "CIRCLES_ADMIN_FEATURE_SETTINGS_ENABLED",
          "CIRCLES_ADMIN_FEATURE_SETTINGS_REVIEWED_RECEIPT_JSON",
          "CIRCLES_ADMIN_FEATURE_SETTINGS_VERIFIED_SOURCE_MANIFEST_SHA256",
          "CIRCLES_ADMIN_FEATURE_SETTINGS_VERIFIED_CONSUMER_ARTIFACT_SHA256",
          "CIRCLES_ADMIN_FEATURE_SETTINGS_VERIFIED_DEPLOYMENT_ID",
        ];
        try {
          vi.stubEnv(variables[0]!, "true");
          vi.stubEnv(variables[1]!, JSON.stringify(receipt));
          vi.stubEnv(variables[2]!, sourceManifestSha256);
          vi.stubEnv(variables[3]!, consumerArtifactSha256);
          vi.stubEnv(variables[4]!, deploymentId);
          const request = requestId();
          const value = {
            appName: "Circles",
            supportEmail: "support@example.test",
            description: "Synthetic positive admission only",
            registrationsOpen: false,
            circleCreationEnabled: false,
            liveStreamingEnabled: false,
            maintenanceMode: true,
            maxUploadMb: 7,
            reportThreshold: 3,
          };
          const post = () =>
            fetch(`${origin}/api/admin/action`, {
              method: "POST",
              signal: AbortSignal.timeout(15_000),
              headers: {
                "content-type": "application/json",
                origin: "https://admin.fixture.invalid",
                "x-circles-admin": "1",
                "x-fixture-auth": "owned",
                "x-admin-step-up": "synthetic-presented-totp",
                "x-request-id": request,
              },
              body: JSON.stringify({
                action: {
                  type: "settings.update",
                  value,
                  note: "Synthetic fixture acceptance only",
                },
              }),
            });
          const saved = await post();
          const response = await saved.json();
          if (saved.status !== 201)
            console.log("SAFE fixture settings error", response.error);
          expect(saved.status).toBe(201);
          expect((await post()).status).toBe(200);
          expect(
            (
              await owner.query(
                `SELECT count(*)::int AS receipts FROM circles_admin.audit WHERE request_id=$1 LIMIT 1`,
                [request]
              )
            ).rows[0].receipts
          ).toBe(1);
          const client = await consumer.connect();
          try {
            await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
            await client.query("SET LOCAL ROLE circles_app_runtime");
            expect(
              (await client.query("SELECT current_user AS role LIMIT 1"))
                .rows[0].role
            ).toBe("circles_app_runtime");
            expect(
              (
                await client.query(
                  `SELECT circles_admin.read_mobile_feature_settings_v2() AS value LIMIT 1`
                )
              ).rows[0].value
            ).toEqual({
              registrationsOpen: false,
              circleCreationEnabled: false,
              liveStreamingEnabled: false,
              maintenanceMode: true,
              maxUploadMb: 7,
            });
            await expect(
              client.query("SELECT value FROM circles_admin.settings LIMIT 1")
            ).rejects.toMatchObject({ code: "42501" });
          } finally {
            await client.query("ROLLBACK");
            client.release();
          }
        } finally {
          for (const name of variables)
            vi.stubEnv(name, name === variables[0] ? "false" : "");
        }
      }
    );
    writeFileSync(
      `${output}/http-results.json`,
      JSON.stringify(
        {
          success: true,
          checks: evidence,
          proof:
            "real HTTP/routes/service/native SQL and fresh capability checks; connection/authentication/provider TOTP issuance seams synthetic, not real MFA/native/deployment",
          syntheticPresentedTokenChecks: seam.verify.mock.calls.length,
        },
        null,
        2
      ) + "\n"
    );
  } finally {
    if (server) {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server!.close(error => (error ? reject(error) : resolve()))
      );
    }
    await Promise.all([
      owner.end(),
      runtime.end(),
      authOwner.end(),
      inspector.end(),
      consumer.end(),
    ]);
    vi.unstubAllEnvs();
  }
});
