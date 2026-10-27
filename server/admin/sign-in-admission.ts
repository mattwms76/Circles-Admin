import type { Request } from "express";

const DEFAULT_WINDOW_MS = 60_000;
const DEFAULT_MAX_PER_WINDOW = 30;
const DEFAULT_MAX_IN_FLIGHT = 8;

export interface SignInAdmissionOptions {
  windowMs?: number;
  maxPerWindow?: number;
  maxInFlight?: number;
  now?: () => number;
}

export type SignInAdmission =
  | { ok: true; release: () => void }
  | { ok: false; retryAfterSeconds: number };

/**
 * Bounds provider-token exchange before any outbound Auth request.
 * X-Forwarded-For is ignored unless the deployment explicitly trusts a proxy.
 */
export function clientAddress(
  req: Pick<Request, "socket" | "get">,
  env: NodeJS.ProcessEnv = process.env
): string {
  const remote = req.socket?.remoteAddress || "unknown";
  if (env.CIRCLES_ADMIN_TRUSTED_PROXY !== "true") return remote;
  const first = req.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "";
  if (!/^[0-9a-fA-F:.]+$/.test(first) || first.length > 64) return remote;
  return first;
}

export function createSignInAdmission(options: SignInAdmissionOptions = {}) {
  const windowMs = options.windowMs ?? DEFAULT_WINDOW_MS;
  const maxPerWindow = options.maxPerWindow ?? DEFAULT_MAX_PER_WINDOW;
  const maxInFlight = options.maxInFlight ?? DEFAULT_MAX_IN_FLIGHT;
  const now = options.now ?? Date.now;
  const attempts = new Map<string, number[]>();
  let inFlight = 0;

  return function admit(key: string): SignInAdmission {
    const current = now();
    const recent = (attempts.get(key) ?? []).filter(
      stamp => current - stamp < windowMs
    );
    if (recent.length >= maxPerWindow || inFlight >= maxInFlight) {
      attempts.set(key, recent);
      const oldest = recent[0] ?? current;
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((windowMs - (current - oldest)) / 1000)
      );
      return { ok: false, retryAfterSeconds };
    }
    recent.push(current);
    attempts.set(key, recent);
    inFlight += 1;
    let released = false;
    return {
      ok: true,
      release() {
        if (released) return;
        released = true;
        inFlight = Math.max(0, inFlight - 1);
      },
    };
  };
}

export const admitSignIn = createSignInAdmission();
