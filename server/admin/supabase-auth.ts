// Author: Grok
import { adminDatabaseStatus } from "../db";
import { AdminAuthenticationError, sdk } from "../_core/sdk";
import { STEP_UP_MAX_AGE_SECONDS } from "./step-up";
import { configuredAdminOrigins } from "./config";
import type { AdminIdentity } from "./types";

export const SUPABASE_ADMIN_PROJECT_URL =
  "https://vvclcsqletcxzoaayqzq.supabase.co";
const SUPABASE_AUTH_ISSUER = `${SUPABASE_ADMIN_PROJECT_URL}/auth/v1`;
const SUPABASE_USER_ENDPOINT = `${SUPABASE_AUTH_ISSUER}/user`;
const MAX_ACCESS_TOKEN_LENGTH = 16 * 1024;
const SUPABASE_USER_TIMEOUT_MS = 5_000;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type Environment = NodeJS.ProcessEnv;
type FetchImplementation = typeof fetch;

type SupabaseUser = {
  id: string;
  is_anonymous?: unknown;
};

type SupabaseClaims = {
  iss: string;
  aud: string | string[];
  sub: string;
  session_id: string;
  exp: number;
  iat: number;
  role: string;
  aal: string;
  // Optional provider data remains untrusted in shape after decoding. Missing
  // or malformed AMR cannot establish recent MFA for a sensitive action.
  amr?: unknown;
};

export type SupabaseProviderSession = {
  authUserId: string;
  providerSessionId: string;
  tokenExpiresAt: Date;
};

export type SupabaseBrowserConfiguration = {
  enabled: boolean;
  url: string | null;
  publishableKey: string | null;
  requireMfa: true;
};

export class SupabaseAdminAuthenticationError extends Error {
  constructor() {
    super("Supabase administrator authentication was not accepted");
    this.name = "SupabaseAdminAuthenticationError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactProjectUrl(value: string | undefined): string | null {
  return value === SUPABASE_ADMIN_PROJECT_URL
    ? SUPABASE_ADMIN_PROJECT_URL
    : null;
}

function base64UrlJson(value: string): Record<string, unknown> | null {
  try {
    const decoded = Buffer.from(value, "base64url").toString("utf8");
    const parsed: unknown = JSON.parse(decoded);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Supabase publishable keys may be either the current opaque sb_publishable_
 * form or legacy public JWTs. Legacy JWTs are public credentials; decoding
 * them here checks only their documented anon role and is never token trust.
 */
export function isValidSupabasePublishableKey(
  value: string | undefined
): boolean {
  if (!value || value.length > 8 * 1024 || value.startsWith("sb_secret_"))
    return false;
  if (/^sb_publishable_[A-Za-z0-9_-]+$/.test(value)) return true;

  const parts = value.split(".");
  if (parts.length !== 3 || parts.some(part => !part)) return false;
  const payload = base64UrlJson(parts[1]!);
  return payload?.role === "anon";
}

function providerCredentials(
  env: Environment
): { url: string; publishableKey: string } | null {
  const url = exactProjectUrl(env.CIRCLES_ADMIN_SUPABASE_URL);
  const publishableKey = env.CIRCLES_ADMIN_SUPABASE_PUBLISHABLE_KEY;
  return url && isValidSupabasePublishableKey(publishableKey)
    ? { url, publishableKey: publishableKey! }
    : null;
}

/**
 * This intentionally exposes only the fixed public project address and public
 * browser key. "enabled" is false until both provider configuration and the
 * isolated admin database configuration are present; it is not a readiness or
 * connectivity claim.
 */
export function getSupabaseBrowserConfiguration(
  env: Environment = process.env,
  databaseConfigured = adminDatabaseStatus().configured,
  originConfigured = configuredAdminOrigins(env).size > 0
): SupabaseBrowserConfiguration {
  const url = exactProjectUrl(env.CIRCLES_ADMIN_SUPABASE_URL);
  const publishableKey = isValidSupabasePublishableKey(
    env.CIRCLES_ADMIN_SUPABASE_PUBLISHABLE_KEY
  )
    ? env.CIRCLES_ADMIN_SUPABASE_PUBLISHABLE_KEY!
    : null;
  const configured = !!url && !!publishableKey;
  return {
    enabled: configured && databaseConfigured && originConfigured,
    url: configured ? url : null,
    publishableKey: configured ? publishableKey : null,
    requireMfa: true,
  };
}

function decodeTrustedAccessToken(token: string): SupabaseClaims | null {
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some(part => !part)) return null;
  const claims = base64UrlJson(parts[1]!);
  if (
    !claims ||
    typeof claims.iss !== "string" ||
    (typeof claims.aud !== "string" &&
      !(
        Array.isArray(claims.aud) &&
        claims.aud.every(
          (audience): audience is string => typeof audience === "string"
        )
      )) ||
    typeof claims.sub !== "string" ||
    typeof claims.session_id !== "string" ||
    typeof claims.exp !== "number" ||
    typeof claims.iat !== "number" ||
    typeof claims.role !== "string" ||
    typeof claims.aal !== "string"
  ) {
    return null;
  }
  return claims as SupabaseClaims;
}

function hasAuthenticatedAudience(audience: string | string[]): boolean {
  return typeof audience === "string"
    ? audience === "authenticated"
    : audience.includes("authenticated");
}

function isValidProviderSession(
  claims: SupabaseClaims,
  user: SupabaseUser,
  now: Date
): boolean {
  if (
    claims.iss !== SUPABASE_AUTH_ISSUER ||
    !hasAuthenticatedAudience(claims.aud) ||
    !UUID_PATTERN.test(claims.sub) ||
    !UUID_PATTERN.test(claims.session_id) ||
    !Number.isFinite(claims.exp) ||
    !Number.isFinite(claims.iat) ||
    claims.iat < 0 ||
    claims.iat > now.getTime() / 1_000 + 60 ||
    claims.iat >= claims.exp ||
    claims.exp <= now.getTime() / 1_000 ||
    claims.role !== "authenticated" ||
    claims.aal !== "aal2" ||
    !UUID_PATTERN.test(user.id) ||
    user.id !== claims.sub ||
    user.is_anonymous === true
  ) {
    return false;
  }
  return true;
}

export type VerifySupabaseAccessTokenOptions = {
  env?: Environment;
  fetchImplementation?: FetchImplementation;
  now?: () => Date;
  timeoutMs?: number;
};

/**
 * The exact project Auth /user endpoint performs Supabase's official online
 * JWT validation (including HS256 and asymmetric signing modes). Only after a
 * successful trusted response do we decode claims for the local invariants.
 */
export async function verifySupabaseAccessToken(
  accessToken: unknown,
  options: VerifySupabaseAccessTokenOptions = {}
): Promise<SupabaseProviderSession> {
  if (
    typeof accessToken !== "string" ||
    accessToken.length === 0 ||
    accessToken.length > MAX_ACCESS_TOKEN_LENGTH
  ) {
    throw new SupabaseAdminAuthenticationError();
  }

  const credentials = providerCredentials(options.env ?? process.env);
  if (!credentials) throw new SupabaseAdminAuthenticationError();

  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    options.timeoutMs ?? SUPABASE_USER_TIMEOUT_MS
  );
  let body: unknown;
  try {
    const response = await (options.fetchImplementation ?? fetch)(
      SUPABASE_USER_ENDPOINT,
      {
        method: "GET",
        headers: {
          apikey: credentials.publishableKey,
          authorization: `Bearer ${accessToken}`,
        },
        redirect: "error",
        signal: controller.signal,
      }
    );
    if (!response.ok) throw new Error("Supabase Auth user endpoint rejected");
    body = await response.json();
  } catch {
    throw new SupabaseAdminAuthenticationError();
  } finally {
    clearTimeout(timeout);
  }

  if (!isRecord(body) || typeof body.id !== "string")
    throw new SupabaseAdminAuthenticationError();

  // Provider validation above is deliberately complete before this unverified
  // local decoding step. The claims are checked again for application policy.
  const claims = decodeTrustedAccessToken(accessToken);
  const now = (options.now ?? (() => new Date()))();
  if (!claims || !isValidProviderSession(claims, body as SupabaseUser, now))
    throw new SupabaseAdminAuthenticationError();

  const tokenExpiresAt = new Date(claims.exp * 1_000);
  if (Number.isNaN(tokenExpiresAt.getTime()))
    throw new SupabaseAdminAuthenticationError();
  return {
    authUserId: claims.sub,
    providerSessionId: claims.session_id,
    tokenExpiresAt,
  };
}

export type SupabaseStepUpVerification = {
  authUserId: string;
  providerSessionId: string;
  /** Expiry of the provider access token that carried the verification. */
  tokenExpiresAt: Date;
  /** Timestamp of the qualifying MFA event, not the JWT's issuance time. */
  issuedAt: Date;
};

/**
 * Supabase's MFA guide documents `totp` as an additional-factor AMR method
 * with an epoch-seconds event timestamp. No other method, JWT `iat`, or
 * undocumented `auth_time` semantics supply recent-MFA evidence here.
 * See docs/recent-mfa-contract.md for official sources and rollout gates.
 */
function stepUpFreshnessEpochSeconds(
  claims: SupabaseClaims,
  nowEpochSeconds: number
): number | null {
  if (!Array.isArray(claims.amr) || !Number.isFinite(nowEpochSeconds))
    return null;

  let latestMfaTimestamp: number | null = null;
  for (const entry of claims.amr) {
    if (
      !isRecord(entry) ||
      typeof entry.method !== "string" ||
      typeof entry.timestamp !== "number" ||
      !Number.isFinite(entry.timestamp)
    ) {
      return null;
    }
    if (entry.method !== "totp") continue;
    // Reject impossible MFA evidence rather than letting a future or malformed
    // MFA entry hide beside another otherwise qualifying event. No clock-skew
    // allowance applies to the MFA timestamp (unlike JWT issuance validation).
    if (entry.timestamp < 0 || entry.timestamp > nowEpochSeconds) return null;
    latestMfaTimestamp = Math.max(latestMfaTimestamp ?? 0, entry.timestamp);
  }
  return latestMfaTimestamp;
}

/**
 * Verifies a bearer presented only to authorize one sensitive action. It runs
 * the exact same provider and claim checks as sign-in, then additionally
 * requires a documented `totp` AMR event within STEP_UP_MAX_AGE_SECONDS.
 * Missing evidence fails closed; neither refreshable `iat` nor `auth_time`
 * can substitute for that MFA event. Future timestamps are never accepted.
 * The bearer is never stored, returned, or exchanged for an application
 * session.
 */
export async function verifySupabaseStepUpToken(
  accessToken: unknown,
  options: VerifySupabaseAccessTokenOptions = {}
): Promise<SupabaseStepUpVerification> {
  const providerSession = await verifySupabaseAccessToken(accessToken, options);
  // Provider validation is complete, so decoding the same bearer for its
  // MFA evidence is safe; the claim invariants were already enforced above.
  const claims = decodeTrustedAccessToken(accessToken as string);
  const now = (options.now ?? (() => new Date()))();
  const freshness = claims
    ? stepUpFreshnessEpochSeconds(claims, now.getTime() / 1_000)
    : null;
  const issuedAt = freshness !== null ? new Date(freshness * 1_000) : null;
  if (
    !issuedAt ||
    !Number.isFinite(issuedAt.getTime()) ||
    !Number.isFinite(now.getTime()) ||
    now.getTime() < issuedAt.getTime() ||
    now.getTime() - issuedAt.getTime() > STEP_UP_MAX_AGE_SECONDS * 1_000
  ) {
    throw new SupabaseAdminAuthenticationError();
  }
  return {
    authUserId: providerSession.authUserId,
    providerSessionId: providerSession.providerSessionId,
    tokenExpiresAt: providerSession.tokenExpiresAt,
    issuedAt,
  };
}

export type SupabaseSessionExchange = {
  token: string;
  actor: AdminIdentity;
};

/**
 * Exchanges a provider bearer only for the existing application cookie. The
 * provider bearer is never returned, persisted by this module, or accepted by
 * the Circles Admin bearer authentication path.
 */
/**
 * Verifies a provider bearer without exchanging it for a durable session.
 *
 * The step-up dialog used to run the full exchange, so every re-verification
 * minted another durable session and left the previous one live: sessions piled
 * up and a hijacked tab accumulated them. Step-up only needs to prove the
 * provider identity right now, so it verifies and returns the actor, and the
 * caller keeps using the session it already has.
 */
export async function verifySupabaseBearerOnly(
  accessToken: unknown,
  /** Injectable for tests; production always uses the real provider path. */
  verify: typeof verifySupabaseStepUpToken = verifySupabaseStepUpToken
): Promise<SupabaseStepUpVerification> {
  const publicConfig = getSupabaseBrowserConfiguration();
  if (!publicConfig.enabled) throw new SupabaseAdminAuthenticationError();
  return verify(accessToken);
}

export async function exchangeSupabaseAccessToken(
  accessToken: unknown
): Promise<SupabaseSessionExchange> {
  const publicConfig = getSupabaseBrowserConfiguration();
  if (!publicConfig.enabled) throw new SupabaseAdminAuthenticationError();

  const providerSession = await verifySupabaseAccessToken(accessToken);
  try {
    const token = await sdk.createSessionToken(null, {
      supabase: providerSession,
    });
    const actor = await sdk.authenticateAdminToken(token);
    return { token, actor };
  } catch (error) {
    if (error instanceof AdminAuthenticationError)
      throw new SupabaseAdminAuthenticationError();
    throw new SupabaseAdminAuthenticationError();
  }
}
