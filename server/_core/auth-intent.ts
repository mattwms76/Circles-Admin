import type { Request } from "express";
import {
  AUTH_INTENT_HEADER,
  AUTH_INTENTS_HEADER,
  AUTH_INTENT_LIMIT,
  validAuthIntent,
} from "@shared/auth-intent";
import { OAUTH_STATE_COOKIE, LOCAL_OAUTH_STATE_COOKIE } from "@shared/const";
import type { AdminQueryClient } from "../admin/types";
import { fingerprintSessionId } from "../admin/store";
import { cookieValues, isCanonicalLocalHttp } from "./cookies";
import { ENV } from "./env";

export const AUTH_INTENT_SCHEMA = "circles_auth_intent";
export const AUTH_INTENT_SCHEMA_VERSION = 1;
export class AuthIntentUnavailableError extends Error {
  constructor() {
    super("Administrative sign-in intent is unavailable");
    this.name = "AuthIntentUnavailableError";
  }
}
export function intentFingerprint(value: unknown): string {
  if (!validAuthIntent(value)) throw new AuthIntentUnavailableError();
  return fingerprintSessionId(value.toLowerCase());
}
export function requestAuthIntent(req: Request): string {
  const id = req.headers[AUTH_INTENT_HEADER];
  if (!validAuthIntent(id)) throw new AuthIntentUnavailableError();
  return id;
}
export function requestAuthIntents(req: Request): string[] {
  const value = req.headers[AUTH_INTENTS_HEADER];
  if (value !== undefined && typeof value !== "string")
    throw new AuthIntentUnavailableError();
  const ids = value ? value.split(",") : [];
  // Logout also cancels a pending OAuth login after navigation/reload.
  ids.push(
    ...cookieValues(req.headers.cookie, OAUTH_STATE_COOKIE).filter(
      validAuthIntent
    )
  );
  if (isCanonicalLocalHttp(req))
    ids.push(
      ...cookieValues(req.headers.cookie, LOCAL_OAUTH_STATE_COOKIE).filter(
        validAuthIntent
      )
    );
  if (
    new Set(ids).size > AUTH_INTENT_LIMIT ||
    ids.some(id => !validAuthIntent(id))
  )
    throw new AuthIntentUnavailableError();
  return [...new Set(ids.map(id => intentFingerprint(id)))].sort();
}
export async function beginAuthIntent(
  query: AdminQueryClient,
  id: string
): Promise<void> {
  if (!ENV.appId) throw new AuthIntentUnavailableError();
  const result = await query.query(
    "SELECT circles_auth_intent.begin_intent($1::text, $2::text) AS accepted LIMIT 1",
    [ENV.appId, intentFingerprint(id)]
  );
  if (result.rows[0]?.accepted !== true) throw new AuthIntentUnavailableError();
}
/** Must use the same transaction/client as session insertion and provider binding. */
export async function claimAuthIntent(
  query: AdminQueryClient,
  id: unknown,
  sessionFingerprint: string
): Promise<void> {
  const result = await query.query(
    "SELECT circles_auth_intent.claim_intent($1::text, $2::text, $3::text) AS accepted LIMIT 1",
    [ENV.appId, intentFingerprint(id), sessionFingerprint]
  );
  if (result.rows[0]?.accepted !== true) throw new AuthIntentUnavailableError();
}
export async function cancelAuthIntents(
  query: AdminQueryClient,
  intents: readonly string[],
  sessions: readonly string[]
): Promise<void> {
  if (!ENV.appId) throw new AuthIntentUnavailableError();
  const result = await query.query(
    "SELECT circles_auth_intent.cancel_intents($1::text, $2::text[], $3::text[]) AS accepted LIMIT 1",
    [ENV.appId, intents, sessions]
  );
  if (result.rows[0]?.accepted !== true) throw new AuthIntentUnavailableError();
}
/** Auth readiness is separate from native/application schema health. No private rows. */
export async function authIntentReadiness(
  query: AdminQueryClient
): Promise<{ schema: string; version: number; ready: boolean }> {
  try {
    const result = await query.query(
      "SELECT circles_auth_intent.health() AS ready LIMIT 1"
    );
    return {
      schema: AUTH_INTENT_SCHEMA,
      version: AUTH_INTENT_SCHEMA_VERSION,
      ready: result.rows[0]?.ready === true,
    };
  } catch {
    return {
      schema: AUTH_INTENT_SCHEMA,
      version: AUTH_INTENT_SCHEMA_VERSION,
      ready: false,
    };
  }
}
