import type { Request } from "express";

/**
 * Step-up authentication for sensitive administrative actions.
 *
 * A valid session cookie alone is not enough to change who administers the
 * console. operator.save / operator.revoke / settings.update additionally
 * require a fresh Supabase access token presented on the same request,
 * verified through the standard provider path (aal2 enforced). A stolen
 * session cookie or a hijacked browser tab can therefore change settings or
 * revoke operators only if it ALSO holds a live, MFA-proven provider
 * credential — which the attacker does not get from the cookie alone.
 *
 * The client obtains a fresh access token from its Supabase session and sends
 * it in the `x-admin-step-up` header. The token is never persisted by the
 * server; it is verified and discarded per request.
 */
export const STEP_UP_HEADER = "x-admin-step-up";

/** Actions that require step-up verification. */
const STEP_UP_ACTIONS: ReadonlySet<string> = new Set([
  "operator.save",
  "operator.revoke",
  "settings.update",
]);

export function actionRequiresStepUp(actionType: string | undefined): boolean {
  return typeof actionType === "string" && STEP_UP_ACTIONS.has(actionType);
}

export function presentedStepUpToken(req: Request): string | undefined {
  const header = req.get(STEP_UP_HEADER);
  if (typeof header !== "string" || header.length === 0) return undefined;
  // Accept either a raw token or a Bearer-prefixed one for client ergonomics.
  const bearer = /^Bearer\s+(\S+)$/i.exec(header);
  return bearer ? bearer[1] : header;
}

/**
 * A step-up token must be fresher than the session it accompanies: it proves
 * the operator re-verified with the provider (including aal2) moments ago,
 * not merely holds an unexpired token captured up to an hour earlier.
 * Freshness is measured against a genuine re-authentication signal — the
 * token's `auth_time` claim, or the latest MFA `amr` entry timestamp — and
 * NOT the token's `iat`: Supabase re-issues access tokens with a fresh `iat`
 * on refresh without re-running MFA, so `iat` alone cannot prove a recent
 * re-verification. Only when a payload carries neither signal does the
 * verification fall back to the weaker `iat` check.
 */
export const STEP_UP_MAX_AGE_SECONDS = 300;
