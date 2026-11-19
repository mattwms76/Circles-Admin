import {
  COOKIE_NAME,
  OAUTH_STATE_COOKIE,
  decodeOAuthState,
} from "@shared/const";
import { parse as parseCookieHeader } from "cookie";
import type { Express, Request, Response } from "express";
import { ADMIN_SESSION_TTL_MS, isAllowedAdminOrigin } from "../admin/config";
import { AdminAuthenticationError, sdk } from "./sdk";
import { getSessionCookieOptions } from "./cookies";
import { withAuthAdmissionWork } from "./rate-limit";
import { isManusOAuthAllowed } from "./runtime-mode";

function queryString(req: Request, key: string): string | undefined {
  return typeof req.query[key] === "string" ? req.query[key] : undefined;
}

function bearer(req: Request): string | undefined {
  const value = req.headers.authorization ?? req.headers.Authorization;
  return typeof value === "string"
    ? /^Bearer\s+(\S+)$/.exec(value)?.[1]
    : undefined;
}

function setSession(
  req: Request,
  res: Response,
  token: string,
  maxAge = ADMIN_SESSION_TTL_MS
): void {
  res.cookie(COOKIE_NAME, token, {
    ...getSessionCookieOptions(req),
    maxAge,
  });
}

function hasAllowedOrigin(req: Request): boolean {
  return isAllowedAdminOrigin(req.get("origin"));
}

/**
 * OAuth is an authorization *candidate* only. createSessionToken checks the
 * provisioned circles_admin operator inside a DB transaction before it issues
 * the cookie; there is no create-user-on-first-login behavior.
 */
export function registerOAuthRoutes(app: Express) {
  app.get("/api/oauth/callback", async (req, res) => {
    // The legacy Manus sign-in does not enforce the Supabase second factor, so
    // production-like processes refuse it unless the operator has explicitly
    // set CIRCLES_ADMIN_ALLOW_MANUS_OAUTH=true (break-glass).
    if (!isManusOAuthAllowed()) {
      res
        .set("Cache-Control", "no-store")
        .status(403)
        .json({ error: "Manus sign-in is disabled in this deployment" });
      return;
    }
    const code = queryString(req, "code");
    const state = queryString(req, "state");
    const expectedNonce = parseCookieHeader(req.headers.cookie ?? "")[
      OAUTH_STATE_COOKIE
    ];
    res.clearCookie(OAUTH_STATE_COOKIE, {
      path: "/",
      secure: true,
      sameSite: "lax",
    });
    if (!code || !state || !expectedNonce) {
      res.status(400).json({ error: "Invalid OAuth state" });
      return;
    }
    const decoded = decodeOAuthState(state);
    let validCallback = false;
    try {
      const callback = new URL(decoded.redirectUri);
      validCallback =
        isAllowedAdminOrigin(callback.origin) &&
        callback.pathname === "/api/oauth/callback" &&
        !callback.search &&
        !callback.hash &&
        !callback.username &&
        !callback.password;
    } catch {
      /* Malformed callback URLs fail closed. */
    }
    if (
      typeof decoded.nonce !== "string" ||
      decoded.nonce !== expectedNonce ||
      !validCallback
    ) {
      res.status(403).json({ error: "Invalid OAuth state" });
      return;
    }
    try {
      await withAuthAdmissionWork(res, async () => {
        const exchange = await sdk.exchangeCodeForToken(code, state);
        const user = await sdk.getUserInfo(exchange.accessToken);
        if (!user.openId) {
          res.status(401).json({ error: "OAuth identity is unavailable" });
          return;
        }
        const token = await sdk.createSessionToken(user.openId, {
          name: user.name ?? "",
        });
        setSession(req, res, token);
        res.redirect(302, "/");
      });
    } catch (error) {
      if (
        error instanceof AdminAuthenticationError &&
        error.message.includes("not provisioned")
      ) {
        res
          .status(403)
          .json({ error: "Administrative access is not provisioned" });
      } else {
        res
          .status(503)
          .json({ error: "Administrative sign-in is temporarily unavailable" });
      }
    }
  });

  app.get("/api/auth/me", async (req, res) => {
    try {
      const actor = await sdk.authenticateAdminRequest(req);
      res.set("Cache-Control", "no-store").json({
        user: {
          id: actor.id,
          name: actor.name,
          role: actor.role,
          openId: actor.openId,
        },
      });
    } catch {
      res.status(401).json({ error: "Not authenticated", user: null });
    }
  });

  // This endpoint only restores an already-valid durable application session.
  // It must not convert an unverified Preview identity assertion into one.
  app.post("/api/auth/session", async (req, res) => {
    if (!hasAllowedOrigin(req) || req.get("x-circles-admin") !== "1") {
      res
        .status(403)
        .json({ error: "Administrative request was not accepted" });
      return;
    }
    const token = bearer(req);
    if (!token) {
      res.status(400).json({ error: "Bearer token required" });
      return;
    }
    try {
      const bootstrapped = await sdk.bootstrapAdminSession(token);
      const maxAge = Math.min(
        ADMIN_SESSION_TTL_MS,
        bootstrapped.actor.expiresAt.getTime() - Date.now()
      );
      if (!Number.isFinite(maxAge) || maxAge <= 0)
        throw new AdminAuthenticationError();
      setSession(req, res, bootstrapped.token, maxAge);
      res.set("Cache-Control", "no-store").json({
        success: true,
        user: {
          id: bootstrapped.actor.id,
          name: bootstrapped.actor.name,
          role: bootstrapped.actor.role,
          openId: bootstrapped.actor.openId,
        },
      });
    } catch {
      res
        .status(401)
        .json({ error: "Administrative session was not accepted" });
    }
  });

  app.post("/api/auth/logout", async (req, res) => {
    if (!hasAllowedOrigin(req) || req.get("x-circles-admin") !== "1") {
      res.status(403).json({ error: "Logout request was not accepted" });
      return;
    }
    try {
      await sdk.revokeRequestSessions(req);
      // Revoke only the request's durable session. A delayed response must not
      // delete a newer login's same-name cookie; revoked cookies fail server auth.
      res.json({ success: true });
    } catch {
      res.status(503).json({ error: "Logout is temporarily unavailable" });
    }
  });
}
