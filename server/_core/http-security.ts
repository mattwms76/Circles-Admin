import { randomBytes } from "node:crypto";
import type { RequestHandler } from "express";
import { trustedAdminPublicHttpsOrigin } from "../admin/config";

export const HTTP_SECURITY_POLICY_VERSION = "2026-11-22.1";
const HSTS_VALUE = "max-age=31536000";

export type HttpSecurityHeaderOptions = {
  env?: NodeJS.ProcessEnv;
  nonce?: () => string;
};

export function contentSecurityPolicy(nonce: string): string {
  return [
    "default-src 'self'",
    // The application bootstrap and compiled application scripts are same-origin;
    // the per-response nonce permits an intentionally reviewed inline bootstrap
    // if one is introduced without enabling unsafe-inline.
    `script-src 'self' 'nonce-${nonce}'`,
    "script-src-attr 'none'",
    "style-src 'self' https://fonts.googleapis.com",
    // React, Recharts, and Radix render reviewed UI values as style attributes
    // (for example dynamic swatch colors). CSP cannot nonce those attributes,
    // so allow only attributes; style elements still require same-origin or a
    // future explicit nonce/hash policy. Treat user-controlled CSS values as
    // untrusted and never widen script-src with unsafe-inline or unsafe-eval.
    "style-src-attr 'unsafe-inline'",
    "font-src 'self' https://fonts.gstatic.com",
    // Media attachment references are validated at write time to a canonical
    // relative managed-URL path (same-origin) or one of the explicit trusted
    // starter asset URLs on files.manuscdn.com; arbitrary absolute image hosts
    // are never persisted, so the policy need not accept them. A crafted record
    // therefore cannot turn the panel into a tracking-pixel beacon. MFA
    // enrollment intentionally uses a transient data URI SVG.
    "img-src 'self' https://files.manuscdn.com data: blob:",
    "connect-src 'self' https://vvclcsqletcxzoaayqzq.supabase.co",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    // Preview is deliberately embedded cross-site. Do not replace this with
    // X-Frame-Options or a self/none frame-ancestors directive.
    "frame-ancestors *",
  ].join("; ");
}

/**
 * Applies browser hardening that is compatible with cross-site Preview. CSP is
 * production-only because Vite development injects its own HMR resources. HSTS
 * needs a separately trusted public HTTPS configuration and never depends on
 * the upstream connection's req.secure or forwarding headers.
 */
export function createHttpSecurityHeaders(
  options: HttpSecurityHeaderOptions = {}
): RequestHandler {
  const env = options.env ?? process.env;
  const production = env.NODE_ENV === "production";
  const trustedPublicHttps = trustedAdminPublicHttpsOrigin(env);
  const nonce = options.nonce ?? (() => randomBytes(16).toString("base64"));

  return (_req, res, next) => {
    res
      .set("X-Circles-Security-Policy", HTTP_SECURITY_POLICY_VERSION)
      .set("X-Content-Type-Options", "nosniff")
      .set("Referrer-Policy", "no-referrer")
      .set(
        "Permissions-Policy",
        "accelerometer=(), camera=(), geolocation=(), gyroscope=(), microphone=(), payment=(), usb=()"
      );

    if (production) {
      const requestNonce = nonce();
      res.locals.cspNonce = requestNonce;
      res.set("Content-Security-Policy", contentSecurityPolicy(requestNonce));
    }
    if (trustedPublicHttps) res.set("Strict-Transport-Security", HSTS_VALUE);
    next();
  };
}
