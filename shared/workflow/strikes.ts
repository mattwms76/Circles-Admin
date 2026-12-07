// Author: Grok
export type StrikeEventKind =
  "report_actioned" | "report_dismissed" | "report_open" | "suspension";

export interface StrikeEvent {
  kind: StrikeEventKind;
  at: string;
}

export interface StrikePolicy {
  windowDays: number;
  weights: { report_actioned: number; suspension: number };
  /** Lowest strike total that triggers each advisory level. */
  thresholds: { watch: number; review: number; escalate: number };
}

export const DEFAULT_STRIKE_POLICY: StrikePolicy = {
  windowDays: 90,
  weights: { report_actioned: 1, suspension: 3 },
  thresholds: { watch: 1, review: 3, escalate: 5 },
};

export type StrikeAdvice = "none" | "watch" | "review" | "escalate";

export interface StrikeSummary {
  strikes: number;
  advice: StrikeAdvice;
  windowDays: number;
  counts: {
    actionedReports: number;
    dismissedReports: number;
    openReports: number;
    suspensions: number;
  };
  /** When the oldest counted strike leaves the window, or null with none. */
  nextExpiryAt: string | null;
}

const DAY_MS = 24 * 60 * 60 * 1_000;

/**
 * Advisory only. The console never acts on a strike total; it tells a reviewer how
 * much recent history a person has so the decision is made with context. Events with
 * an unreadable timestamp are ignored rather than counted as recent.
 */
export function computeStrikes(
  events: readonly StrikeEvent[],
  now: number,
  policy: StrikePolicy = DEFAULT_STRIKE_POLICY
): StrikeSummary {
  const cutoff = now - policy.windowDays * DAY_MS;
  const counts = {
    actionedReports: 0,
    dismissedReports: 0,
    openReports: 0,
    suspensions: 0,
  };
  let strikes = 0;
  let oldestStrike: number | null = null;
  for (const event of events) {
    const at = Date.parse(event.at);
    if (!Number.isFinite(at) || at < cutoff || at > now + DAY_MS) continue;
    if (event.kind === "report_dismissed") counts.dismissedReports += 1;
    else if (event.kind === "report_open") counts.openReports += 1;
    else {
      const weight =
        event.kind === "suspension"
          ? policy.weights.suspension
          : policy.weights.report_actioned;
      if (event.kind === "suspension") counts.suspensions += 1;
      else counts.actionedReports += 1;
      strikes += weight;
      if (oldestStrike === null || at < oldestStrike) oldestStrike = at;
    }
  }
  const { watch, review, escalate } = policy.thresholds;
  const advice: StrikeAdvice =
    strikes >= escalate
      ? "escalate"
      : strikes >= review
        ? "review"
        : strikes >= watch
          ? "watch"
          : "none";
  return {
    strikes,
    advice,
    windowDays: policy.windowDays,
    counts,
    nextExpiryAt:
      oldestStrike === null
        ? null
        : new Date(oldestStrike + policy.windowDays * DAY_MS).toISOString(),
  };
}

export const STRIKE_ADVICE_COPY: Record<StrikeAdvice, string> = {
  none: "No recent strikes.",
  watch: "Recent history exists. Note it and keep watching.",
  review: "Repeated recent history. Review the full record before deciding.",
  escalate:
    "Heavy recent history. Consider asking an owner or admin to review this account.",
};
