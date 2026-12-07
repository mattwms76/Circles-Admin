// Author: Grok
import * as React from "react";
import { api } from "@/admin/useAdmin";

/**
 * Decision throughput, bucketed, with drill-down.
 *
 * The overview could show what is waiting but never whether the queue is
 * getting better, so an operator could not tell "more reports are arriving"
 * from "fewer are being decided". This reads the decisions already recorded in
 * the admin database. Clicking a bar lists the reports decided in that bucket,
 * and each one opens in the queue.
 *
 * Deliberately not a chart library: bars made of divs have no layout cost, no
 * responsive surprises, and no dependency to keep current.
 */
export type ModerationDay = {
  day: string;
  resolved: number;
  dismissed: number;
  reviewing: number;
  reports: number;
};

type Bucket = "day" | "week" | "month";

type HistoryResponse = {
  days: ModerationDay[];
  bucket: Bucket;
  windowDays: number;
  comparison?: {
    previous: { reports: number };
    reportsChange: number;
    reportsChangePercent: number | null;
    direction: "up" | "down" | "flat" | "new";
  };
};

type DecisionsResponse = {
  bucketStart: string;
  bucket: Bucket;
  truncated: boolean;
  decisions: {
    reportId: string;
    status: "resolved" | "dismissed" | "reviewing";
    decidedAt: string;
    reviewerName: string;
  }[];
};

const RANGES: { days: number; label: string; bucket?: Bucket }[] = [
  { days: 14, label: "14 days" },
  { days: 90, label: "90 days" },
  { days: 365, label: "12 months", bucket: "month" },
];

const BUCKET_LABEL: Record<Bucket, string> = {
  day: "Day",
  week: "Week",
  month: "Month",
};

function bucketLabel(iso: string, bucket: Bucket): string {
  const date = new Date(`${iso}T00:00:00Z`);
  if (bucket === "month")
    return date.toLocaleDateString("en-GB", {
      month: "short",
      year: "2-digit",
      timeZone: "UTC",
    });
  const label = date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
  return bucket === "week" ? `w/c ${label}` : label;
}

function longLabel(iso: string, bucket: Bucket): string {
  const date = new Date(`${iso}T00:00:00Z`);
  if (bucket === "month")
    return date.toLocaleDateString("en-GB", {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    });
  if (bucket === "week")
    return `Week of ${date.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}`;
  return date.toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

const STATUS_WORD: Record<
  DecisionsResponse["decisions"][number]["status"],
  string
> = {
  resolved: "Resolved",
  dismissed: "Dismissed",
  reviewing: "Returned to review",
};

export function ModerationTrend() {
  const [range, setRange] = React.useState(RANGES[0]!);
  const [bucket, setBucket] = React.useState<Bucket>(range.bucket ?? "day");
  const [history, setHistory] = React.useState<HistoryResponse | null>(null);
  const [error, setError] = React.useState("");
  const [picked, setPicked] = React.useState<string | null>(null);
  const [drill, setDrill] = React.useState<DecisionsResponse | null>(null);
  const [drillError, setDrillError] = React.useState("");

  React.useEffect(() => {
    let cancelled = false;
    setError("");
    void api<HistoryResponse>(
      `/api/admin/moderation-history?days=${range.days}&bucket=${bucket}`
    )
      .then(next => {
        if (cancelled) return;
        setHistory({
          days: Array.isArray(next?.days) ? next.days : [],
          bucket: next?.bucket ?? bucket,
          windowDays: next?.windowDays ?? range.days,
          comparison: next?.comparison,
        });
      })
      .catch(cause => {
        if (!cancelled)
          setError(
            cause instanceof Error
              ? cause.message
              : "Decision history is unavailable."
          );
      });
    return () => {
      cancelled = true;
    };
  }, [range, bucket]);

  React.useEffect(() => {
    if (!picked) {
      setDrill(null);
      return;
    }
    let cancelled = false;
    setDrillError("");
    setDrill(null);
    void api<DecisionsResponse>(
      `/api/admin/moderation-history/decisions?day=${picked}&bucket=${bucket}&days=${range.days}`
    )
      .then(next => {
        if (!cancelled) setDrill(next);
      })
      .catch(cause => {
        if (!cancelled)
          setDrillError(
            cause instanceof Error
              ? cause.message
              : "The decisions for this period could not be loaded."
          );
      });
    return () => {
      cancelled = true;
    };
  }, [picked, bucket, range.days]);

  const controls = (
    <div className="trend-controls">
      <div className="segmented" role="group" aria-label="Time range">
        {RANGES.map(option => (
          <button
            key={option.days}
            type="button"
            className={option.days === range.days ? "is-active" : ""}
            aria-pressed={option.days === range.days}
            onClick={() => {
              setRange(option);
              setBucket(option.bucket ?? "day");
              setPicked(null);
            }}
          >
            {option.label}
          </button>
        ))}
      </div>
      <div className="segmented" role="group" aria-label="Bucket size">
        {(["day", "week", "month"] as Bucket[]).map(option => {
          const disabled =
            (option === "day" && range.days > 120) ||
            (option === "month" && range.days < 60);
          return (
            <button
              key={option}
              type="button"
              disabled={disabled}
              className={bucket === option ? "is-active" : ""}
              aria-pressed={bucket === option}
              onClick={() => {
                setBucket(option);
                setPicked(null);
              }}
            >
              {BUCKET_LABEL[option]}
            </button>
          );
        })}
      </div>
    </div>
  );

  if (error)
    return (
      <section className="panel moderation-trend">
        {controls}
        <p className="page-note">{error}</p>
      </section>
    );
  if (history === null)
    return (
      <section className="panel moderation-trend">
        {controls}
        <p className="page-note">Loading decision history…</p>
      </section>
    );

  const days = history.days;
  const activeBucket = history.bucket;
  const peak = Math.max(1, ...days.map(day => day.reports));
  const totalDecided = days.reduce(
    (sum, day) => sum + day.resolved + day.dismissed,
    0
  );
  const quiet = totalDecided === 0;
  const pickedBucket = picked
    ? (days.find(day => day.day === picked) ?? null)
    : null;

  return (
    <section
      className="panel moderation-trend"
      aria-label="Moderation decisions over time"
    >
      <div className="panel-head">
        <div>
          <p className="eyebrow">
            LAST {range.days} DAYS · {BUCKET_LABEL[activeBucket].toUpperCase()}
            LY BUCKETS
          </p>
          <h2>Moderation decisions</h2>
          <p>
            {quiet
              ? "No decisions have been recorded in this window, so there is no trend to read yet."
              : `${totalDecided} decision${totalDecided === 1 ? "" : "s"} recorded. Bars show distinct reports touched in each ${activeBucket}. Select a bar to see those reports.`}
          </p>
        </div>
        {controls}
      </div>
      <div className="trend-bars" role="list">
        {days.map(day => {
          const decided = day.resolved + day.dismissed + day.reviewing;
          const isPicked = picked === day.day;
          return (
            <div className="trend-bar-column" key={day.day} role="listitem">
              <button
                type="button"
                className={`trend-bar-button ${isPicked ? "is-picked" : ""}`}
                aria-pressed={isPicked}
                aria-label={`${longLabel(day.day, activeBucket)}: ${decided} decision${decided === 1 ? "" : "s"}, ${day.reports} report${day.reports === 1 ? "" : "s"}`}
                title={`${longLabel(day.day, activeBucket)}: ${day.resolved} resolved, ${day.dismissed} dismissed, ${day.reviewing} returned to review`}
                onClick={() => setPicked(isPicked ? null : day.day)}
              >
                <span className="trend-bar-track">
                  <span
                    className={`trend-bar ${decided === 0 ? "trend-bar-empty" : ""}`}
                    style={{
                      height: `${Math.max(decided === 0 ? 2 : 8, (day.reports / peak) * 100)}%`,
                    }}
                  />
                </span>
              </button>
              <span className="trend-bar-label">
                {bucketLabel(day.day, activeBucket)}
              </span>
            </div>
          );
        })}
      </div>
      {history.comparison ? (
        <p className="trend-comparison" role="status">
          {(() => {
            const c = history.comparison!;
            const word =
              c.direction === "up"
                ? "Up"
                : c.direction === "down"
                  ? "Down"
                  : c.direction === "new"
                    ? "New activity"
                    : "Flat";
            const pct =
              c.reportsChangePercent === null
                ? ""
                : ` (${c.reportsChangePercent > 0 ? "+" : ""}${c.reportsChangePercent}%)`;
            return `${word} against the previous ${range.days} days: ${c.reportsChange > 0 ? "+" : ""}${c.reportsChange} reports${pct}.`;
          })()}
        </p>
      ) : null}
      <ul className="trend-legend">
        <li>
          <strong>{days.reduce((sum, day) => sum + day.resolved, 0)}</strong>{" "}
          resolved
        </li>
        <li>
          <strong>{days.reduce((sum, day) => sum + day.dismissed, 0)}</strong>{" "}
          dismissed
        </li>
        <li>
          <strong>{days.reduce((sum, day) => sum + day.reviewing, 0)}</strong>{" "}
          returned to review
        </li>
      </ul>

      {pickedBucket ? (
        <div className="trend-drill" role="region" aria-live="polite">
          <h3>{longLabel(pickedBucket.day, activeBucket)}</h3>
          {drillError ? (
            <p className="page-note">{drillError}</p>
          ) : drill === null ? (
            <p className="page-note">Loading decisions…</p>
          ) : drill.decisions.length === 0 ? (
            <p className="page-note">No decisions in this period.</p>
          ) : (
            <>
              <ul className="trend-drill-list">
                {drill.decisions.map(item => (
                  <li key={`${item.reportId}-${item.decidedAt}`}>
                    <a
                      href={`/reports?record=${encodeURIComponent(item.reportId)}`}
                    >
                      Report #{item.reportId}
                    </a>
                    <span className="muted">
                      {STATUS_WORD[item.status]} by {item.reviewerName} ·{" "}
                      {new Date(item.decidedAt).toLocaleString("en-GB", {
                        day: "numeric",
                        month: "short",
                        hour: "2-digit",
                        minute: "2-digit",
                        timeZone: "UTC",
                      })}{" "}
                      UTC
                    </span>
                  </li>
                ))}
              </ul>
              {drill.truncated ? (
                <p className="page-note">
                  Showing the latest {drill.decisions.length} decisions in this
                  period. Narrow the bucket to see the rest.
                </p>
              ) : null}
            </>
          )}
        </div>
      ) : null}
    </section>
  );
}
