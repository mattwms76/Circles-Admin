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

type StepUpQueryable = {
  query: (
    text: string,
    values: unknown[]
  ) => Promise<{ rows: Array<Record<string, unknown>> }>;
};

/**
 * Step-up windows. A verified step-up for one of these actions opens a short
 * window in which the same session may run a few more of them without
 * re-verifying. The window is deliberately narrow:
 *
 * - Only operator.save and settings.update qualify. operator.revoke is
 *   excluded: removing an operator always needs a fresh provider token.
 * - It is bound to one operator and one session fingerprint, so a stolen cookie
 *   from another session gains nothing from it.
 * - It lasts STEP_UP_WINDOW_SECONDS and covers at most STEP_UP_WINDOW_USES
 *   further actions, whichever ends first. Using it never extends it.
 * - A request that presents a token is always verified in full; the window is
 *   only ever used when no token is presented at all.
 */
export const STEP_UP_WINDOW_ACTIONS: ReadonlySet<string> = new Set([
  "operator.save",
  "settings.update",
]);
export const STEP_UP_WINDOW_SECONDS = 300;
export const STEP_UP_WINDOW_USES = 3;

export function actionMayUseStepUpWindow(
  actionType: string | undefined
): boolean {
  return (
    typeof actionType === "string" && STEP_UP_WINDOW_ACTIONS.has(actionType)
  );
}

/** Opens a fresh window for this operator and session, replacing any earlier one. */
export async function grantStepUpWindow(
  db: StepUpQueryable,
  operatorId: string,
  sessionFingerprint: string
): Promise<void> {
  // A single upsert on (operator_id, session_fingerprint). Two racing grants
  // resolve to one row: the later one replaces the earlier window's clock and
  // uses, never adds to them.
  await db.query(
    `INSERT INTO circles_admin.step_up_windows
       (id, operator_id, session_fingerprint, expires_at, uses_remaining)
     VALUES (gen_random_uuid(), $1::uuid, $2,
             now() + ($3::int * interval '1 second'), $4::int)
     ON CONFLICT (operator_id, session_fingerprint) DO UPDATE
       SET expires_at = EXCLUDED.expires_at,
           uses_remaining = EXCLUDED.uses_remaining`,
    [
      operatorId,
      sessionFingerprint,
      STEP_UP_WINDOW_SECONDS,
      STEP_UP_WINDOW_USES,
    ]
  );
}

/**
 * Spends one use of a live window, atomically. Returns false when there is no
 * live window for this operator and session, or it is out of uses. The row lock
 * and SKIP LOCKED stop two concurrent requests from spending the same last use.
 */
export async function consumeStepUpWindow(
  db: StepUpQueryable,
  operatorId: string,
  sessionFingerprint: string
): Promise<boolean> {
  const result = await db.query(
    `UPDATE circles_admin.step_up_windows
        SET uses_remaining = uses_remaining - 1
      WHERE id = (
        SELECT id
          FROM circles_admin.step_up_windows
         WHERE operator_id = $1::uuid
           AND session_fingerprint = $2
           AND expires_at > now()
           AND uses_remaining > 0
         ORDER BY expires_at DESC
         LIMIT 1
         FOR UPDATE SKIP LOCKED
      )
      RETURNING id`,
    [operatorId, sessionFingerprint]
  );
  return result.rows.length === 1;
}
