// Author: Grok
import type { Request } from "express";
import { admissionClientAddress } from "../_core/rate-limit";

const DEFAULT_WINDOW_MS = 60_000;
const DEFAULT_MAX_PER_WINDOW = 30;
const DEFAULT_MAX_IN_FLIGHT = 8;
const DEFAULT_MAX_TRACKED_CLIENTS = 1_024;

export interface SignInAdmissionOptions {
  windowMs?: number;
  maxPerWindow?: number;
  maxInFlight?: number;
  maxTrackedClients?: number;
  now?: () => number;
}

export type SignInAdmission =
  { ok: true; release: () => void } | { ok: false; retryAfterSeconds: number };

/**
 * Uses the same canonical identity as pre-parser admission. Forwarding headers
 * require explicit proxy IPs and an exact reviewed overwritten hop chain;
 * the legacy trust boolean grants no authority. See proxy-admission-contract.md.
 */
export function clientAddress(
  req: Pick<Request, "socket" | "get">,
  env: NodeJS.ProcessEnv = process.env
): string {
  return admissionClientAddress(req, env);
}

function positiveInteger(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < 1)
    throw new Error(`${name} must be a positive safe integer`);
  return value;
}

export function createSignInAdmission(options: SignInAdmissionOptions = {}) {
  const windowMs = positiveInteger(
    options.windowMs ?? DEFAULT_WINDOW_MS,
    "windowMs"
  );
  const maxPerWindow = positiveInteger(
    options.maxPerWindow ?? DEFAULT_MAX_PER_WINDOW,
    "maxPerWindow"
  );
  const maxInFlight = positiveInteger(
    options.maxInFlight ?? DEFAULT_MAX_IN_FLIGHT,
    "maxInFlight"
  );
  const maxTrackedClients = positiveInteger(
    options.maxTrackedClients ?? DEFAULT_MAX_TRACKED_CLIENTS,
    "maxTrackedClients"
  );
  const now = options.now ?? Date.now;
  const attempts = new Map<string, number[]>();
  let inFlight = 0;

  return function admit(inputKey: string): SignInAdmission {
    const current = now();
    for (const [key, timestamps] of attempts) {
      const recent = timestamps.filter(stamp => current - stamp < windowMs);
      if (recent.length) attempts.set(key, recent);
      else attempts.delete(key);
    }
    const key = inputKey && inputKey.length <= 128 ? inputKey : "unknown";
    const recent = attempts.get(key) ?? [];
    if (inFlight >= maxInFlight) return { ok: false, retryAfterSeconds: 1 };
    if (recent.length >= maxPerWindow) {
      const oldest = recent[0] ?? current;
      return {
        ok: false,
        retryAfterSeconds: Math.max(
          1,
          Math.ceil((windowMs - (current - oldest)) / 1000)
        ),
      };
    }
    if (!attempts.has(key) && attempts.size >= maxTrackedClients)
      return { ok: false, retryAfterSeconds: 1 };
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
