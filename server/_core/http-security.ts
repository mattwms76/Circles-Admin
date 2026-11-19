import { randomBytes } from "node:crypto";
import type { RequestHandler } from "express";
import { trustedAdminPublicHttpsOrigin } from "../admin/config";
import { isPreviewEmbedEnabled, looksLikeProduction } from "./runtime-mode";

export const HTTP_SECURITY_POLICY_VERSION = "2026-11-19.1";
const HSTS_VALUE = "max-age=31536000";

export type HttpSecurityHeaderOptions = {
  env?: NodeJS.ProcessEnv;
  nonce?: () => string;
};

function httpsOrigin(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      url.pathname === "/" &&
      !url.search &&
      !url.hash
      ? url.origin
      : null;
  } catch {
    return null;
  }
}

/**
 * frame-ancestors source list. Default: 'none' (the console cannot be framed).
 * CIRCLES_ADMIN_FRAME_ANCESTORS may list 'self' and/or exact HTTPS origins.
 * The wildcard needed by the hosted Manus Preview is only honoured together
 * with CIRCLES_ADMIN_PREVIEW_EMBED=true (also its default when that flag is set).
 * Anything malformed collapses to 'none'.
 */
export function frameAncestorSources(
  env: NodeJS.ProcessEnv = process.env
): string {
  const preview = isPreviewEmbedEnabled(env);
  const configured = env.CIRCLES_ADMIN_FRAME_ANCESTORS?.trim();
  if (!configured) return preview ? "*" : "'none'";
  const sources: string[] = [];
  for (const token of configured.split(/[\s,]+/).filter(Boolean)) {
    if (token === "'self'") sources.push(token);
    else if (token === "*" && preview) return "*";
    else {
      const origin = httpsOrigin(token);
      if (!origin) return "'none'";
      sources.push(origin);
    }
  }
  return sources.length ? [...new Set(sources)].join(" ") : "'none'";
}

export function contentSecurityPolicy(
  nonce: string,
  env: NodeJS.ProcessEnv = process.env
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
    // Default 'none'. Cross-site embedding (hosted Preview) is an explicit,
    // opt-in deployment decision; see frameAncestorSources.
    `frame-ancestors ${frameAncestorSources(env)}`,
  ].join("; ");
}

/**
 * Applies browser hardening. CSP is on for every production-like process (see
 * looksLikeProduction): only an explicit NODE_ENV of development or test turns
 * it off, because Vite development injects its own HMR resources. HSTS needs a
 * separately trusted public HTTPS configuration and never depends on the
 * upstream connection's req.secure or forwarding headers.
 */
export function createHttpSecurityHeaders(
  options: HttpSecurityHeaderOptions = {}
): RequestHandler {
  const env = options.env ?? process.env;
  const production = looksLikeProduction(env);
  const trustedPublicHttps = trustedAdminPublicHttpsOrigin(env);
  const nonce = options.nonce ?? (() => randomBytes(16).toString("base64"));
  const ancestors = frameAncestorSources(env);

  return (_req, res, next) => {
    res
      .set("X-Circles-Security-Policy", HTTP_SECURITY_POLICY_VERSION)
      .set("X-Content-Type-Options", "nosniff")
      .set("Referrer-Policy", "no-referrer")
      .set(
        "Permissions-Policy",
        "accelerometer=(), camera=(), geolocation=(), gyroscope=(), microphone=(), payment=(), usb=()"
      );
    if (ancestors === "'none'") res.set("X-Frame-Options", "DENY");

    if (production) {
      const requestNonce = nonce();
      res.locals.cspNonce = requestNonce;
      res.set(
        "Content-Security-Policy",
        contentSecurityPolicy(requestNonce, env)
      );
    }
    // HSTS is deliberately plain max-age. includeSubDomains and preload are
    // operator decisions that affect every sibling host and are hard to undo;
    // add them only after the whole domain is HTTPS-only (see README).
    if (trustedPublicHttps) res.set("Strict-Transport-Security", HSTS_VALUE);
    next();
  };
}
