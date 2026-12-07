// Author: Grok
import type { Response } from "express";

/**
 * Per-actor rate limiting on the admin action endpoints.
 *
 * Sign-in admission bounds provider-token exchange, but the authenticated
 * action path previously relied on auth alone. A compromised session (or a
 * runaway client bug) could otherwise issue unbounded control-plane writes.
 * The budget is keyed on the authenticated operator's account id and
 * consumed only AFTER authentication succeeds (the route handler calls
 * `consume` once `actorFor` has resolved and before any database work), so a
 * request that fails auth never consumes budget and unauthenticated traffic
 * sharing an egress address cannot lock legitimate operators out.
 *
 * Process-local by design, matching the existing admission gates. A reverse
 * proxy may add stronger distributed controls, but untrusted headers can never
 * partition or bypass this budget.
 */
const DEFAULTS = {
  maxActionsPerWindow: 30,
  windowMs: 60_000,
  maxTrackedActors: 1_024,
} as const;

export type ActionRateLimitOptions = {
  maxActionsPerWindow?: number;
  windowMs?: number;
  maxTrackedActors?: number;
  now?: () => number;
};

type Window = { count: number; expiresAt: number };

export type ActionBudgetOutcome =
  { ok: true } | { ok: false; retryAfterSeconds: number };

export type ActionRateLimiter = {
  consume: (actorKey: string) => ActionBudgetOutcome;
};

export function createActionRateLimiter(
  options: ActionRateLimitOptions = {}
): ActionRateLimiter {
  const maxActionsPerWindow = positiveInteger(
    options.maxActionsPerWindow ?? DEFAULTS.maxActionsPerWindow,
    "maxActionsPerWindow"
  );
  const windowMs = positiveInteger(
    options.windowMs ?? DEFAULTS.windowMs,
    "windowMs"
  );
  const maxTrackedActors = positiveInteger(
    options.maxTrackedActors ?? DEFAULTS.maxTrackedActors,
    "maxTrackedActors"
  );
  const now = options.now ?? Date.now;
  const windows = new Map<string, Window>();

  return {
    consume(actorKey: string): ActionBudgetOutcome {
      const at = now();
      for (const [key, window] of windows) {
        if (window.expiresAt <= at) windows.delete(key);
      }
      let window = windows.get(actorKey);
      if (!window) {
        if (windows.size >= maxTrackedActors) {
          return { ok: false, retryAfterSeconds: 1 };
        }
        window = { count: 0, expiresAt: at + windowMs };
        windows.set(actorKey, window);
      }
      if (window.count >= maxActionsPerWindow) {
        return {
          ok: false,
          retryAfterSeconds: Math.max(
            1,
            Math.ceil((window.expiresAt - at) / 1_000)
          ),
        };
      }
      window.count++;
      return { ok: true };
    },
  };
}

export function rejectActionBudget(
  res: Response,
  retryAfterSeconds: number
): void {
  // No peer or caller detail in the response, matching the admission gates.
  res
    .status(429)
    .set("Retry-After", String(Math.max(1, retryAfterSeconds)))
    .json({ error: "Administrative action budget is exhausted; retry later" });
}

function positiveInteger(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < 1)
    throw new Error(`${name} must be a positive safe integer`);
  return value;
}
