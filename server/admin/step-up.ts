import type { Request } from "express";
import type { SupabaseStepUpVerification } from "./supabase-auth";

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
 */
export const STEP_UP_MAX_AGE_SECONDS = 300;

type StepUpQueryable = {
  query: (
    text: string,
    values: unknown[]
  ) => Promise<{ rows: Array<Record<string, unknown>> }>;
};

/**
 * Resolves a verified step-up bearer to the operator it belongs to, through the
 * same database binding sign-in uses (`lookup_supabase_operator`): an active
 * `auth_subjects` row for this Supabase user, an active operator, a live
 * non-banned auth user, and an aal2 provider session that has not expired.
 *
 * The bearer's subject is a bare Supabase `auth.users` UUID. The operator's
 * `open_id` is the Circles app identity (`supabase:<uuid>` or a legacy OAuth
 * id), so the two can never be compared as strings; the only valid link
 * between them is the provisioned subject binding. Returns the operator id, or
 * null when the bearer does not map to any currently authorized operator.
 */
export async function stepUpOperatorId(
  db: StepUpQueryable,
  verification: SupabaseStepUpVerification
): Promise<string | null> {
  const result = await db.query(
    `SELECT id::text
     FROM circles_admin.lookup_supabase_operator(
       $1::uuid, $2::uuid, $3::timestamptz
     )
     LIMIT 1`,
    [
      verification.authUserId,
      verification.providerSessionId,
      verification.tokenExpiresAt,
    ]
  );
  const id = result.rows[0]?.id;
  return typeof id === "string" && id.length > 0 ? id : null;
}
