/**
 * How configuration is read (one convention, two sanctioned forms):
 *
 *  1. Server-wide platform values go through the lazily-read `ENV` object below.
 *     No other module reads `process.env` directly for these.
 *  2. Small pure policy helpers (runtime-mode, cookies, client-address,
 *     http-security, admin/config) take an `env: NodeJS.ProcessEnv` parameter
 *     that defaults to `process.env`, so tests can pass a plain object.
 *
 * Values are read at use time, never cached at import.
 */
export const ENV = {
  get appId() {
    return process.env.MANUS_PROJECT_ID ?? "";
  },
  get cookieSecret() {
    return process.env.MANUS_JWT_SECRET ?? "";
  },
  get databaseUrl() {
    return process.env.DATABASE_URL ?? "";
  },
  get oAuthServerUrl() {
    return process.env.MANUS_OAUTH_API_URL ?? "";
  },
  // Preserve the legacy hint when supplied; otherwise roles remain application data.
  get ownerOpenId() {
    return process.env.OWNER_OPEN_ID ?? "";
  },
  /** Only an explicit NODE_ENV=development enables the Vite dev server. */
  get isDevelopment() {
    return process.env.NODE_ENV === "development";
  },
  get port() {
    return process.env.PORT || "3000";
  },
};
