/**
 * Shared "is this a production-like process?" decision.
 *
 * Fail-closed: only an explicit development or test NODE_ENV relaxes
 * production hardening. A missing, misspelled, or differently-cased value
 * ("prod", "Production", "") is treated as production, so a deployment mistake
 * produces a stricter process rather than an unprotected one.
 */
const RELAXED_ENVIRONMENTS = new Set(["development", "test"]);

type Environment = NodeJS.ProcessEnv;

export function looksLikeProduction(env: Environment = process.env): boolean {
  const value = env.NODE_ENV?.trim().toLowerCase();
  return !value || !RELAXED_ENVIRONMENTS.has(value);
}

/**
 * Cross-site embedding (frame-ancestors * and SameSite=None cookies) exists
 * only for the hosted Manus Preview. It must be switched on explicitly.
 */
export function isPreviewEmbedEnabled(env: Environment = process.env): boolean {
  return env.CIRCLES_ADMIN_PREVIEW_EMBED === "true";
}

/**
 * Break-glass for the legacy Manus OAuth sign-in, which does not enforce the
 * Supabase second factor. Production-like processes refuse that route unless
 * this flag is explicitly "true".
 */
export function isManusOAuthAllowed(env: Environment = process.env): boolean {
  return (
    !looksLikeProduction(env) || env.CIRCLES_ADMIN_ALLOW_MANUS_OAUTH === "true"
  );
}

/** Minimum UTF-8 byte length of the session-signing secret. */
export const MIN_SESSION_SECRET_BYTES = 32;

export function isSessionSecretStrong(secret: string | undefined): boolean {
  return (
    typeof secret === "string" &&
    Buffer.byteLength(secret, "utf8") >= MIN_SESSION_SECRET_BYTES
  );
}
