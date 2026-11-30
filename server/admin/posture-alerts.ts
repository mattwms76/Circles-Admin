import { loadSystemPosture } from "./posture";
import type { AdminIdentity } from "./types";
import type { Pool } from "pg";
import type { PostureState, SystemPosture } from "@shared/posture";

/**
 * Posture alerting: the strip is a pull view, and a signal nobody is looking at
 * is not coverage.
 *
 * Two deliberate choices:
 *
 * 1. Alerts fire on *transitions* into a bad state, not on every check. A
 *    saturated pool that stays saturated for an hour should page once, not
 *    sixty times, so previous state is remembered here.
 *
 * 2. Only a sustained problem alerts. A single probe that fails is noise: the
 *    deployment reconnects, a backup runs a minute late. Requiring the same
 *    warning on two consecutive evaluations filters that out without needing a
 *    timer.
 *
 * Delivery reuses the sensitive-action webhook contract: best-effort POST with a
 * short timeout, and a delivery failure is logged, never thrown.
 */
export type PostureAlertKind =
  | "circles-admin-posture-database"
  | "circles-admin-posture-schema"
  | "circles-admin-posture-sessions"
  | "circles-admin-posture-backup";

export type PostureAlert = {
  alert: PostureAlertKind;
  signal: string;
  detail: string;
  /** Consecutive evaluations that reported a problem. */
  consecutive: number;
  at: string;
};

type SignalName = keyof Omit<SystemPosture, "checkedAt">;

const SIGNALS: SignalName[] = ["database", "schemaDrift", "sessions", "backup"];

const ALERT_KIND: Record<SignalName, PostureAlertKind> = {
  database: "circles-admin-posture-database",
  schemaDrift: "circles-admin-posture-schema",
  sessions: "circles-admin-posture-sessions",
  backup: "circles-admin-posture-backup",
};

/** Consecutive warnings before a signal is worth interrupting someone for. */
export const POSTURE_ALERT_THRESHOLD = 2;

type SignalTrack = { state: PostureState; warned: number; alerted: boolean };

/**
 * Per-signal memory. Process-local on purpose: it is a debounce, not audit
 * state, and a restarted process re-learning "still bad" is a harmless delay.
 */
const tracks = new Map<string, SignalTrack>();

function trackFor(key: string): SignalTrack {
  const existing = tracks.get(key);
  if (existing) return existing;
  const created: SignalTrack = { state: "ok", warned: 0, alerted: false };
  tracks.set(key, created);
  return created;
}

/** Test seam: forget remembered state. */
export function resetPostureAlertState(): void {
  tracks.clear();
}

function webhookUrl(): string | null {
  const value =
    process.env.CIRCLES_ADMIN_POSTURE_WEBHOOK_URL ??
    process.env.CIRCLES_ADMIN_SENSITIVE_ACTION_WEBHOOK_URL;
  return value && value.startsWith("https://") ? value : null;
}

function deliver(alert: PostureAlert): void {
  const url = webhookUrl();
  if (!url) return;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3_000);
  void fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      // No operator identity, no host, no driver text: the detail line is
      // already safe to show an operator.
      text: `Circles admin posture: ${alert.signal} needs attention. ${alert.detail}`,
    }),
    signal: controller.signal,
  })
    .then(response => {
      if (!response.ok)
        console.warn(
          `POSTURE-ALERT webhook delivery failed with status ${response.status}`
        );
    })
    .catch(() => {
      console.warn("POSTURE-ALERT webhook delivery failed to connect");
    })
    .finally(() => clearTimeout(timeout));
}

/**
 * Evaluates a posture reading and emits transition alerts.
 *
 * Returns the alerts that fired, so a caller (or a test) can assert on them
 * without scraping logs.
 */
export function evaluatePostureAlerts(
  posture: SystemPosture,
  options: {
    emit?: (line: string) => void;
    now?: Date;
  } = {}
): PostureAlert[] {
  const emit = options.emit ?? (line => console.warn(line));
  const at = (options.now ?? new Date()).toISOString();
  const fired: PostureAlert[] = [];

  for (const signal of SIGNALS) {
    const reading = posture[signal];
    const track = trackFor(signal);
    const previousState = track.state;
    track.state = reading.state;

    if (reading.state !== "warn") {
      // Recovered, or could not tell. Either way the problem is no longer
      // confirmed, so the next warning starts its count again.
      if (previousState === "warn") track.warned = 0;
      if (reading.state === "ok") {
        track.warned = 0;
        track.alerted = false;
      }
      continue;
    }

    track.warned += 1;
    if (track.warned < POSTURE_ALERT_THRESHOLD) continue;
    if (track.alerted) continue; // already reported; do not repeat every check

    const alert: PostureAlert = {
      alert: ALERT_KIND[signal],
      signal,
      detail: reading.detail,
      consecutive: track.warned,
      at,
    };
    track.alerted = true;
    fired.push(alert);
    emit(JSON.stringify(alert));
    deliver(alert);
  }

  return fired;
}

/** Reads posture and evaluates alerts in one step, for a scheduled caller. */
export async function checkAndAlertPosture(
  pool: Pool,
  actor: AdminIdentity
): Promise<PostureAlert[]> {
  const posture = await loadSystemPosture(pool, actor);
  return evaluatePostureAlerts(posture);
}
