import { randomBytes } from "node:crypto";
import type { RequestHandler } from "express";
import { trustedAdminPublicHttpsOrigin } from "../admin/config";
import { parseFrameAncestorOrigins } from "./frame-ancestors";

export const HTTP_SECURITY_POLICY_VERSION = "2026-11-11.1";
const HSTS_VALUE = "max-age=31536000";

export type HttpSecurityHeaderOptions = {
  env?: NodeJS.ProcessEnv;
  nonce?: () => string;
};

function frameAncestorsDirective(env: NodeJS.ProcessEnv): string {
  return [
    "frame-ancestors 'self'",
    ...parseFrameAncestorOrigins(env.CIRCLES_ADMIN_FRAME_ANCESTORS),
  ].join(" ");
}

function buildContentSecurityPolicy(
  nonce: string,
  frameAncestors: string
): string {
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
    // Profile/media URLs are source data, so preserve HTTPS image hosting while
    // rejecting plaintext image transport. MFA enrollment intentionally uses a
    // transient data URI SVG.
    "img-src 'self' https: data: blob:",
    "connect-src 'self' https://vvclcsqletcxzoaayqzq.supabase.co",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    // Public HTTPS Preview may be embedded only by explicitly approved parents.
    frameAncestors,
  ].join("; ");
}

export function contentSecurityPolicy(
  nonce: string,
  env: NodeJS.ProcessEnv = process.env
): string {
  return buildContentSecurityPolicy(nonce, frameAncestorsDirective(env));
}

/**
 * Applies browser hardening with same-origin framing by default. The full CSP is
 * production-only because Vite development injects HMR resources; a frame-only
 * CSP protects development without restricting those resources. HSTS needs a
 * separately trusted public HTTPS configuration and never depends on req.secure
 * or forwarding headers. Cookie transport policy remains independent.
 */
export function createHttpSecurityHeaders(
  options: HttpSecurityHeaderOptions = {}
): RequestHandler {
  const env = options.env ?? process.env;
  const production = env.NODE_ENV === "production";
  const trustedPublicHttps = trustedAdminPublicHttpsOrigin(env);
  // Parse at construction, before serving requests, and capture the validated
  // policy rather than reflecting Host/Origin/Referer or mutable request input.
  const frameAncestors = frameAncestorsDirective(env);
  const explicitAncestors = frameAncestors !== "frame-ancestors 'self'";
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

    if (explicitAncestors) {
      // XFO cannot express an HTTPS parent allowlist and would contradict CSP.
      res.removeHeader("X-Frame-Options");
    } else {
      res.set("X-Frame-Options", "SAMEORIGIN");
    }
    if (production) {
      const requestNonce = nonce();
      res.locals.cspNonce = requestNonce;
      res.set(
        "Content-Security-Policy",
        buildContentSecurityPolicy(requestNonce, frameAncestors)
      );
    } else {
      res.set("Content-Security-Policy", frameAncestors);
    }
    if (trustedPublicHttps) res.set("Strict-Transport-Security", HSTS_VALUE);
    next();
  };
}
