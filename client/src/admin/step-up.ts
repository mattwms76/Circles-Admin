/**
 * Client-side step-up authentication.
 *
 * Sensitive actions (operator.save / operator.revoke / settings.update) require
 * a fresh MFA-proven Supabase access token on the request itself. The token
 * lives only in memory (a module-scoped variable set right after the
 * sign-in exchange and refreshed on demand); it is never written to storage.
 */
let stepUpToken: string | null = null;

export function setStepUpToken(token: string | null): void {
  stepUpToken = token;
}

export function stepUpHeaders(): Record<string, string> {
  if (!stepUpToken) return {};
  return { "x-admin-step-up": stepUpToken };
}

/** True when the client holds a step-up credential it can present. */
export function hasStepUpToken(): boolean {
  return stepUpToken !== null;
}
