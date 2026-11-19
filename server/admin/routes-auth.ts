import { getSessionCookieOptions } from "../_core/cookies";
import { COOKIE_NAME } from "@shared/const";
import { type Express } from "express";
import { adminDatabaseStatus } from "../db";
import { sdk } from "../_core/sdk";
import { withAuthAdmissionWork } from "../_core/rate-limit";
import {
  exchangeSupabaseAccessToken,
  getSupabaseBrowserConfiguration,
  SupabaseAdminAuthenticationError,
} from "./supabase-auth";
import {
  noStore,
  applyAllowedOrigin,
  actionRequestIsSafe,
  errorResponse,
  actorFor,
} from "./routes-support";

/** Public status, Supabase sign-in exchange, current session and logout. */
export function registerAuthRoutes(app: Express): void {
  app.get("/api/admin/status", (_req, res) => {
    // Public and unauthenticated: report only whether live sign-in is
    // available. Which setting is missing or invalid stays server-side.
    const status = adminDatabaseStatus();
    noStore(res).json({
      configured: status.configured,
      message: status.configured
        ? "Live administration is available"
        : "Live administration is not available. The isolated demo remains available.",
    });
  });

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
    // Rate limiting for this route is the single process-wide admission gate
    // mounted in server/_core/index.ts (createAuthAdmissionGate); there is no
    // second limiter here.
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
      errorResponse(res, error);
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
      errorResponse(res, error);
    }
  });

  app.post("/api/admin/logout", async (req, res) => {
    if (!applyAllowedOrigin(req, res) || req.get("x-circles-admin") !== "1") {
      noStore(res)
        .status(403)
        .json({ error: "Administrative request was not accepted" });
      return;
    }
    try {
      await sdk.revokeRequestSessions(req);
      noStore(res).json({ success: true });
    } catch (error) {
      errorResponse(noStore(res), error);
    }
  });
}
