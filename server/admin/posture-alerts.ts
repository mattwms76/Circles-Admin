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

export type PostureSeverity = "critical" | "warning";

export type PostureAlert = {
  alert: PostureAlertKind;
  signal: string;
  severity: PostureSeverity;
  /** "firing" when a problem is confirmed; "resolved" when it clears. */
  status: "firing" | "resolved";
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

/**
 * Severity decides which channel hears about a problem. Anything that puts data
 * at risk (the database itself, the schema the app depends on, or a backup that
 * has stopped) goes to the critical route. Session pressure is worth knowing
 * about but is not data loss, so it stays on the general route.
 */
const SIGNAL_SEVERITY: Record<SignalName, PostureSeverity> = {
  database: "critical",
  schemaDrift: "critical",
  backup: "critical",
  sessions: "warning",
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

function httpsEnv(name: string): string | null {
  const value = process.env[name];
  return value && value.startsWith("https://") ? value : null;
}

/** The general route, used for everything without a dedicated channel. */
function generalWebhookUrl(): string | null {
  return (
    httpsEnv("CIRCLES_ADMIN_POSTURE_WEBHOOK_URL") ??
    httpsEnv("CIRCLES_ADMIN_SENSITIVE_ACTION_WEBHOOK_URL")
  );
}

/**
 * Critical problems go to their own route when one is configured, so a channel
 * people watch closely is not flooded by warnings. Without one they fall back to
 * the general route, so nothing is silently dropped.
 */
export function webhookUrlFor(severity: PostureSeverity): string | null {
  if (severity === "critical")
    return (
      httpsEnv("CIRCLES_ADMIN_POSTURE_CRITICAL_WEBHOOK_URL") ??
      generalWebhookUrl()
    );
  return generalWebhookUrl();
}

/** Digests have their own route, falling back to the general one. */
export function digestWebhookUrl(): string | null {
  return (
    httpsEnv("CIRCLES_ADMIN_POSTURE_DIGEST_WEBHOOK_URL") ?? generalWebhookUrl()
  );
}

function post(url: string, text: string): void {
  void deliverWebhook(url, text);
}

/** Digest callers need the delivery result. Alerts stay fire-and-forget. */
async function deliverWebhook(url: string, text: string): Promise<boolean> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3_000);
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      // No operator identity, no host, no driver text: the detail line is
      // already safe to show an operator.
      body: JSON.stringify({ text }),
      signal: controller.signal,
    });
    if (!response.ok) {
      console.warn(
        `POSTURE-ALERT webhook delivery failed with status ${response.status}`
      );
      return false;
    }
    return true;
  } catch {
    console.warn("POSTURE-ALERT webhook delivery failed to connect");
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

function deliver(alert: PostureAlert): void {
  const url = webhookUrlFor(alert.severity);
  if (!url) return;
  const label =
    alert.status === "resolved"
      ? "Resolved"
      : alert.severity === "critical"
        ? "CRITICAL"
        : "Warning";
  const sentence =
    alert.status === "resolved"
      ? `${alert.signal} has recovered.`
      : `${alert.signal} needs attention. ${alert.detail}`;
  post(url, `[${label}] Circles admin posture: ${sentence}`);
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
        // Tell the same channel the problem is over, so a critical route does
        // not stay red after the database is back.
        if (track.alerted) {
          const recovery: PostureAlert = {
            alert: ALERT_KIND[signal],
            signal,
            severity: SIGNAL_SEVERITY[signal],
            status: "resolved",
            detail: reading.detail,
            consecutive: 0,
            at,
          };
          fired.push(recovery);
          emit(JSON.stringify(recovery));
          deliver(recovery);
        }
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
      severity: SIGNAL_SEVERITY[signal],
      status: "firing",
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

/**
 * A once-a-day summary of every signal, for a channel that reads the posture
 * over breakfast rather than being interrupted. Carries the same safe detail
 * lines as an alert, and says plainly when a signal could not be read.
 */
export function buildPostureDigest(posture: SystemPosture): string {
  const lines = SIGNALS.map(signal => {
    const reading = posture[signal];
    const state =
      reading.state === "ok"
        ? "OK"
        : reading.state === "warn"
          ? "NEEDS ATTENTION"
          : "COULD NOT BE READ";
    return `- ${signal}: ${state}. ${reading.detail}`;
  });
  const worst = SIGNALS.some(signal => posture[signal].state === "warn")
    ? "Some signals need attention."
    : "Every signal reads OK.";
  return [
    `Circles admin daily posture digest (checked ${posture.checkedAt}).`,
    worst,
    ...lines,
  ].join("\n");
}

/**
 * Sends already-built, aggregate-only text to the digest route. Returns whether
 * the configured route accepted it.
 */
export async function sendDigestText(text: string): Promise<boolean> {
  const url = digestWebhookUrl();
  if (!url) return false;
  return deliverWebhook(url, text);
}

/** Sends the digest now. Returns whether the configured route accepted it. */
export async function sendPostureDigest(
  posture: SystemPosture
): Promise<boolean> {
  const url = digestWebhookUrl();
  if (!url) return false;
  return deliverWebhook(url, buildPostureDigest(posture));
}
