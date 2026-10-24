import { randomBytes } from "node:crypto";
import { AXIOS_TIMEOUT_MS, COOKIE_NAME } from "@shared/const";
import { ForbiddenError } from "@shared/_core/errors";
import axios, { type AxiosInstance } from "axios";
import { parse as parseCookieHeader } from "cookie";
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
  revokeDurableAdminSessions,
} from "../admin/store";
import type { AdminIdentity } from "../admin/types";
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

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0;

export type SessionPayload = { openId: string; appId: string; name: string };
type SignedAdminSession = SessionPayload & {
  sessionId: string;
  expiresAt: Date;
};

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
    openId: string,
    options: { expiresInMs?: number; name?: string } = {}
  ): Promise<string> {
    if (!isNonEmptyString(openId)) throw new AdminAuthenticationError();
    const lifetime = Math.min(
      options.expiresInMs ?? ADMIN_SESSION_TTL_MS,
      ADMIN_SESSION_TTL_MS
    );
    if (!Number.isFinite(lifetime) || lifetime <= 0)
      throw new AdminAuthenticationError();
    const pool = requireAdminPool();
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const operator = await findActiveOperator(client, openId);
      if (!operator)
        throw new AdminAuthenticationError(
          "Administrative access is not provisioned"
        );
      const sessionId = randomBytes(32).toString("base64url");
      const expiresAt = new Date(Date.now() + lifetime);
      const token = await this.signWithSessionId(
        { openId, appId: ENV.appId, name: options.name ?? operator.name },
        sessionId,
        expiresAt
      );
      await createDurableAdminSession(client, {
        fingerprint: fingerprintSessionId(sessionId),
        operatorId: operator.id,
        appId: ENV.appId,
        expiresAt,
      });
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
    const cookie = req.headers.cookie
      ? parseCookieHeader(req.headers.cookie)[COOKIE_NAME]
      : undefined;
    return [
      ...new Set([bearer, cookie].filter((value): value is string => !!value)),
    ];
  }

  async authenticateAdminRequest(req: Request): Promise<AdminIdentity> {
    const tokens = this.presentedTokens(req);
    if (!tokens.length)
      throw new AdminAuthenticationError(
        "Administrative authentication is required"
      );
    // A supplied bearer is authoritative. Do not silently fall back to a cookie
    // if a caller accidentally or maliciously provides an invalid bearer.
    return this.authenticateAdminToken(tokens[0]);
  }

  /** Preview bootstrap exchanges a provider-signed identity for a new, 12-hour durable admin session. */
  async bootstrapAdminSession(
    previewBearer: string
  ): Promise<{ token: string; actor: AdminIdentity }> {
    const signed = await this.verifySignedSession(previewBearer);
    if (!signed) throw new AdminAuthenticationError("Invalid Preview session");
    const token = await this.createSessionToken(signed.openId, {
      name: signed.name,
      expiresInMs: ADMIN_SESSION_TTL_MS,
    });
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
    if (!fingerprints.length) return;
    try {
      await revokeDurableAdminSessions(requireAdminPool(), fingerprints);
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
