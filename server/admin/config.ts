// Author: Grok
import { X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { PoolConfig } from "pg";
import type {
  FeatureSettingsAcceptance,
  FeatureSettingsRequirements,
} from "./feature-settings-readiness";

export const ADMIN_SESSION_TTL_MS = 12 * 60 * 60 * 1_000;
export const ADMIN_POOL_MAX = 5;
/** Dedicated console role. The database owner and the mobile runtime are rejected. */
export const ADMIN_RUNTIME_ROLE = "circles_admin_runtime";
const ADMIN_PROJECT_REF = "vvclcsqletcxzoaayqzq";
const SOURCE_SUPABASE_CA_FINGERPRINT =
  "807025ad50d4ed219d2c9c7d299c004f824eb00cf7f65afef607d07b72e6cafa";
const BUNDLED_CA_PATH = fileURLToPath(
  new URL("./certificates/supabase-root-2021.crt", import.meta.url)
);

export class AdminConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AdminConfigurationError";
  }
}

type Environment = NodeJS.ProcessEnv;

function readRequiredUrl(env: Environment): URL {
  const raw = env.CIRCLES_ADMIN_DATABASE_URL;
  if (!raw)
    throw new AdminConfigurationError(
      "Admin database credentials are not configured"
    );
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new AdminConfigurationError(
      "Admin database configuration is invalid"
    );
  }
  if (
    (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") ||
    !parsed.hostname ||
    !parsed.pathname ||
    parsed.pathname === "/" ||
    !parsed.username ||
    !parsed.password
  ) {
    throw new AdminConfigurationError(
      "Admin database configuration is invalid"
    );
  }
  return parsed;
}

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    throw new AdminConfigurationError(
      "Admin database configuration is invalid"
    );
  }
}

function isDedicatedAdminUser(user: string): boolean {
  return (
    user === ADMIN_RUNTIME_ROLE ||
    user === `${ADMIN_RUNTIME_ROLE}.${ADMIN_PROJECT_REF}`
  );
}

function poolMax(value: string | undefined): number {
  if (!value) return ADMIN_POOL_MAX;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 20) {
    throw new AdminConfigurationError(
      "Admin database configuration is invalid"
    );
  }
  return parsed;
}

function loadVerifiedCa(env: Environment): string {
  const configuredPath = env.CIRCLES_ADMIN_CA_PATH;
  const expectedFingerprint = configuredPath
    ? env.CIRCLES_ADMIN_CA_SHA256?.toLowerCase()
    : SOURCE_SUPABASE_CA_FINGERPRINT;
  if (!expectedFingerprint || !/^[a-f0-9]{64}$/.test(expectedFingerprint)) {
    throw new AdminConfigurationError("Admin TLS configuration is invalid");
  }

  let ca: string;
  try {
    ca = readFileSync(configuredPath || BUNDLED_CA_PATH, "utf8");
  } catch {
    throw new AdminConfigurationError("Admin TLS certificate is unavailable");
  }

  try {
    const fingerprint = new X509Certificate(ca).fingerprint256
      .replaceAll(":", "")
      .toLowerCase();
    if (fingerprint !== expectedFingerprint) {
      throw new AdminConfigurationError(
        "Admin TLS certificate verification failed"
      );
    }
  } catch (error) {
    if (error instanceof AdminConfigurationError) throw error;
    throw new AdminConfigurationError(
      "Admin TLS certificate verification failed"
    );
  }
  return ca;
}

/**
 * Returns a node-postgres config without retaining or logging the original DSN.
 * TLS verification is mandatory; `sslmode=no-verify` or a URL query parameter
 * can never turn it off because node-postgres receives explicit TLS options.
 */
export function getAdminPoolConfig(env: Environment = process.env): PoolConfig {
  const parsed = readRequiredUrl(env);
  const port = parsed.port ? Number(parsed.port) : 5432;
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new AdminConfigurationError(
      "Admin database configuration is invalid"
    );
  }
  const database = decode(parsed.pathname.slice(1));
  const user = decode(parsed.username);
  const password = decode(parsed.password);
  if (!database || !isDedicatedAdminUser(user) || !password) {
    throw new AdminConfigurationError(
      "Admin database configuration is invalid"
    );
  }

  return {
    host: parsed.hostname,
    port,
    database,
    user,
    password,
    max: poolMax(env.CIRCLES_ADMIN_POOL_MAX),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    query_timeout: 8_000,
    statement_timeout: 8_000,
    lock_timeout: 8_000,
    idle_in_transaction_session_timeout: 10_000,
    application_name: "circles-admin",
    ssl: {
      ca: loadVerifiedCa(env),
      rejectUnauthorized: true,
      servername: parsed.hostname,
    },
  };
}

/** Public-safe configuration status: it deliberately contains no host, user, or error detail. */
export function getAdminConfigurationStatus(env: Environment = process.env): {
  configured: boolean;
  message: string;
} {
  if (!env.CIRCLES_ADMIN_DATABASE_URL) {
    return {
      configured: false,
      message: "Admin database credentials are not configured",
    };
  }
  try {
    getAdminPoolConfig(env);
    return { configured: true, message: "Admin database is configured" };
  } catch {
    return {
      configured: false,
      message: "Admin database configuration is invalid",
    };
  }
}

function isLoopbackHostname(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "::1" ||
    hostname === "[::1]"
  );
}

function exactOrigin(value: string): string | null {
  try {
    const url = new URL(value);
    const allowedProtocol =
      url.protocol === "https:" ||
      (url.protocol === "http:" && isLoopbackHostname(url.hostname));
    if (
      !allowedProtocol ||
      url.username ||
      url.password ||
      url.pathname !== "/" ||
      url.search ||
      url.hash
    ) {
      return null;
    }
    return url.origin;
  } catch {
    return null;
  }
}

/** The browser origin is explicit deployment configuration, never a reflected Host header. */
export function configuredAdminOrigins(
  env: Environment = process.env
): Set<string> {
  const configured = [
    env.CIRCLES_ADMIN_FRONTEND_ORIGIN,
    ...(env.CIRCLES_ADMIN_FRONTEND_ORIGINS?.split(",") ?? []),
  ];
  const origins = new Set<string>();
  for (const raw of configured) {
    if (!raw) continue;
    const origin = exactOrigin(raw.trim());
    if (origin) origins.add(origin);
  }
  return origins;
}

export function isAllowedAdminOrigin(
  origin: string | undefined,
  env: Environment = process.env
): boolean {
  return !!origin && configuredAdminOrigins(env).has(origin);
}

/**
 * Origins permitted to embed the console in a frame. This is an explicit
 * deployment decision: the console holds live administrative authority, so
 * framing is deny-by-default. Only `CIRCLES_ADMIN_FRAME_ANCESTORS` (a comma
 * separated list of exact https origins) may widen it, and every entry is
 * validated before use. Cross-site Preview embedding must therefore be opted
 * into per deployment instead of being allowed for every site.
 */
export function configuredFrameAncestors(
  env: Environment = process.env
): string[] {
  const entries = (env.CIRCLES_ADMIN_FRAME_ANCESTORS ?? "")
    .split(",")
    .map(value => value.trim())
    .filter(Boolean);
  const allowed: string[] = [];
  for (const entry of entries) {
    const origin = exactOrigin(entry);
    if (!origin) {
      // A malformed entry must never silently degrade to allowing framing.
      throw new Error(
        "CIRCLES_ADMIN_FRAME_ANCESTORS must contain exact https origins"
      );
    }
    allowed.push(origin);
  }
  return ["'self'", ...allowed];
}

/**
 * HSTS is an explicit public deployment decision. It is never inferred from a
 * proxy-facing request, a forwarding header, NODE_ENV, or an internal socket.
 * Requiring membership in the origin allowlist prevents a stray unrelated URL
 * from enabling a persistent browser policy.
 */
export function trustedAdminPublicHttpsOrigin(
  env: Environment = process.env
): string | null {
  const configured = env.CIRCLES_ADMIN_PUBLIC_HTTPS_ORIGIN;
  const origin = configured ? exactOrigin(configured.trim()) : null;
  return origin?.startsWith("https://") &&
    configuredAdminOrigins(env).has(origin)
    ? origin
    : null;
}

/** This flag records an operator’s explicit rollout intent; it does not install a mobile adapter. */
export function isAdminEnforcementReady(
  env: Environment = process.env
): boolean {
  return env.CIRCLES_ADMIN_ENFORCEMENT_READY === "true";
}

/**
 * Server-only review inputs, supplied separately by the authorized deployment
 * review mechanism. Presence is not acceptance: the fresh readiness helper
 * validates exact receipt/independently verified target identity and metadata.
 * No receipt exists in this delivery; absent/malformed inputs remain unaccepted.
 * Never source these values from requests, browser config or fixture evidence.
 */
export function getFeatureSettingsRequirements(
  env: Environment = process.env
): FeatureSettingsRequirements {
  let acceptance: FeatureSettingsAcceptance | null = null;
  const raw = env.CIRCLES_ADMIN_FEATURE_SETTINGS_REVIEWED_RECEIPT_JSON;
  if (raw && raw.length <= 4096) {
    try {
      const parsed: unknown = JSON.parse(raw);
      const keys = [
        "contract",
        "sourceManifestSha256",
        "consumerArtifactSha256",
        "deploymentId",
        "acceptedAt",
        "admissionSemantics",
        "externalStorageSemantics",
      ];
      if (
        parsed &&
        typeof parsed === "object" &&
        !Array.isArray(parsed) &&
        Object.keys(parsed).length === keys.length &&
        keys.every(
          key => typeof (parsed as Record<string, unknown>)[key] === "string"
        )
      ) {
        // Semantic verification belongs to featureSettingsAcceptanceIssues.
        acceptance = parsed as FeatureSettingsAcceptance;
      }
    } catch {
      // Invalid review configuration cannot turn on feature writes.
    }
  }
  const sourceManifestSha256 =
    env.CIRCLES_ADMIN_FEATURE_SETTINGS_VERIFIED_SOURCE_MANIFEST_SHA256;
  const consumerArtifactSha256 =
    env.CIRCLES_ADMIN_FEATURE_SETTINGS_VERIFIED_CONSUMER_ARTIFACT_SHA256;
  const deploymentId =
    env.CIRCLES_ADMIN_FEATURE_SETTINGS_VERIFIED_DEPLOYMENT_ID;
  const expected =
    sourceManifestSha256 && consumerArtifactSha256 && deploymentId
      ? { sourceManifestSha256, consumerArtifactSha256, deploymentId }
      : null;
  return {
    enabled: env.CIRCLES_ADMIN_FEATURE_SETTINGS_ENABLED,
    acceptance,
    expected,
  };
}
