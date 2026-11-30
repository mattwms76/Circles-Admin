import * as React from "react";
import { api } from "@/admin/useAdmin";

/**
 * Decision throughput, day by day.
 *
 * The overview could show what is waiting but never whether the queue is
 * getting better, so an operator could not tell "more reports are arriving"
 * from "fewer are being decided". This reads the decisions already recorded in
 * the admin database and draws them as a small bar series, one bar per day.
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

const WINDOW_DAYS = 14;

function dayLabel(iso: string): string {
  const date = new Date(`${iso}T00:00:00Z`);
  return date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

export function ModerationTrend() {
  const [days, setDays] = React.useState<ModerationDay[] | null>(null);
  const [error, setError] = React.useState("");

  React.useEffect(() => {
    let cancelled = false;
    void api<{ days: ModerationDay[] }>(
      `/api/admin/moderation-history?days=${WINDOW_DAYS}`
    )
      .then(next => {
        if (!cancelled) setDays(Array.isArray(next?.days) ? next.days : []);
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
  }, []);

  if (error)
    return (
      <section className="panel moderation-trend">
        <p className="page-note">{error}</p>
      </section>
    );
  if (days === null)
    return (
      <section className="panel moderation-trend">
        <p className="page-note">Loading decision history…</p>
      </section>
    );

  const peak = Math.max(1, ...days.map(day => day.reports));
  const totalDecided = days.reduce(
    (sum, day) => sum + day.resolved + day.dismissed,
    0
  );
  const quiet = totalDecided === 0;

  return (
    <section
      className="panel moderation-trend"
      aria-label="Moderation decisions per day"
    >
      <div className="panel-head">
        <div>
          <p className="eyebrow">LAST {WINDOW_DAYS} DAYS</p>
          <h2>Moderation decisions</h2>
          <p>
            {quiet
              ? "No decisions have been recorded in this window, so there is no trend to read yet."
              : `${totalDecided} decision${totalDecided === 1 ? "" : "s"} recorded. Bars show distinct reports touched each day.`}
          </p>
        </div>
      </div>
      <div className="trend-bars" role="list">
        {days.map(day => {
          const decided = day.resolved + day.dismissed + day.reviewing;
          return (
            <div
              className="trend-bar-column"
              key={day.day}
              role="listitem"
              aria-label={`${dayLabel(day.day)}: ${decided} decision${decided === 1 ? "" : "s"}`}
            >
              <div className="trend-bar-track">
                <div
                  className={`trend-bar ${decided === 0 ? "trend-bar-empty" : ""}`}
                  style={{
                    height: `${Math.max(decided === 0 ? 2 : 8, (day.reports / peak) * 100)}%`,
                  }}
                  title={`${dayLabel(day.day)}: ${day.resolved} resolved, ${day.dismissed} dismissed, ${day.reviewing} returned to review`}
                />
              </div>
              <span className="trend-bar-label">{dayLabel(day.day)}</span>
            </div>
          );
        })}
      </div>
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
    </section>
  );
}
