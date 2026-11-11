import {
  OAUTH_STATE_COOKIE,
  LOCAL_OAUTH_STATE_COOKIE,
  decodeOAuthState,
} from "@shared/const";
import type { Express, Request, Response, RequestHandler } from "express";
import { ADMIN_SESSION_TTL_MS, isAllowedAdminOrigin } from "../admin/config";
import { AdminAuthenticationError, sdk } from "./sdk";
import {
  cookieValues,
  getSessionCookieOptions,
  isCanonicalLocalHttp,
  sessionCookieName,
} from "./cookies";
import {
  authIntentReadiness,
  beginAuthIntent,
  cancelAuthIntents,
  intentFingerprint,
  requestAuthIntent,
} from "./auth-intent";
import { requireAdminPool } from "../admin/store";
import { withAuthAdmissionWork } from "./rate-limit";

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
  res.cookie(sessionCookieName(req), token, {
    ...getSessionCookieOptions(req),
    maxAge,
  });
}

function hasAllowedOrigin(req: Request): boolean {
  return isAllowedAdminOrigin(req.get("origin"));
}

type OAuthCallbackContext = {
  code: string;
  state: string;
  expectedNonce: string;
  nonceCookie: string;
};
const validatedCallbacks = new WeakMap<Request, OAuthCallbackContext>();
function validateOAuthCallback(
  req: Request,
  res: Response
): OAuthCallbackContext | null {
  res.set("Cache-Control", "no-store");
  const code = queryString(req, "code");
  const state = queryString(req, "state");
  const nonceCookie = isCanonicalLocalHttp(req)
    ? LOCAL_OAUTH_STATE_COOKIE
    : OAUTH_STATE_COOKIE;
  const nonces = cookieValues(req.headers.cookie, nonceCookie);
  const expectedNonce = nonces.length === 1 ? nonces[0] : undefined;
  if (!code || !state || !expectedNonce) {
    res.status(400).json({ error: "Invalid OAuth state" });
    return null;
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
    return null;
  }
  return { code, state, expectedNonce, nonceCookie };
}
/** GET-only and non-consuming: malformed callbacks never spend auth admission. */
export const prevalidateOAuthCallback: RequestHandler = (req, res, next) => {
  if (req.method !== "GET") return next();
  const context = validateOAuthCallback(req, res);
  if (!context) return;
  validatedCallbacks.set(req, context);
  next();
};
export const prevalidateAuthIntentRequest: RequestHandler = (
  req,
  res,
  next
) => {
  if (req.method !== "POST") return next();
  if (
    hasAllowedOrigin(req) &&
    req.get("x-circles-admin") === "1" &&
    req.is("application/json")
  ) {
    res.set("Access-Control-Allow-Origin", req.get("origin")!);
    res.vary("Origin");
    res.set("Access-Control-Allow-Credentials", "true");
    return next();
  }
  res.set("Cache-Control", "no-store").set("Connection", "close");
  res.once("finish", () => {
    if (!req.complete) req.destroy();
  });
  res.status(403).json({ error: "Administrative request was not accepted" });
};

/**
 * OAuth is an authorization *candidate* only. createSessionToken checks the
 * provisioned circles_admin operator inside a DB transaction before it issues
 * the cookie; there is no create-user-on-first-login behavior.
 */
export function registerOAuthRoutes(app: Express) {
  app.get("/api/auth/intent/readiness", async (_req, res) => {
    let readiness = { schema: "circles_auth_intent", version: 1, ready: false };
    try {
      readiness = await authIntentReadiness(requireAdminPool());
    } catch {
      /* fail closed */
    }
    res
      .set("Cache-Control", "no-store")
      .status(readiness.ready ? 200 : 503)
      .json(readiness);
  });
  for (const cancel of [false, true]) {
    app.post(
      cancel ? "/api/auth/intent/cancel" : "/api/auth/intent",
      async (req, res) => {
        res.set("Cache-Control", "no-store");
        if (
          !hasAllowedOrigin(req) ||
          req.get("x-circles-admin") !== "1" ||
          !req.is("application/json")
        ) {
          res
            .status(403)
            .json({ error: "Administrative request was not accepted" });
          return;
        }
        res.set("Access-Control-Allow-Origin", req.get("origin")!);
        res.vary("Origin");
        res.set("Access-Control-Allow-Credentials", "true");
        try {
          const id = requestAuthIntent(req);
          await withAuthAdmissionWork(res, () =>
            cancel
              ? cancelAuthIntents(
                  requireAdminPool(),
                  [intentFingerprint(id)],
                  []
                )
              : beginAuthIntent(requireAdminPool(), id)
          );
          res.json({ success: true });
        } catch {
          res
            .status(503)
            .json({ error: "Administrative sign-in intent is unavailable" });
        }
      }
    );
  }
  app.get("/api/oauth/callback", async (req, res) => {
    const context =
      validatedCallbacks.get(req) ?? validateOAuthCallback(req, res);
    validatedCallbacks.delete(req);
    if (!context) return;
    const { code, state, expectedNonce, nonceCookie } = context;
    // Invalid callbacks must not cancel an unrelated pending sign-in.
    res.clearCookie(nonceCookie, {
      path: "/",
      secure: !isCanonicalLocalHttp(req),
      sameSite: isCanonicalLocalHttp(req) ? "lax" : "none",
    });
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
          authIntent: expectedNonce,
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
      res.json({ success: true });
    } catch {
      res.status(503).json({ error: "Logout is temporarily unavailable" });
    }
  });
}
