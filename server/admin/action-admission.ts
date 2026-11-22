/**
 * Per-operator fixed-window budget for authenticated administrative actions.
 *
 * Sign-in is already bounded (sign-in-admission, plus the socket-level
 * admission gate); the action endpoint historically was not. This bounds
 * repeated authenticated writes per operator identity, never per socket or
 * header, so unauthenticated probes keep the existing 401 behavior and a
 * shared egress address cannot widen or shrink another operator's budget.
 */
const DEFAULT_WINDOW_MS = 60_000;
const DEFAULT_MAX_PER_WINDOW = 30;
const DEFAULT_MAX_TRACKED_OPERATORS = 1_024;

export interface ActionAdmissionOptions {
  windowMs?: number;
  maxPerWindow?: number;
  maxTrackedOperators?: number;
  now?: () => number;
}

export type ActionAdmission =
  | { ok: true }
  | { ok: false; retryAfterSeconds: number };

function positiveInteger(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < 1)
    throw new Error(`${name} must be a positive safe integer`);
  return value;
}

export function createActionAdmission(options: ActionAdmissionOptions = {}) {
  const windowMs = positiveInteger(
    options.windowMs ?? DEFAULT_WINDOW_MS,
    "windowMs"
  );
  const maxPerWindow = positiveInteger(
    options.maxPerWindow ?? DEFAULT_MAX_PER_WINDOW,
    "maxPerWindow"
  );
  const maxTrackedOperators = positiveInteger(
    options.maxTrackedOperators ?? DEFAULT_MAX_TRACKED_OPERATORS,
    "maxTrackedOperators"
  );
  // Resolved per call rather than captured, so clock-controlled tests and
  // fake-timer runs observe the current time.
  const now = options.now ?? (() => Date.now());
  const windows = new Map<string, number[]>();

  return function admit(operatorKey: string): ActionAdmission {
    const current = now();
    for (const [key, timestamps] of windows) {
      const recent = timestamps.filter(stamp => current - stamp < windowMs);
      if (recent.length) windows.set(key, recent);
      else windows.delete(key);
    }
    const key =
      operatorKey && operatorKey.length <= 128 ? operatorKey : "unknown";
    const recent = windows.get(key) ?? [];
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
    if (!windows.has(key) && windows.size >= maxTrackedOperators)
      return { ok: false, retryAfterSeconds: 1 };
    recent.push(current);
    windows.set(key, recent);
    return { ok: true };
  };
}

export const admitAdminAction = createActionAdmission();
