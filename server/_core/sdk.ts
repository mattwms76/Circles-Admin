import { randomBytes } from "node:crypto";
import { AXIOS_TIMEOUT_MS } from "@shared/const";
import axios, { type AxiosInstance } from "axios";
import type { Request } from "express";
import { SignJWT, jwtVerify } from "jose";
import type { User } from "../../drizzle/schema";
import { operatorToLegacyUser } from "../db";
import { ADMIN_SESSION_TTL_MS } from "../admin/config";
import {
  createDurableAdminSession,
  findActiveOperator,
  findDurableAdminSession,
  fingerprintSessionId,
  markOperatorActive,
  requireAdminPool,
} from "../admin/store";
import type { AdminIdentity, AdminOperatorRecord } from "../admin/types";
import {
  cancelAuthIntents,
  claimAuthIntent,
  requestAuthIntents,
} from "./auth-intent";
import { presentedSessionCookies } from "./cookies";
import { ENV } from "./env";
import type {
  ExchangeTokenRequest,
  ExchangeTokenResponse,
  GetUserInfoResponse,
  GetUserInfoWithJwtRequest,
  GetUserInfoWithJwtResponse,
} from "./types/manusTypes";

const EXCHANGE_TOKEN_PATH = "/webdev.v1.WebDevAuthPublicService/ExchangeToken";
const GET_USER_INFO_PATH = "/webdev.v1.WebDevAuthPublicService/GetUserInfo";
const GET_USER_INFO_WITH_JWT_PATH =
  "/webdev.v1.WebDevAuthPublicService/GetUserInfoWithJwt";
const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SUPABASE_ADMIN_SESSION_TTL_MS = 30 * 60 * 1_000;

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0;

export type SessionPayload = { openId: string; appId: string; name: string };
type SignedAdminSession = SessionPayload & {
  sessionId: string;
  expiresAt: Date;
};

export type SupabaseSessionBinding = {
  authUserId: string;
  providerSessionId: string;
  tokenExpiresAt: Date;
};

export type CreateAdminSessionOptions = {
  expiresInMs?: number;
  name?: string;
  /** Browser-generated ID registered before provider work; required for fresh issuance. */
  authIntent?: string;
  /**
   * Present only after the provider Auth /user endpoint validates a Supabase
   * access token. The database helper remains the authority for its mapping.
   */
  supabase?: SupabaseSessionBinding;
};

function operatorFromSupabaseHelper(
  row: Record<string, unknown>
): AdminOperatorRecord | null {
  if (
    typeof row.id !== "string" ||
    typeof row.name !== "string" ||
    typeof row.email !== "string" ||
    typeof row.open_id !== "string" ||
    !["owner", "admin", "moderator", "analyst"].includes(String(row.role)) ||
    row.status !== "active"
  ) {
    return null;
  }
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    openId: row.open_id,
    role: row.role as AdminOperatorRecord["role"],
    status: "active",
    lastActiveAt: null,
  };
}

class OAuthService {
  constructor(private readonly client: AxiosInstance) {}

  async getTokenByCode(
    code: string,
    state: string
  ): Promise<ExchangeTokenResponse> {
    const payload: ExchangeTokenRequest = {
      clientId: ENV.appId,
      grantType: "authorization_code",
      code,
      redirectUri: this.decodeState(state),
    };
    return (
      await this.client.post<ExchangeTokenResponse>(
        EXCHANGE_TOKEN_PATH,
        payload
      )
    ).data;
  }

  async getUserInfoByToken(
    token: ExchangeTokenResponse
  ): Promise<GetUserInfoResponse> {
    return (
      await this.client.post<GetUserInfoResponse>(GET_USER_INFO_PATH, {
        accessToken: token.accessToken,
      })
    ).data;
  }

  private decodeState(state: string): string {
    try {
      const decoded = Buffer.from(state, "base64").toString("utf8");
      const parsed = JSON.parse(decoded) as { redirectUri?: unknown };
      return typeof parsed.redirectUri === "string"
        ? parsed.redirectUri
        : decoded;
    } catch {
      return "";
    }
  }
}

const createOAuthHttpClient = (): AxiosInstance =>
  axios.create({
    baseURL: ENV.oAuthServerUrl,
    timeout: AXIOS_TIMEOUT_MS,
  });

export class AdminAuthenticationError extends Error {
  constructor(message = "Administrative authentication is unavailable") {
    super(message);
    this.name = "AdminAuthenticationError";
  }
}

class SDKServer {
  private readonly client: AxiosInstance;
  private readonly oauthService: OAuthService;

  constructor(client: AxiosInstance = createOAuthHttpClient()) {
    this.client = client;
    this.oauthService = new OAuthService(this.client);
  }

  private deriveLoginMethod(
    platforms: unknown,
    fallback: string | null | undefined
  ): string | null {
    if (fallback && fallback.length > 0) return fallback;
    if (!Array.isArray(platforms)) return null;
    const values = new Set(
      platforms.filter((value): value is string => typeof value === "string")
    );
    if (values.has("REGISTERED_PLATFORM_EMAIL")) return "email";
    if (values.has("REGISTERED_PLATFORM_GOOGLE")) return "google";
    if (values.has("REGISTERED_PLATFORM_APPLE")) return "apple";
    if (
      values.has("REGISTERED_PLATFORM_MICROSOFT") ||
      values.has("REGISTERED_PLATFORM_AZURE")
    )
      return "microsoft";
    if (values.has("REGISTERED_PLATFORM_GITHUB")) return "github";
    return Array.from(values)[0]?.toLowerCase() ?? null;
  }

  async exchangeCodeForToken(
    code: string,
    state: string
  ): Promise<ExchangeTokenResponse> {
    return this.oauthService.getTokenByCode(code, state);
  }

  async getUserInfo(accessToken: string): Promise<GetUserInfoResponse> {
    const data = await this.oauthService.getUserInfoByToken({
      accessToken,
    } as ExchangeTokenResponse);
    const loginMethod = this.deriveLoginMethod(
      (data as { platforms?: unknown }).platforms,
      (data as { platform?: string | null }).platform ?? null
    );
    return {
      ...(data as object),
      platform: loginMethod,
      loginMethod,
    } as GetUserInfoResponse;
  }

  private getSessionSecret(): Uint8Array {
    if (!ENV.cookieSecret || !ENV.appId) throw new AdminAuthenticationError();
    return new TextEncoder().encode(ENV.cookieSecret);
  }

  private async signWithSessionId(
    payload: SessionPayload,
    sessionId: string,
    expiresAt: Date
  ): Promise<string> {
    return new SignJWT({
      openId: payload.openId,
      appId: payload.appId,
      name: payload.name,
    })
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setIssuedAt()
      .setJti(sessionId)
      .setExpirationTime(Math.floor(expiresAt.getTime() / 1_000))
      .sign(this.getSessionSecret());
  }

  /**
   * Compatibility signer for internal scheduled helpers. A token made by this
   * method alone is deliberately not authenticated; admin routes additionally
   * require its fingerprint to be durably authorized in circles_admin.sessions.
   */
  async signSession(
    payload: SessionPayload,
    options: { expiresInMs?: number } = {}
  ): Promise<string> {
    const lifetime = Math.min(
      options.expiresInMs ?? ADMIN_SESSION_TTL_MS,
      ADMIN_SESSION_TTL_MS
    );
    if (!Number.isFinite(lifetime) || lifetime <= 0)
      throw new AdminAuthenticationError();
    return this.signWithSessionId(
      payload,
      randomBytes(32).toString("base64url"),
      new Date(Date.now() + lifetime)
    );
  }

  /** Issues an admin JWT only after the exact provisioned operator is found in the admin DB. */
  async createSessionToken(
    openId: string | null,
    options: CreateAdminSessionOptions = {}
  ): Promise<string> {
    const supabase = options.supabase;
    if (
      (!supabase && !isNonEmptyString(openId)) ||
      (openId !== null && !isNonEmptyString(openId))
    )
      throw new AdminAuthenticationError();

    const now = new Date();
    const requestedLifetime = options.expiresInMs ?? ADMIN_SESSION_TTL_MS;
    if (
      supabase &&
      (!UUID_PATTERN.test(supabase.authUserId) ||
        !UUID_PATTERN.test(supabase.providerSessionId) ||
        !(supabase.tokenExpiresAt instanceof Date) ||
        !Number.isFinite(supabase.tokenExpiresAt.getTime()))
    ) {
      throw new AdminAuthenticationError();
    }
    const providerLifetime = supabase
      ? supabase.tokenExpiresAt.getTime() - now.getTime()
      : undefined;
    const lifetime = Math.min(
      requestedLifetime,
      ADMIN_SESSION_TTL_MS,
      ...(supabase ? [SUPABASE_ADMIN_SESSION_TTL_MS, providerLifetime!] : [])
    );
    if (!Number.isFinite(lifetime) || lifetime <= 0)
      throw new AdminAuthenticationError();
    const pool = requireAdminPool();
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const operator = supabase
        ? await this.lookupSupabaseOperator(client, supabase)
        : await findActiveOperator(client, openId!);
      // Supabase mappings never overwrite a Manus openId. A caller that already
      // has one may request only that exact provisioned operator; the exchange
      // path passes null and receives the helper's database-authoritative value.
      if (!operator || (openId !== null && operator.openId !== openId))
        throw new AdminAuthenticationError(
          "Administrative access is not provisioned"
        );
      const sessionId = randomBytes(32).toString("base64url");
      const expiresAt = new Date(now.getTime() + lifetime);
      const token = await this.signWithSessionId(
        {
          openId: operator.openId,
          appId: ENV.appId,
          name: options.name ?? operator.name,
        },
        sessionId,
        expiresAt
      );
      const fingerprint = fingerprintSessionId(sessionId);
      // Claim and insert share one transaction. Logout locks this exact row,
      // so it either prevents issuance or revokes its committed fingerprint.
      await claimAuthIntent(client, options.authIntent, fingerprint);
      await createDurableAdminSession(client, {
        fingerprint,
        operatorId: operator.id,
        appId: ENV.appId,
        expiresAt,
      });
      if (supabase) {
        await client.query(
          `SELECT circles_admin.bind_supabase_session(
             $1::text, $2::uuid, $3::uuid, $4::timestamptz
           )`,
          [
            fingerprint,
            supabase.authUserId,
            supabase.providerSessionId,
            supabase.tokenExpiresAt,
          ]
        );
      }
      await client.query("COMMIT");
      return token;
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch {
        /* not opened */
      }
      if (error instanceof AdminAuthenticationError) throw error;
      throw new AdminAuthenticationError();
    } finally {
      client.release();
    }
  }

  /**
   * Fixed SECURITY DEFINER helper: validates the owner-provisioned auth UUID
   * mapping and currently live aal2 provider session. Its returned operator is
   * re-read inside the issuance transaction rather than trusting browser data.
   */
  private async lookupSupabaseOperator(
    client: Awaited<ReturnType<ReturnType<typeof requireAdminPool>["connect"]>>,
    binding: SupabaseSessionBinding
  ): Promise<AdminOperatorRecord | null> {
    const result = await client.query(
      `SELECT id::text, name, email, open_id, role, status
       FROM circles_admin.lookup_supabase_operator(
         $1::uuid, $2::uuid, $3::timestamptz
       )
       LIMIT 1`,
      [binding.authUserId, binding.providerSessionId, binding.tokenExpiresAt]
    );
    return result.rows[0] ? operatorFromSupabaseHelper(result.rows[0]) : null;
  }

  private async verifySignedSession(
    token: string | undefined | null
  ): Promise<SignedAdminSession | null> {
    if (!token) return null;
    try {
      const { payload } = await jwtVerify(token, this.getSessionSecret(), {
        algorithms: ["HS256"],
      });
      const { openId, appId, name, jti, exp } = payload as Record<
        string,
        unknown
      >;
      if (
        !isNonEmptyString(openId) ||
        !isNonEmptyString(appId) ||
        appId !== ENV.appId ||
        typeof name !== "string" ||
        !isNonEmptyString(jti) ||
        !SESSION_ID_PATTERN.test(jti) ||
        typeof exp !== "number"
      )
        return null;
      const expiresAt = new Date(exp * 1_000);
      return expiresAt > new Date()
        ? { openId, appId, name, sessionId: jti, expiresAt }
        : null;
    } catch {
      return null;
    }
  }

  async authenticateAdminToken(
    token: string | undefined | null
  ): Promise<AdminIdentity> {
    const signed = await this.verifySignedSession(token);
    if (!signed)
      throw new AdminAuthenticationError("Invalid administrative session");
    try {
      const pool = requireAdminPool();
      const session = await findDurableAdminSession(pool, {
        fingerprint: fingerprintSessionId(signed.sessionId),
        openId: signed.openId,
        appId: signed.appId,
        now: new Date(),
      });
      if (!session || !session.sourceUserId)
        throw new AdminAuthenticationError(
          "Administrative account is not linked to Circles"
        );
      await markOperatorActive(pool, session.id);
      return {
        // Client-side self guards compare AdminActor.id with Circles user IDs.
        // Database authorization always uses operatorId below, never this value.
        id: session.sourceUserId,
        operatorId: session.id,
        email: session.email,
        isPlatformAdmin: session.sourceIsPlatformAdmin,
        name: session.name,
        role: session.role,
        openId: session.openId,
        sessionFingerprint: fingerprintSessionId(signed.sessionId),
        expiresAt: session.expiresAt,
      };
    } catch (error) {
      if (error instanceof AdminAuthenticationError) throw error;
      throw new AdminAuthenticationError();
    }
  }

  async verifySession(
    token: string | undefined | null
  ): Promise<{ openId: string; appId: string; name: string } | null> {
    try {
      const actor = await this.authenticateAdminToken(token);
      return { openId: actor.openId ?? "", appId: ENV.appId, name: actor.name };
    } catch {
      return null;
    }
  }

  private presentedTokens(req: Request): string[] {
    const authorization =
      req.headers.authorization ?? req.headers.Authorization;
    const bearer =
      typeof authorization === "string"
        ? /^Bearer\s+(\S+)$/.exec(authorization)?.[1]
        : undefined;
    return [
      ...new Set(
        [bearer, ...presentedSessionCookies(req)].filter(
          (value): value is string => !!value
        )
      ),
    ];
  }

  async authenticateAdminRequest(req: Request): Promise<AdminIdentity> {
    const authorization =
      req.headers.authorization ?? req.headers.Authorization;
    // Presence, including malformed bearer syntax, is authoritative: never fall through.
    if (authorization !== undefined) {
      const token =
        typeof authorization === "string"
          ? /^Bearer\s+(\S+)$/.exec(authorization)?.[1]
          : undefined;
      if (!token)
        throw new AdminAuthenticationError("Invalid administrative session");
      return this.authenticateAdminToken(token);
    }
    const cookies = presentedSessionCookies(req);
    if (cookies.length > 1)
      throw new AdminAuthenticationError("Ambiguous administrative session");
    if (!cookies.length)
      throw new AdminAuthenticationError(
        "Administrative authentication is required"
      );
    return this.authenticateAdminToken(cookies[0]);
  }

  /**
   * Restores only an already-authorized durable application session. Preview
   * identity assertions do not have an independently verified issuer/audience/
   * purpose contract here, so they must not be converted into application
   * sessions. Fresh credentials continue through the OAuth or Supabase flows.
   */
  async bootstrapAdminSession(
    token: string
  ): Promise<{ token: string; actor: AdminIdentity }> {
    const actor = await this.authenticateAdminToken(token);
    return { token, actor };
  }

  /** Revokes every distinct signed bearer/cookie session presented; revoked fingerprints remain stored until expiry. */
  async revokeRequestSessions(req: Request): Promise<void> {
    const signed = await Promise.all(
      this.presentedTokens(req).map(token => this.verifySignedSession(token))
    );
    const fingerprints = signed
      .filter((item): item is SignedAdminSession => item !== null)
      .map(item => fingerprintSessionId(item.sessionId));
    let intents: string[] = [];
    let invalidIntentMetadata = false;
    try {
      intents = requestAuthIntents(req);
    } catch {
      invalidIntentMetadata = true;
    }
    // Malformed cancellation metadata must not shadow valid presented sessions.
    // Revoke those tokens, but never claim that unknown intentions were fenced.
    if (invalidIntentMetadata && !fingerprints.length)
      throw new AdminAuthenticationError();
    if (!fingerprints.length && !intents.length) return;
    try {
      // One statement/transaction cancels pending intentions and every same-app
      // valid presented bearer/cookie. Invalid/expired cookies never shadow it.
      await cancelAuthIntents(
        requireAdminPool(),
        intents,
        [...new Set(fingerprints)].sort()
      );
      if (invalidIntentMetadata) throw new AdminAuthenticationError();
    } catch {
      throw new AdminAuthenticationError();
    }
  }

  async getUserInfoWithJwt(
    jwtToken: string
  ): Promise<GetUserInfoWithJwtResponse> {
    const payload: GetUserInfoWithJwtRequest = {
      jwtToken,
      projectId: ENV.appId,
    };
    const { data } = await this.client.post<GetUserInfoWithJwtResponse>(
      GET_USER_INFO_WITH_JWT_PATH,
      payload
    );
    const loginMethod = this.deriveLoginMethod(
      (data as { platforms?: unknown }).platforms,
      (data as { platform?: string | null }).platform ?? null
    );
    return {
      ...(data as object),
      platform: loginMethod,
      loginMethod,
    } as GetUserInfoWithJwtResponse;
  }

  /** Legacy tRPC context sees only an already-authorized admin operator, never a mobile user row. */
  async authenticateRequest(req: Request): Promise<AuthenticatedUser> {
    const actor = await this.authenticateAdminRequest(req);
    return operatorToLegacyUser({
      openId: actor.openId ?? "",
      name: actor.name,
      email: actor.email,
      role: actor.role,
    }) as AuthenticatedUser;
  }
}

/** Retained so scheduled task callers continue to compile; admin auth never synthesizes a cron user. */
export type AuthenticatedUser = User & { taskUid?: string; isCron?: boolean };
export const sdk = new SDKServer();
