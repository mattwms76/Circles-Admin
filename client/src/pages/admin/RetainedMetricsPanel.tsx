// Author: Grok
import * as React from "react";
import {
  RETAINED_METRIC_KEYS,
  parseRetainedMetricsDto,
  retainedMetricsWindow,
  type RetainedMetrics,
  type RetainedMetricsInterval,
} from "@shared/retained-metrics";
import { downloadRetainedMetricsCsv } from "@/admin/retained-metrics-csv";

export type RetainedMetricsLoader = (
  window: Pick<RetainedMetricsInterval, "from" | "to">,
  options?: { signal?: AbortSignal }
) => Promise<unknown>;
const LABELS = {
  publicCircles: "Public circles retained",
  publicPosts: "Public posts retained",
  activeHostLeases: "Fresh host leases",
  follows: "Retained follow edges",
  activityItems: "Retained activity rows",
  unreadActivityItems: "Unread activity rows",
  uploads: "Retained upload rows",
  uploadBytes: "Retained upload bytes",
  claimedUploads: "Claimed upload rows",
};
/** The same pure display used by the interactive panel and local SQL-DTO rendered proof. */
export function RetainedMetricsData({
  data: input,
}: {
  data: RetainedMetrics;
}) {
  const data = parseRetainedMetricsDto(input, input.interval);
  const format = (value: number | null) =>
    value === null ? "Unavailable" : value.toLocaleString("en");
  return (
    <>
      <p>
        Generated at: {data.generatedAt ?? "Unavailable"}. Scope:{" "}
        {data.scope.kind}; console role:{" "}
        {data.scope.operatorRole ?? "unavailable"}; age space:{" "}
        {data.scope.ageBand ?? "unavailable"}; age eligibility:{" "}
        {data.scope.ageEligibility}.
      </p>
      {data.unavailableReason ? (
        <p role="status">
          Some or all measurements are unavailable ({data.unavailableReason});
          unavailable cells are never measured zero.
        </p>
      ) : null}
      <div className="table-wrap">
        <table className="data-table">
          <caption>
            Retained totals at generation time, independent of creation window
          </caption>
          <thead>
            <tr>
              <th>Measurement</th>
              <th>Value</th>
              <th>Availability</th>
              <th>Definition</th>
            </tr>
          </thead>
          <tbody>
            {RETAINED_METRIC_KEYS.map(metric => (
              <tr key={metric}>
                <th scope="row">{LABELS[metric]}</th>
                <td>{format(data.metrics[metric].value)}</td>
                <td>{data.metrics[metric].status}</td>
                <td>{data.definitions[metric]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <details>
        <summary>
          UTC retained-created daily buckets ({data.buckets.length})
        </summary>
        <div className="table-wrap">
          <table className="data-table">
            <caption>
              UTC [from,to) creation buckets for currently retained
              public-directory records
            </caption>
            <thead>
              <tr>
                <th>From inclusive (UTC)</th>
                <th>To exclusive (UTC)</th>
                <th>Public circles</th>
                <th>Public posts</th>
              </tr>
            </thead>
            <tbody>
              {data.buckets.map(bucket => (
                <tr key={bucket.from}>
                  <th scope="row">{bucket.from}</th>
                  <td>{bucket.to}</td>
                  <td>{format(bucket.publicCircles)}</td>
                  <td>{format(bucket.publicPosts)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      <p className="page-note">
        Legacy users, signed-in users, private/global posts, reports, streams
        and engagement totals remain unmeasured. This panel does not certify
        source/deployment readiness.
      </p>
    </>
  );
}
/** Controller is keyed by actor + role + durable session upstream; drafts/results never cross actors. */
export function RetainedMetricsPanel({
  load,
  onExport = downloadRetainedMetricsCsv,
}: {
  load?: RetainedMetricsLoader;
  onExport?: (data: RetainedMetrics) => void;
}) {
  const [days, setDays] = React.useState(30);
  const [attempt, retry] = React.useReducer((n: number) => n + 1, 0);
  const [state, setState] = React.useState<{
    key: string;
    load?: RetainedMetricsLoader;
    data?: RetainedMetrics;
    error?: string;
  }>({ key: "" });
  const interval = React.useMemo(
    () => retainedMetricsWindow(days),
    [days, attempt]
  );
  const key = `${interval.from}/${interval.to}/${attempt}`;
  React.useEffect(() => {
    if (!load) return;
    let cancelled = false;
    const controller = new AbortController();
    void load(
      { from: interval.from, to: interval.to },
      { signal: controller.signal }
    )
      .then(value => {
        const data = parseRetainedMetricsDto(value, interval);
        if (!cancelled) setState({ key, load, data });
      })
      .catch(() => {
        if (!cancelled)
          setState({
            key,
            load,
            error:
              "Retained metrics could not be read. No measurement is shown.",
          });
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [load, interval, key]);
  const current = state.key === key && state.load === load ? state : null;
  const data = load ? current?.data : undefined;
  const measured =
    !!data &&
    RETAINED_METRIC_KEYS.some(
      metric => data.metrics[metric].status === "measured"
    );
  return (
    <section className="panel" aria-labelledby="retained-metrics-title">
      <div className="panel-head">
        <div>
          <h2 id="retained-metrics-title">Public-directory retained metrics</h2>
          <p>
            Current retained rows, not people, DAU, private totals, or an event
            warehouse.
          </p>
        </div>
        <label className="range-picker">
          Completed UTC days{" "}
          <select
            aria-label="Retained metrics UTC range"
            value={days}
            onChange={e => setDays(Number(e.target.value))}
          >
            {[7, 30, 90].map(n => (
              <option key={n} value={n}>
                {n} days
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="page-note">
        UTC [{interval.from}, {interval.to}). Creation buckets count rows still
        retained at generation time. Deletion, privacy, pruning, suspension,
        blocks and age changes can revise earlier buckets. Verified age-space
        subset only; no private-circle expansion, even for platform admins.
      </p>
      {!load ? (
        <p role="status">
          Retained metrics integration is unavailable. No source measurement was
          requested; missing totals are not zero.
        </p>
      ) : current?.error ? (
        <p role="alert">{current.error}</p>
      ) : !data ? (
        <p role="status">Loading retained metrics…</p>
      ) : (
        <RetainedMetricsData data={data} />
      )}
      <div className="heading-actions">
        <button
          className="btn btn-secondary"
          disabled={!measured}
          onClick={() => {
            if (data) onExport(data);
          }}
        >
          Export retained metrics CSV
        </button>
        {load ? (
          <button className="btn btn-secondary" onClick={() => retry()}>
            Refresh retained metrics
          </button>
        ) : null}
      </div>
    </section>
  );
}
