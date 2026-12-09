import { emitAuditExportAlert, emitBudgetRejectionAlert } from "./audit-alerts";
import { requiresNativeStepUp } from "@shared/step-up-policy";
import {
  COOKIE_NAME,
  STEP_UP_REJECTED_MESSAGE,
  STEP_UP_REQUIRED_MESSAGE,
} from "@shared/const";
import type { Express, Request, Response } from "express";
import {
  adminDatabaseStatus,
  getAdminPool,
  AdminDatabaseUnavailableError,
} from "../db";
import { isAdminEnforcementReady, isAllowedAdminOrigin } from "./config";
import { AdminAuthenticationError, sdk } from "../_core/sdk";
import { getSessionCookieOptions } from "../_core/cookies";
import { withAuthAdmissionWork } from "../_core/rate-limit";
import {
  exchangeSupabaseAccessToken,
  getSupabaseBrowserConfiguration,
  verifySupabaseBearerOnly,
  SupabaseAdminAuthenticationError,
} from "./supabase-auth";
import {
  AdminServiceError,
  executeAdminAction,
  loadAdminSnapshot,
} from "./service";
import { parseActionRequest, AdminValidationError } from "./validation";
import {
  loadAuditControlPage,
  loadRecordHistory,
  loadTeamControlPage,
} from "./control-pages";
import {
  sourceParityStatus,
  inspectSourceParityStatus,
  loadDataPage,
  executeNativeAction,
} from "./parity-service";

import { ENV } from "../_core/env";
import { retainedMetricsCapabilityIssues } from "./parity-capabilities";
import {
  readRetainedMetrics,
  RetainedMetricsRequestError,
  RetainedMetricsAuthorityError,
} from "./retained-metrics";

import {
  formatAuditExportCsv,
  formatAuditExportNdjson,
  loadAuditExport,
} from "./audit-export";
import { loadSafetyQueue } from "./safety-queue";
import { loadSystemPosture } from "./posture";
import {
  checkAndAlertPosture,
  evaluatePostureAlerts,
  sendPostureDigest,
} from "./posture-alerts";
import {
  fillHistoryDays,
  loadModerationDecisions,
  loadModerationHistory,
} from "./moderation-history";
import {
  bulkClaimHandoffs,
  bulkResolveReports,
  bulkSetUserStatus,
} from "./bulk";
import {
  createSavedView,
  deleteSavedView,
  listSavedViews,
  renameSavedView,
  viewsVisibleTo,
} from "./saved-views";
import { discoverExactScope } from "./scope-discovery";
import { loadSessionPosture, revokeOtherSessions } from "./session-controls";
import { isEmptySessionRevocationRequest } from "@shared/enhancements/sessions";
import { loadReviewHandoffs, updateReviewHandoff } from "./review-handoffs";
import { decorateSourceParity } from "./schema-drift";
import {
  isRetiredLiveAdminActionType,
  retiredLiveAdminActionMessage,
} from "./retired-actions";
import { admitSignIn, clientAddress } from "./sign-in-admission";
import {
  createActionRateLimiter,
  rejectActionBudget,
} from "./action-rate-limit";
import {
  actionMayUseStepUpWindow,
  actionRequiresStepUp,
  consumeStepUpWindow,
  grantStepUpWindow,
  presentedStepUpToken,
} from "./step-up";
import { verifySupabaseStepUpToken } from "./supabase-auth";
import { registerWorkflowRoutes } from "./workflow/routes";

function noStore(res: Response): Response {
  return res.set("Cache-Control", "no-store");
}

function applyAllowedOrigin(req: Request, res: Response): boolean {
  const origin = req.get("origin");
  if (!isAllowedAdminOrigin(origin)) return false;
  res.set("Access-Control-Allow-Origin", origin!);
  res.set("Vary", "Origin");
  res.set("Access-Control-Allow-Credentials", "true");
  return true;
}

function actionRequestIsSafe(req: Request, res: Response): boolean {
  if (!applyAllowedOrigin(req, res)) return false;
  if (req.get("x-circles-admin") !== "1") return false;
  if (!req.is("application/json")) return false;
  return true;
}

/**
 * SQLSTATEs that are useful for diagnosis without quoting a driver message,
 * which can carry SQL text, hostnames, or parameter values.
 */
function sqlStateOf(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)
    ? code
    : undefined;
}

/**
 * Logs one sanitized line for an unexpected failure. The response body stays
 * generic, but an operator must be able to see that something failed and why
 * its class looked like: an unlogged 503 is invisible in production and
 * impossible to correlate with a request id from the client.
 */
function logUnexpectedAdminError(req: Request, error: unknown): void {
  const route = (req.originalUrl || req.url || "").split("?")[0];
  console.error(
    "Circles admin request failed:",
    JSON.stringify({
      route,
      method: req.method,
      errorClass:
        error instanceof Error ? error.constructor.name : typeof error,
      ...(sqlStateOf(error) ? { sqlState: sqlStateOf(error) } : {}),
      requestId: req.get("x-request-id") ?? null,
    })
  );
}

function errorResponse(
  req: Request,
  res: Response,
  error: unknown,
  privateResponse = false
): void {
  noStore(res);
  if (privateResponse) res.set("Cache-Control", "private, no-store");
  if (error instanceof AdminValidationError) {
    res.status(400).json({ error: error.message });
  } else if (
    error instanceof RetainedMetricsRequestError ||
    error instanceof RetainedMetricsAuthorityError
  ) {
    res.status(error.status).json({ error: error.message });
  } else if (error instanceof AdminServiceError) {
    res.status(error.status).json({ error: error.message });
  } else if (
    error instanceof AdminAuthenticationError ||
    error instanceof SupabaseAdminAuthenticationError
  ) {
    res
      .status(401)
      .json({ error: "Administrative authentication is required" });
  } else if (error instanceof AdminDatabaseUnavailableError) {
    res
      .status(503)
      .json({ error: "Administrative service is temporarily unavailable" });
  } else {
    logUnexpectedAdminError(req, error);
    res
      .status(503)
      .json({ error: "Administrative service is temporarily unavailable" });
  }
}

async function actorFor(req: Request) {
  return sdk.authenticateAdminRequest(req);
}

/**
 * Resolves a verified step-up bearer to the operator it belongs to. Uses the
 * owner-defined lookup sign-in already relies on, so the binding is checked
 * against the live mapping, operator status, provider session and aal2 — not
 * against an identifier the client can choose. Returns null when the bearer
 * maps to no active operator.
 */
async function lookupStepUpOperator(
  pool: NonNullable<ReturnType<typeof getAdminPool>>,
  verification: {
    authUserId: string;
    providerSessionId: string;
    tokenExpiresAt: Date;
  }
): Promise<{ operatorId: string } | null> {
  const result = await pool.query(
    `SELECT id::text AS id
     FROM circles_admin.lookup_supabase_operator($1::uuid, $2::uuid, $3::timestamptz)
     LIMIT 1`,
    [
      verification.authUserId,
      verification.providerSessionId,
      verification.tokenExpiresAt,
    ]
  );
  const row = result.rows[0];
  return row && typeof row.id === "string" ? { operatorId: row.id } : null;
}

function rawActionType(body: unknown): unknown {
  if (!body || typeof body !== "object" || Array.isArray(body))
    return undefined;
  const root = body as Record<string, unknown>;
  const action = root.action === undefined ? root : root.action;
  if (!action || typeof action !== "object" || Array.isArray(action))
    return undefined;
  return (action as Record<string, unknown>).type;
}

/** Registers only the standalone REST surface. Parent server startup owns mounting this function. */
/**
 * Verifies a presented fresh provider token and binds it to this operator. The
 * one shared check for every sensitive route, so no route can carry a weaker
 * copy of it.
 */
async function verifyPresentedStepUp(
  actor: import("./types").AdminIdentity,
  stepUpToken: string
): Promise<void> {
  let verification: Awaited<ReturnType<typeof verifySupabaseStepUpToken>>;
  try {
    verification = await verifySupabaseStepUpToken(stepUpToken);
  } catch {
    throw new AdminServiceError(401, STEP_UP_REJECTED_MESSAGE);
  }
  // The bearer must belong to the acting operator. `authUserId` is the Supabase auth
  // UUID, which is NOT the operator's source openId, so the two cannot be compared
  // directly: resolve the provider session to the provisioned operator through the same
  // owner-checked lookup sign-in uses, then require that operator to be the one acting.
  const pool = getAdminPool();
  if (!pool) throw new AdminDatabaseUnavailableError();
  const bound =
    !verification ||
    typeof verification.authUserId !== "string" ||
    typeof verification.providerSessionId !== "string" ||
    !(verification.tokenExpiresAt instanceof Date) ||
    Number.isNaN(verification.tokenExpiresAt.getTime())
      ? null
      : await lookupStepUpOperator(pool, verification);
  if (!bound || bound.operatorId !== actor.operatorId)
    throw new AdminServiceError(401, STEP_UP_REJECTED_MESSAGE);
}

/** A presented signed TOTP event is required; cached sessions/windows are not MFA proof. */
async function requireRecentMfa(
  req: Request,
  actor: import("./types").AdminIdentity
): Promise<void> {
  const token = presentedStepUpToken(req);
  if (!token) throw new AdminServiceError(401, STEP_UP_REQUIRED_MESSAGE);
  await verifyPresentedStepUp(actor, token);
}

export function registerAdminRoutes(app: Express): void {
  // Per-actor budget on the write paths: a compromised session or runaway
  // client cannot issue unbounded control-plane changes. Consumed inside each
  // write handler AFTER authentication succeeds (keyed on the operator account
  // id), so a failed-auth request never spends budget and unauthenticated
  // traffic sharing an egress address cannot lock operators out. Reads and
  // health probes are never throttled.
  const actionLimiter = createActionRateLimiter();
  app.get("/api/admin/status", (_req, res) => {
    const status = adminDatabaseStatus();
    noStore(res).json({
      configured: status.configured,
      message: status.message,
      enforcementReady: isAdminEnforcementReady(),
    });
  });

  app.options(
    [
      "/api/admin/action",
      "/api/admin/native-action",
      "/api/admin/supabase/session",
      "/api/admin/supabase/verify",
      "/api/admin/audit/export",
      "/api/admin/sessions/revoke-others",
      "/api/admin/review-handoffs",
    ],
    (req, res) => {
      if (!applyAllowedOrigin(req, res)) {
        res.sendStatus(403);
        return;
      }
      res.set(
        "Access-Control-Allow-Headers",
        "Content-Type, Authorization, X-Circles-Admin, X-Request-Id, X-Admin-Step-Up"
      );
      res.set("Access-Control-Allow-Methods", "POST, OPTIONS");
      res.status(204).end();
    }
  );

  app.get("/api/admin/supabase/config", (_req, res) => {
    noStore(res).json(getSupabaseBrowserConfiguration());
  });

  app.post("/api/admin/supabase/session", async (req, res) => {
    if (!actionRequestIsSafe(req, res)) {
      noStore(res)
        .status(403)
        .json({ error: "Administrative request was not accepted" });
      return;
    }
    const admission = admitSignIn(clientAddress(req));
    if (!admission.ok) {
      noStore(res)
        .status(429)
        .set("Retry-After", String(admission.retryAfterSeconds))
        .json({ error: "Administrative sign-in is temporarily unavailable" });
      return;
    }
    try {
      const exchange = await withAuthAdmissionWork(res, () =>
        exchangeSupabaseAccessToken(req.body?.accessToken)
      );
      const maxAge = exchange.actor.expiresAt.getTime() - Date.now();
      if (!Number.isFinite(maxAge) || maxAge <= 0)
        throw new SupabaseAdminAuthenticationError();
      res.cookie(COOKIE_NAME, exchange.token, {
        ...getSessionCookieOptions(req),
        maxAge,
      });
      noStore(res).json({
        actor: {
          id: exchange.actor.id,
          name: exchange.actor.name,
          role: exchange.actor.role,
          openId: exchange.actor.openId,
        },
        expiresAt: exchange.actor.expiresAt.toISOString(),
      });
    } catch (error) {
      errorResponse(req, res, error);
    } finally {
      admission.release();
    }
  });

  app.post("/api/admin/supabase/verify", async (req, res) => {
    if (!actionRequestIsSafe(req, res)) {
      noStore(res)
        .status(403)
        .json({ error: "Administrative request was not accepted" });
      return;
    }
    const admission = admitSignIn(clientAddress(req));
    if (!admission.ok) {
      noStore(res)
        .status(429)
        .set("Retry-After", String(admission.retryAfterSeconds))
        .json({ error: "Administrative sign-in is temporarily unavailable" });
      return;
    }
    try {
      // No cookie, no durable session: the operator keeps the one they have.
      await withAuthAdmissionWork(res, () =>
        verifySupabaseBearerOnly(req.body?.accessToken)
      );
      noStore(res).json({ verified: true });
    } catch (error) {
      errorResponse(req, res, error);
    } finally {
      admission.release();
    }
  });

  app.get("/api/admin/session", async (req, res) => {
    try {
      const actor = await actorFor(req);
      noStore(res).json({
        actor: {
          id: actor.id,
          name: actor.name,
          role: actor.role,
          openId: actor.openId,
          operatorId: actor.operatorId,
        },
        expiresAt: actor.expiresAt.toISOString(),
      });
    } catch (error) {
      errorResponse(req, res, error);
    }
  });

  app.get("/api/admin/snapshot", async (req, res) => {
    try {
      const actor = await actorFor(req);
      const pool = getAdminPool();
      if (!pool) throw new AdminDatabaseUnavailableError();
      const snapshot = await loadAdminSnapshot(pool, {
        id: actor.id,
        name: actor.name,
        role: actor.role,
        openId: actor.openId,
        operatorId: actor.operatorId,
        isPlatformAdmin: actor.isPlatformAdmin,
        sessionFingerprint: actor.sessionFingerprint,
      });
      noStore(res).json(snapshot);
    } catch (error) {
      errorResponse(req, res, error);
    }
  });

  // Source aggregates stay separate from the private-projection snapshot.
  app.get("/api/admin/retained-metrics", async (req, res) => {
    try {
      const actor = await actorFor(req);
      const pool = getAdminPool();
      if (!pool) throw new AdminDatabaseUnavailableError();
      await requireRecentMfa(req, actor);
      const metrics = await readRetainedMetrics(
        pool,
        actor,
        ENV.appId,
        req.query,
        {
          source: async client =>
            (await inspectSourceParityStatus(client, actor)).ready,
          capability: async client =>
            (await retainedMetricsCapabilityIssues(client)).length === 0,
        }
      );
      noStore(res).set("Cache-Control", "private, no-store").json(metrics);
    } catch (error) {
      errorResponse(req, res, error, true);
    }
  });

  app.get("/api/admin/schema", async (req, res) => {
    try {
      const actor = await actorFor(req);
      const pool = getAdminPool();
      if (!pool) throw new AdminDatabaseUnavailableError();
      noStore(res).json(
        decorateSourceParity(await sourceParityStatus(pool, actor))
      );
    } catch (error) {
      errorResponse(req, res, error);
    }
  });

  app.get("/api/admin/data", async (req, res) => {
    try {
      const actor = await actorFor(req);
      const pool = getAdminPool();
      if (!pool) throw new AdminDatabaseUnavailableError();
      noStore(res).json(await loadDataPage(pool, actor, req.query));
    } catch (error) {
      errorResponse(req, res, error);
    }
  });

  app.get("/api/admin/team", async (req, res) => {
    try {
      const actor = await actorFor(req);
      const pool = getAdminPool();
      if (!pool) throw new AdminDatabaseUnavailableError();
      noStore(res).json(await loadTeamControlPage(pool, actor, req.query));
    } catch (error) {
      errorResponse(req, res, error);
    }
  });

  app.get("/api/admin/audit", async (req, res) => {
    try {
      const actor = await actorFor(req);
      const pool = getAdminPool();
      if (!pool) throw new AdminDatabaseUnavailableError();
      noStore(res).json(await loadAuditControlPage(pool, actor, req.query));
    } catch (error) {
      errorResponse(req, res, error);
    }
  });

  app.get("/api/admin/sessions", async (req, res) => {
    try {
      const actor = await actorFor(req);
      const pool = getAdminPool();
      if (!pool) throw new AdminDatabaseUnavailableError();
      noStore(res).json(await loadSessionPosture(pool, actor, req.query));
    } catch (error) {
      errorResponse(req, res, error);
    }
  });

  // The platform safety queue: reports users file through the app's only report
  // control, which writes circles_app."safetyReports". The console previously read
  // only the older `reports` table, so these were invisible to every operator.
  app.get("/api/admin/safety-queue", async (req, res) => {
    try {
      const actor = await actorFor(req);
      const pool = getAdminPool();
      if (!pool) throw new AdminDatabaseUnavailableError();
      noStore(res).json(await loadSafetyQueue(pool, actor, req.query));
    } catch (error) {
      errorResponse(req, res, error);
    }
  });

  app.get("/api/admin/review-handoffs", async (req, res) => {
    try {
      const actor = await actorFor(req);
      const pool = getAdminPool();
      if (!pool) throw new AdminDatabaseUnavailableError();
      noStore(res).json(await loadReviewHandoffs(pool, actor, req.query));
    } catch (error) {
      errorResponse(req, res, error);
    }
  });

  app.post("/api/admin/audit/export", async (req, res) => {
    if (!actionRequestIsSafe(req, res)) {
      noStore(res)
        .status(403)
        .json({ error: "Administrative request was not accepted" });
      return;
    }
    try {
      const actor = await actorFor(req);
      const budget = actionLimiter.consume(actor.id);
      if (!budget.ok) {
        emitBudgetRejectionAlert({
          route: req.path,
          actorOperatorId: actor.operatorId,
          actorRole: actor.role,
        });
        rejectActionBudget(res, budget.retryAfterSeconds);
        return;
      }
      const pool = getAdminPool();
      if (!pool) throw new AdminDatabaseUnavailableError();
      const exported = await loadAuditExport(pool, actor, req.body);
      const cap = (req.body as { cap?: unknown } | null)?.cap;
      emitAuditExportAlert({
        actorOperatorId: actor.operatorId,
        actorRole: actor.role,
        rowCap: typeof cap === "number" ? cap : null,
      });
      const format = req.query.format;
      if (format === "csv") {
        noStore(res)
          .set("Content-Type", "text/csv; charset=utf-8")
          .set(
            "Content-Disposition",
            'attachment; filename="circles-admin-audit.csv"'
          )
          .send(formatAuditExportCsv(exported.entries));
        return;
      }
      if (format === "ndjson") {
        noStore(res)
          .set("Content-Type", "application/x-ndjson; charset=utf-8")
          .send(formatAuditExportNdjson(exported));
        return;
      }
      noStore(res).json(exported);
    } catch (error) {
      errorResponse(req, res, error);
    }
  });

  app.post("/api/admin/sessions/revoke-others", async (req, res) => {
    if (!actionRequestIsSafe(req, res)) {
      noStore(res)
        .status(403)
        .json({ error: "Administrative request was not accepted" });
      return;
    }
    try {
      const actor = await actorFor(req);
      const budget = actionLimiter.consume(actor.id);
      if (!budget.ok) {
        emitBudgetRejectionAlert({
          route: req.path,
          actorOperatorId: actor.operatorId,
          actorRole: actor.role,
        });
        rejectActionBudget(res, budget.retryAfterSeconds);
        return;
      }
      if (!isEmptySessionRevocationRequest(req.body))
        throw new AdminServiceError(
          400,
          "Session revocation requires an empty request; callers cannot choose a target"
        );
      const pool = getAdminPool();
      if (!pool) throw new AdminDatabaseUnavailableError();
      noStore(res).json(await revokeOtherSessions(pool, actor));
    } catch (error) {
      errorResponse(req, res, error);
    }
  });

  app.post("/api/admin/review-handoffs", async (req, res) => {
    if (!actionRequestIsSafe(req, res)) {
      noStore(res)
        .status(403)
        .json({ error: "Administrative request was not accepted" });
      return;
    }
    try {
      const actor = await actorFor(req);
      const budget = actionLimiter.consume(actor.id);
      if (!budget.ok) {
        emitBudgetRejectionAlert({
          route: req.path,
          actorOperatorId: actor.operatorId,
          actorRole: actor.role,
        });
        rejectActionBudget(res, budget.retryAfterSeconds);
        return;
      }
      const pool = getAdminPool();
      if (!pool) throw new AdminDatabaseUnavailableError();
      noStore(res).json(
        await updateReviewHandoff(
          pool,
          actor,
          req.body,
          req.get("x-request-id") ?? undefined
        )
      );
    } catch (error) {
      errorResponse(req, res, error);
    }
  });

  app.post("/api/admin/native-action", async (req, res) => {
    if (!actionRequestIsSafe(req, res)) {
      noStore(res)
        .status(403)
        .json({ error: "Administrative request was not accepted" });
      return;
    }
    try {
      const actor = await actorFor(req);
      const budget = actionLimiter.consume(actor.id);
      if (!budget.ok) {
        emitBudgetRejectionAlert({
          route: req.path,
          actorOperatorId: actor.operatorId,
          actorRole: actor.role,
        });
        rejectActionBudget(res, budget.retryAfterSeconds);
        return;
      }
      const pool = getAdminPool();
      if (!pool) throw new AdminDatabaseUnavailableError();
      // Sensitive native operations require a fresh presented token, not an
      // administrative configuration step-up window.
      const nativeType = (req.body as { type?: unknown } | undefined)?.type;
      if (typeof nativeType === "string" && requiresNativeStepUp(nativeType)) {
        const stepUpToken = presentedStepUpToken(req);
        if (!stepUpToken)
          throw new AdminServiceError(401, STEP_UP_REQUIRED_MESSAGE);
        await verifyPresentedStepUp(actor, stepUpToken);
      }
      const result = await executeNativeAction(
        pool,
        actor,
        req.body,
        req.get("x-request-id") ?? undefined
      );
      noStore(res)
        .status(result.idempotent ? 200 : 201)
        .json(result);
    } catch (error) {
      errorResponse(req, res, error);
    }
  });

  app.post("/api/admin/action", async (req, res) => {
    if (!actionRequestIsSafe(req, res)) {
      noStore(res)
        .status(403)
        .json({ error: "Administrative request was not accepted" });
      return;
    }
    try {
      const actionType = rawActionType(req.body);
      if (isRetiredLiveAdminActionType(actionType))
        throw new AdminServiceError(
          410,
          retiredLiveAdminActionMessage(actionType)
        );
      // Recorded only when the request carried a verified fresh step-up
      // bearer; the sensitive-action alert then shows whether re-verification
      // accompanied the change.
      let stepUpVerified: true | undefined;
      // Covered by a live window from an earlier verified step-up; used only when
      // no token is presented at all.
      let stepUpWindow: true | undefined;
      // Step-up: sensitive actions require a fresh MFA-proven provider token
      // on the request itself, not just a valid session cookie. Verification
      // happens after authentication so the bearer can be bound to the acting
      // operator's provider identity, not merely accepted as valid for anyone.
      const actor = await actorFor(req);
      const budget = actionLimiter.consume(actor.id);
      if (!budget.ok) {
        emitBudgetRejectionAlert({
          route: req.path,
          actorOperatorId: actor.operatorId,
          actorRole: actor.role,
        });
        rejectActionBudget(res, budget.retryAfterSeconds);
        return;
      }
      const pool = getAdminPool();
      if (!pool) throw new AdminDatabaseUnavailableError();
      const stepUpAction =
        typeof actionType === "string" ? actionType : undefined;
      if (actionRequiresStepUp(stepUpAction)) {
        const stepUpToken = presentedStepUpToken(req);
        if (!stepUpToken) {
          const covered =
            actionMayUseStepUpWindow(stepUpAction) &&
            (await consumeStepUpWindow(
              pool,
              actor.operatorId,
              actor.sessionFingerprint
            ));
          if (!covered)
            throw new AdminServiceError(401, STEP_UP_REQUIRED_MESSAGE);
          stepUpWindow = true;
        }
        if (stepUpToken) {
          await verifyPresentedStepUp(actor, stepUpToken);
          stepUpVerified = true;
        }
      }
      const parsed = parseActionRequest(
        req.body,
        req.get("x-request-id") ?? undefined
      );
      const result = await executeAdminAction(
        pool,
        actor,
        parsed.action,
        parsed.requestId,
        undefined,
        { stepUpVerified, stepUpWindow }
      );
      // A fresh verification on a windowable action opens the window for the related
      // actions that follow. A window-covered request never extends it.
      if (stepUpVerified && actionMayUseStepUpWindow(stepUpAction)) {
        await grantStepUpWindow(
          pool,
          actor.operatorId,
          actor.sessionFingerprint
        );
      }
      noStore(res)
        .status(result.idempotent ? 200 : 201)
        .json({ requestId: parsed.requestId, result });
    } catch (error) {
      errorResponse(req, noStore(res), error);
    }
  });

  app.post("/api/admin/logout", async (req, res) => {
    if (!actionRequestIsSafe(req, res)) {
      noStore(res)
        .status(403)
        .json({ error: "Administrative request was not accepted" });
      return;
    }
    try {
      await sdk.revokeRequestSessions(req);
      noStore(res).json({ success: true });
    } catch (error) {
      errorResponse(req, noStore(res), error);
    }
  });

  app.post("/api/admin/bulk/reports", async (req, res) => {
    if (!actionRequestIsSafe(req, res)) {
      noStore(res)
        .status(403)
        .json({ error: "Administrative request was not accepted" });
      return;
    }
    try {
      const actor = await actorFor(req);
      const budget = actionLimiter.consume(actor.id);
      if (!budget.ok) {
        emitBudgetRejectionAlert({
          route: req.path,
          actorOperatorId: actor.operatorId,
          actorRole: actor.role,
        });
        rejectActionBudget(res, budget.retryAfterSeconds);
        return;
      }
      const pool = getAdminPool();
      if (!pool) throw new AdminDatabaseUnavailableError();
      const result = await bulkResolveReports(
        pool,
        actor,
        req.body,
        isAdminEnforcementReady()
      );
      noStore(res).status(200).json(result);
    } catch (error) {
      errorResponse(req, noStore(res), error);
    }
  });

  app.post("/api/admin/bulk/users", async (req, res) => {
    if (!actionRequestIsSafe(req, res)) {
      noStore(res)
        .status(403)
        .json({ error: "Administrative request was not accepted" });
      return;
    }
    try {
      const actor = await actorFor(req);
      const budget = actionLimiter.consume(actor.id);
      if (!budget.ok) {
        emitBudgetRejectionAlert({
          route: req.path,
          actorOperatorId: actor.operatorId,
          actorRole: actor.role,
        });
        rejectActionBudget(res, budget.retryAfterSeconds);
        return;
      }
      const pool = getAdminPool();
      if (!pool) throw new AdminDatabaseUnavailableError();
      const result = await bulkSetUserStatus(
        pool,
        actor,
        req.body,
        isAdminEnforcementReady()
      );
      noStore(res).status(200).json(result);
    } catch (error) {
      errorResponse(req, noStore(res), error);
    }
  });

  app.get("/api/admin/record-history", async (req, res) => {
    try {
      const actor = await actorFor(req);
      const pool = getAdminPool();
      if (!pool) throw new AdminDatabaseUnavailableError();
      noStore(res).json({
        entries: await loadRecordHistory(pool, actor, {
          kind: req.query.kind,
          id: req.query.id,
        }),
      });
    } catch (error) {
      errorResponse(req, noStore(res), error);
    }
  });

  app.post("/api/admin/bulk/handoffs", async (req, res) => {
    if (!actionRequestIsSafe(req, res)) {
      noStore(res)
        .status(403)
        .json({ error: "Administrative request was not accepted" });
      return;
    }
    try {
      const actor = await actorFor(req);
      const budget = actionLimiter.consume(actor.id);
      if (!budget.ok) {
        emitBudgetRejectionAlert({
          route: req.path,
          actorOperatorId: actor.operatorId,
          actorRole: actor.role,
        });
        rejectActionBudget(res, budget.retryAfterSeconds);
        return;
      }
      const pool = getAdminPool();
      if (!pool) throw new AdminDatabaseUnavailableError();
      noStore(res)
        .status(200)
        .json(await bulkClaimHandoffs(pool, actor, req.body));
    } catch (error) {
      errorResponse(req, noStore(res), error);
    }
  });

  app.get("/api/admin/moderation-history", async (req, res) => {
    try {
      const actor = await actorFor(req);
      const pool = getAdminPool();
      if (!pool) throw new AdminDatabaseUnavailableError();
      const history = await loadModerationHistory(
        pool,
        actor,
        req.query.days,
        req.query.bucket
      );
      noStore(res).json({
        ...history,
        days: fillHistoryDays(history),
      });
    } catch (error) {
      errorResponse(req, noStore(res), error);
    }
  });

  app.get("/api/admin/moderation-history/decisions", async (req, res) => {
    try {
      const actor = await actorFor(req);
      const pool = getAdminPool();
      if (!pool) throw new AdminDatabaseUnavailableError();
      noStore(res).json(
        await loadModerationDecisions(
          pool,
          actor,
          req.query.day,
          req.query.bucket,
          req.query.days
        )
      );
    } catch (error) {
      errorResponse(req, noStore(res), error);
    }
  });

  app.get("/api/admin/saved-views", async (req, res) => {
    try {
      const actor = await actorFor(req);
      const pool = getAdminPool();
      if (!pool) throw new AdminDatabaseUnavailableError();
      noStore(res).json({
        views: viewsVisibleTo(await listSavedViews(pool, actor), actor),
      });
    } catch (error) {
      errorResponse(req, noStore(res), error);
    }
  });

  app.post("/api/admin/saved-views", async (req, res) => {
    if (!actionRequestIsSafe(req, res)) {
      noStore(res)
        .status(403)
        .json({ error: "Administrative request was not accepted" });
      return;
    }
    try {
      const actor = await actorFor(req);
      const budget = actionLimiter.consume(actor.id);
      if (!budget.ok) {
        emitBudgetRejectionAlert({
          route: req.path,
          actorOperatorId: actor.operatorId,
          actorRole: actor.role,
        });
        rejectActionBudget(res, budget.retryAfterSeconds);
        return;
      }
      const pool = getAdminPool();
      if (!pool) throw new AdminDatabaseUnavailableError();
      noStore(res)
        .status(201)
        .json(await createSavedView(pool, actor, req.body));
    } catch (error) {
      errorResponse(req, noStore(res), error);
    }
  });

  app.post("/api/admin/saved-views/delete", async (req, res) => {
    if (!actionRequestIsSafe(req, res)) {
      noStore(res)
        .status(403)
        .json({ error: "Administrative request was not accepted" });
      return;
    }
    try {
      const actor = await actorFor(req);
      const budget = actionLimiter.consume(actor.id);
      if (!budget.ok) {
        emitBudgetRejectionAlert({
          route: req.path,
          actorOperatorId: actor.operatorId,
          actorRole: actor.role,
        });
        rejectActionBudget(res, budget.retryAfterSeconds);
        return;
      }
      const pool = getAdminPool();
      if (!pool) throw new AdminDatabaseUnavailableError();
      const body = req.body as { id?: unknown };
      await deleteSavedView(pool, actor, body?.id);
      noStore(res).json({ ok: true });
    } catch (error) {
      errorResponse(req, noStore(res), error);
    }
  });

  app.post("/api/admin/saved-views/rename", async (req, res) => {
    if (!actionRequestIsSafe(req, res)) {
      noStore(res)
        .status(403)
        .json({ error: "Administrative request was not accepted" });
      return;
    }
    try {
      const actor = await actorFor(req);
      const budget = actionLimiter.consume(actor.id);
      if (!budget.ok) {
        emitBudgetRejectionAlert({
          route: req.path,
          actorOperatorId: actor.operatorId,
          actorRole: actor.role,
        });
        rejectActionBudget(res, budget.retryAfterSeconds);
        return;
      }
      const pool = getAdminPool();
      if (!pool) throw new AdminDatabaseUnavailableError();
      noStore(res).json(await renameSavedView(pool, actor, req.body));
    } catch (error) {
      errorResponse(req, noStore(res), error);
    }
  });

  /**
   * Exact-ID scope confirmation. Public scopes resolve immediately; private ones
   * only confirm when the operator has current scoped authority. Inaccessible
   * private IDs look the same as missing IDs (no metadata leak).
   */
  app.post("/api/admin/scope-discovery", async (req, res) => {
    if (!actionRequestIsSafe(req, res)) {
      noStore(res)
        .status(403)
        .json({ error: "Administrative request was not accepted" });
      return;
    }
    try {
      const actor = await actorFor(req);
      const budget = actionLimiter.consume(actor.id);
      if (!budget.ok) {
        emitBudgetRejectionAlert({
          route: req.path,
          actorOperatorId: actor.operatorId,
          actorRole: actor.role,
        });
        rejectActionBudget(res, budget.retryAfterSeconds);
        return;
      }
      const pool = getAdminPool();
      if (!pool) throw new AdminDatabaseUnavailableError();
      noStore(res).json(
        await discoverExactScope(pool, actor, ENV.appId, req.body)
      );
    } catch (error) {
      errorResponse(req, noStore(res), error);
    }
  });

  app.get("/api/admin/posture", async (req, res) => {
    try {
      const actor = await actorFor(req);
      const pool = getAdminPool();
      if (!pool) throw new AdminDatabaseUnavailableError();
      const posture = await loadSystemPosture(pool, actor);
      // Evaluating on read keeps the debounce tied to real observations. A
      // deployment that wants coverage while nobody is looking should point a
      // scheduler at POST /api/admin/posture/check.
      evaluatePostureAlerts(posture);
      noStore(res).json(posture);
    } catch (error) {
      errorResponse(req, noStore(res), error);
    }
  });

  app.post("/api/admin/posture/check", async (req, res) => {
    // evaluatePostureAlerts has side effects (alert delivery), so this write path
    // carries the same cross-site request guard as every other POST and shares
    // the per-operator action budget.
    if (!actionRequestIsSafe(req, res)) {
      noStore(res)
        .status(403)
        .json({ error: "Administrative request was not accepted" });
      return;
    }
    try {
      const actor = await actorFor(req);
      const budget = actionLimiter.consume(actor.id);
      if (!budget.ok) {
        emitBudgetRejectionAlert({
          route: req.path,
          actorOperatorId: actor.operatorId,
          actorRole: actor.role,
        });
        rejectActionBudget(res, budget.retryAfterSeconds);
        return;
      }
      const pool = getAdminPool();
      if (!pool) throw new AdminDatabaseUnavailableError();
      const alerts = await checkAndAlertPosture(pool, actor);
      noStore(res).json({ alerts });
    } catch (error) {
      errorResponse(req, noStore(res), error);
    }
  });

  // Daily summary for a channel that reads posture on a schedule. Operator
  // authenticated and budgeted like other outbound actions, so it cannot be
  // used to flood the channel. The cross-site guard matches posture/check:
  // a browser on another site must not be able to spend the budget or send
  // the webhook with the operator's cookie.
  app.post("/api/admin/posture/digest", async (req, res) => {
    if (!actionRequestIsSafe(req, res)) {
      noStore(res)
        .status(403)
        .json({ error: "Administrative request was not accepted" });
      return;
    }
    try {
      const actor = await actorFor(req);
      const budget = actionLimiter.consume(actor.id);
      if (!budget.ok) {
        emitBudgetRejectionAlert({
          route: req.path,
          actorOperatorId: actor.operatorId,
          actorRole: actor.role,
        });
        rejectActionBudget(res, budget.retryAfterSeconds);
        return;
      }
      const pool = getAdminPool();
      if (!pool) throw new AdminDatabaseUnavailableError();
      const posture = await loadSystemPosture(pool, actor);
      noStore(res).json({ sent: await sendPostureDigest(posture) });
    } catch (error) {
      errorResponse(req, noStore(res), error);
    }
  });

  registerWorkflowRoutes(app, {
    actorFor,
    getPool: getAdminPool,
    requestIsSafe: actionRequestIsSafe,
    spendBudget: (req, res, actor) => {
      const budget = actionLimiter.consume(actor.id);
      if (budget.ok) return true;
      emitBudgetRejectionAlert({
        route: req.path,
        actorOperatorId: actor.operatorId,
        actorRole: actor.role,
      });
      rejectActionBudget(res, budget.retryAfterSeconds);
      return false;
    },
    fail: (req, res, error) => errorResponse(req, noStore(res), error),
    noStore,
  });

  app.get("/api/admin/readiness", async (req, res) => {
    try {
      const actor = await actorFor(req);
      const pool = getAdminPool();
      if (!pool) throw new AdminDatabaseUnavailableError();
      const readiness = await sourceParityStatus(pool, actor);
      noStore(res)
        .status(readiness.ready ? 200 : 503)
        .json(decorateSourceParity(readiness));
    } catch (error) {
      errorResponse(req, noStore(res), error);
    }
  });
}
