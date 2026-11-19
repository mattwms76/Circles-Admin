import type { CookieOptions, Request } from "express";
import { isPreviewEmbedEnabled } from "./runtime-mode";

export type SessionSameSite = "lax" | "strict" | "none";

/**
 * SameSite policy for the admin session cookie. Default: Lax. "none" is needed
 * only for the cross-site hosted Preview and is honoured only when
 * CIRCLES_ADMIN_PREVIEW_EMBED=true (which also makes it the default).
 * CIRCLES_ADMIN_COOKIE_SAMESITE may select lax or strict explicitly.
 */
export function sessionSameSite(
  env: NodeJS.ProcessEnv = process.env
): SessionSameSite {
  const preview = isPreviewEmbedEnabled(env);
  const configured = env.CIRCLES_ADMIN_COOKIE_SAMESITE?.trim().toLowerCase();
  if (configured === "strict") return "strict";
  if (configured === "none") return preview ? "none" : "lax";
  if (configured === "lax") return "lax";
  return preview ? "none" : "lax";
}

export function getSessionCookieOptions(
  _req: Request,
  env: NodeJS.ProcessEnv = process.env
): CookieOptions {
  // Always Secure and HttpOnly. The deployment terminates HTTPS in front of
  // this process, so an upstream HTTP request does not weaken the flag.
  return {
    httpOnly: true,
    path: "/",
    sameSite: sessionSameSite(env),
    secure: true,
  };
}
