import { randomBytes } from "node:crypto";
import type { RequestHandler } from "express";
import {
  configuredFrameAncestors,
  trustedAdminPublicHttpsOrigin,
} from "../admin/config";

export const HTTP_SECURITY_POLICY_VERSION = "2026-11-22.1";
const HSTS_VALUE = "max-age=31536000";

export type HttpSecurityHeaderOptions = {
  env?: NodeJS.ProcessEnv;
  nonce?: () => string;
};

export function contentSecurityPolicy(
  nonce: string,
  frameAncestors: string[] = ["'self'"]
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
    // Source media is written only as same-origin /manus-storage/ keys or one
    // of the fixed starter images on files.manuscdn.com (the source app
    // rejects user-provided absolute URLs at write time), so image loading is
    // allowlisted to exactly those origins instead of any HTTPS host. MFA
    // enrollment intentionally uses a transient data URI SVG.
    "img-src 'self' https://files.manuscdn.com data:",
    // Violation reports are the smoke alarm: a blocked directive means either
    // an attempted bypass or a data-contract drift from the policy, and both
    // deserve a durable log line. report-uri is deprecated but is the only
    // channel Safari/WebKit implement; report-to covers Chromium. The
    // reporting endpoint only logs and never mutates.
    "report-uri /api/csp-report",
    "report-to csp-endpoint",
    "connect-src 'self' https://vvclcsqletcxzoaayqzq.supabase.co",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    // The console holds live administrative authority, so framing is
    // deny-by-default. Cross-site Preview embedding must be opted into per
    // deployment through CIRCLES_ADMIN_FRAME_ANCESTORS; any site can frame the
    // console under a `*` policy, which permits clickjacking of revoke-others,
    // handoff claims and native actions even though CSRF tokens and custom
    // headers stop forged requests.
    `frame-ancestors ${frameAncestors.join(" ")}`,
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
      const policy = contentSecurityPolicy(
        requestNonce,
        configuredFrameAncestors(env)
      );
      res.set("Reporting-Endpoints", 'csp-endpoint="/api/csp-report"');
      // Report-Only rollout: set CIRCLES_ADMIN_CSP_REPORT_ONLY=1 to observe
      // violations for a bounded period without enforcing, then remove the
      // flag. Enforcement is the default.
      const reportOnly = env.CIRCLES_ADMIN_CSP_REPORT_ONLY === "1";
      res.set(
        reportOnly
          ? "Content-Security-Policy-Report-Only"
          : "Content-Security-Policy",
        policy
      );
    }
    if (trustedPublicHttps) res.set("Strict-Transport-Security", HSTS_VALUE);
    next();
  };
}
