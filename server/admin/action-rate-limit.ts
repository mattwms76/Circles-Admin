import type { Request, Response, NextFunction, RequestHandler } from "express";
import { clientAddress } from "./sign-in-admission";

/**
 * Per-actor rate limiting on the admin action endpoint.
 *
 * Sign-in admission bounds provider-token exchange, but the authenticated
 * action path previously relied on auth alone. A compromised session (or a
 * runaway client bug) could otherwise issue unbounded control-plane writes.
 * This budget is keyed on the client address (same derivation as sign-in
 * admission — socket address, never caller-supplied forwarding headers) and
 * bounded per window; it sits AFTER authentication in the route handler so a
 * request that fails auth never consumes budget, and before any database work.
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

export type ActionRateLimiter = {
  middleware: RequestHandler;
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
    middleware(req: Request, res: Response, next: NextFunction): void {
      const at = now();
      for (const [key, window] of windows) {
        if (window.expiresAt <= at) windows.delete(key);
      }
      const key = clientAddress(req);
      let window = windows.get(key);
      if (!window) {
        if (windows.size >= maxTrackedActors) {
          reject(res, "1");
          return;
        }
        window = { count: 0, expiresAt: at + windowMs };
        windows.set(key, window);
      }
      if (window.count >= maxActionsPerWindow) {
        reject(
          res,
          String(Math.max(1, Math.ceil((window.expiresAt - at) / 1_000)))
        );
        return;
      }
      window.count++;
      next();
    },
  };
}

function reject(res: Response, retryAfter: string): void {
  // No peer or caller detail in the response, matching the admission gates.
  res
    .status(429)
    .set("Retry-After", retryAfter)
    .json({ error: "Administrative action budget is exhausted; retry later" });
}

function positiveInteger(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < 1)
    throw new Error(`${name} must be a positive safe integer`);
  return value;
}
