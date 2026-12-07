// Author: Grok
import * as React from "react";
import { useMemo, useState } from "react";
import { Link } from "wouter";
import {
  Area,
  AreaChart,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  BarChart,
  Bar,
} from "recharts";
import {
  ArrowUpRight,
  ArrowRight,
  Users,
  Circle,
  FileText,
  Radio,
  ShieldCheck,
  Flag,
  Download,
  ChevronDown,
  Check,
  Clock3,
  Eye,
} from "lucide-react";
import { SystemPostureStrip } from "./SystemPostureStrip";
import { ModerationTrend } from "./ModerationTrend";
import { api, AdminApiError } from "@/admin/useAdmin";
import type { SystemPosture } from "@shared/posture";
import type { AdminSnapshot, AnalyticsPoint } from "@shared/admin";
import { downloadCsv } from "@/admin/demo";
import { ChartDataDisclosure } from "@/admin/ChartDataDisclosure";
import {
  RetainedMetricsPanel,
  type RetainedMetricsLoader,
} from "./RetainedMetricsPanel";
import { PlatformSafetyQueue } from "@/admin/platform-safety-queue";
import { OnboardingChecklist } from "@/admin/workflow/OnboardingChecklist";
import {
  overviewAttention,
  overviewReportAgeDays,
  overviewReportLink,
  type OverviewAttention,
} from "./overview-attention";
const num = (n: number) =>
  new Intl.NumberFormat("en", {
    notation: n >= 100000 ? "compact" : "standard",
    maximumFractionDigits: 1,
  }).format(n);
export function Metric({
  label,
  value,
  detail,
  icon: Icon,
  tone = "coral",
}: {
  label: string;
  value: number;
  detail: string;
  icon: typeof Users;
  tone?: string;
}) {
  return (
    <div className="metric-card">
      <div className="metric-top">
        <span>{label}</span>
        <div className={`metric-icon ${tone}`}>
          <Icon size={18} />
        </div>
      </div>
      <strong>{num(value)}</strong>
      <div className="metric-bottom">
        <span className="metric-detail">{detail}</span>
      </div>
    </div>
  );
}
export function RangeSelect({
  days,
  setDays,
}: {
  days: number;
  setDays: (days: number) => void;
}) {
  return (
    <label className="range-picker">
      <Clock3 size={15} />
      <select
        aria-label="Analytics date range"
        value={days}
        onChange={e => setDays(Number(e.target.value))}
      >
        <option value={7}>Last 7 days</option>
        <option value={30}>Last 30 days</option>
        <option value={90}>Last 90 days</option>
      </select>
      <ChevronDown size={14} />
    </label>
  );
}
export function TrendChart({
  points,
  metric = "users",
}: {
  points: AnalyticsPoint[];
  metric?: "users" | "posts" | "engagement";
}) {
  return (
    <div
      className="trend-chart"
      role="img"
      aria-label={`${metric === "users" ? "Member records" : metric === "posts" ? "Post records" : "Likes recorded"} per day. ${points.length} retained daily records displayed.`}
    >
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart
          data={points}
          margin={{ top: 15, right: 12, left: -20, bottom: 0 }}
        >
          <defs>
            <linearGradient id={`coral-${metric}`} x1="0" y1="0" x2="0" y2="1">
              <stop
                offset="0%"
                stopColor="var(--chart-coral)"
                stopOpacity={0.18}
              />
              <stop
                offset="95%"
                stopColor="var(--chart-coral)"
                stopOpacity={0.015}
              />
            </linearGradient>
          </defs>
          <CartesianGrid
            vertical={false}
            stroke="var(--chart-grid)"
            strokeDasharray="4 4"
          />
          <XAxis
            dataKey="date"
            axisLine={false}
            tickLine={false}
            minTickGap={50}
            padding={{ left: 8, right: 18 }}
            tick={{ fontSize: 12, fill: "var(--chart-text)" }}
            tickFormatter={d =>
              new Date(`${d}T12:00:00`).toLocaleDateString("en-GB", {
                month: "short",
                day: "numeric",
              })
            }
            dy={12}
          />
          <YAxis
            axisLine={false}
            tickLine={false}
            tick={{ fontSize: 12, fill: "var(--chart-text)" }}
          />
          <Tooltip
            contentStyle={{
              borderRadius: 12,
              border: "1px solid var(--border)",
              backgroundColor: "var(--chart-tooltip-bg)",
              color: "var(--chart-text)",
              fontSize: 12,
            }}
            labelStyle={{ color: "var(--chart-text)" }}
            itemStyle={{ color: "var(--chart-text)" }}
            cursor={{ stroke: "var(--border)" }}
            labelFormatter={d =>
              new Date(`${d}T12:00:00`).toLocaleDateString("en-GB", {
                day: "numeric",
                month: "long",
              })
            }
          />
          <Area
            name={
              metric === "users"
                ? "Member records"
                : metric === "posts"
                  ? "Post records"
                  : "Likes recorded"
            }
            type="monotone"
            dataKey={metric}
            stroke="var(--chart-coral)"
            strokeWidth={2.5}
            fill={`url(#coral-${metric})`}
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
export function AttentionPanel({
  attention,
  now,
}: {
  attention: OverviewAttention;
  now: number;
}) {
  const hasQueue = "reports" in attention;
  return (
    <section className="panel attention-panel" aria-label="Needs attention">
      <div className="panel-head">
        <div>
          <h2>
            Needs attention{" "}
            {hasQueue ? (
              <span className="count-pill">{attention.total}</span>
            ) : null}
          </h2>
          <p>
            {hasQueue
              ? `Unresolved demo reports, highest priority then oldest first. ${attention.agingCount} waiting three days or more.`
              : attention.status === "unavailable"
                ? "Source review requires an authorized circle scope."
                : "Demo queue availability has not been confirmed."}
          </p>
        </div>
        <Link className="text-link" href="/reports">
          {attention.status === "unavailable"
            ? "Open scoped Reports"
            : "Open moderation queue"}{" "}
          <ArrowRight size={14} />
        </Link>
      </div>
      {attention.status === "available" || attention.status === "empty" ? (
        attention.reports.length ? (
          <ul className="attention-list">
            {attention.reports.map(report => {
              const age = overviewReportAgeDays(report, now);
              return (
                <li key={report.id}>
                  <div>
                    <strong>{report.reason}</strong>
                    <p className="muted">
                      {report.subject} · Report #{report.id} ·{" "}
                      {report.status === "reviewing" ? "In review" : "Open"}
                    </p>
                  </div>
                  <span
                    className={`badge badge-${report.priority === "high" ? "coral" : report.priority === "medium" ? "amber" : "neutral"}`}
                  >
                    {report.priority} priority
                  </span>
                  <span
                    className={
                      age !== null && age >= 3 ? "coral-text" : "muted"
                    }
                  >
                    {age === null
                      ? "Age unavailable"
                      : age === 0
                        ? "Today"
                        : `${age} day${age === 1 ? "" : "s"} open`}
                    {age !== null && age >= 3 ? " · aging" : ""}
                  </span>
                  <Link
                    href={overviewReportLink(report)}
                    className="btn btn-secondary"
                    aria-label={`Review report ${report.id}`}
                  >
                    Review <ArrowUpRight size={15} />
                  </Link>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="page-note" role="status">
            No unresolved reports in this demo workspace.
          </p>
        )
      ) : (
        <p className="page-note" role="status">
          <strong>
            {attention.status === "unavailable"
              ? "Queue unavailable. "
              : "Queue not loaded. "}
          </strong>
          {"message" in attention ? attention.message : ""}
        </p>
      )}
    </section>
  );
}
export default function Dashboard({
  data,
  analyticsOnly = false,
  retainedMetricsLoader,
  retainedMetricsAccountKey,
}: {
  data: AdminSnapshot;
  analyticsOnly?: boolean;
  retainedMetricsLoader?: RetainedMetricsLoader;
  /** Nonsecret account/session epoch from useAdmin; never a raw session fingerprint. */
  retainedMetricsAccountKey?: string;
}) {
  const [days, setDays] = useState(30);
  const [metric, setMetric] = useState<"users" | "posts" | "engagement">(
    "users"
  );
  const points = data.analytics.slice(-days);
  // A legacy live payload cannot authorize a cross-circle source queue.
  const sourceSnapshotUnavailable = data.connection.mode === "live";
  const now = Date.now();
  const attention = overviewAttention(data, now);
  const sums = useMemo(
    () =>
      points.reduce(
        (s, p) => ({
          users: s.users + p.users,
          posts: s.posts + p.posts,
          circles: s.circles + p.circles,
          reports: s.reports + p.reports,
        }),
        { users: 0, posts: 0, circles: 0, reports: 0 }
      ),
    [points]
  );
  const openReports = data.reports.filter(r =>
    ["open", "reviewing"].includes(r.status)
  );
  const staleReportCount = "agingCount" in attention ? attention.agingCount : 0;
  const [posture, setPosture] = React.useState<SystemPosture | null>(null);
  const [postureError, setPostureError] = React.useState("");
  const [postureLoading, setPostureLoading] = React.useState(false);
  const isLiveWorkspace = data.connection.mode === "live";
  const retainedPanel = isLiveWorkspace ? (
    <RetainedMetricsPanel
      key={`${retainedMetricsAccountKey ?? "not-integrated"}:${data.actor.operatorId ?? data.actor.id}:${data.actor.openId}:${data.actor.role}`}
      load={retainedMetricsAccountKey ? retainedMetricsLoader : undefined}
    />
  ) : null;
  React.useEffect(() => {
    // Posture is a live-deployment concern. Demo has no real database, so asking
    // would produce a permanent "unknown" that trains operators to ignore it.
    if (!isLiveWorkspace) return;
    let cancelled = false;
    setPostureLoading(true);
    void api<SystemPosture>("/api/admin/posture")
      .then(next => {
        if (!cancelled) setPosture(next);
      })
      .catch(error => {
        if (cancelled) return;
        // A 401 is handled centrally by the session-expiry path.
        if (error instanceof AdminApiError && error.status === 401) return;
        setPostureError(
          error instanceof Error ? error.message : "Posture could not be read."
        );
      })
      .finally(() => {
        if (!cancelled) setPostureLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    isLiveWorkspace,
    data.connection.mode,
    data.actor.operatorId,
    data.actor.role,
  ]);

  const live = data.streams.filter(stream => stream.liveNow === true);
  const dateLabel = new Date().toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  if (sourceSnapshotUnavailable) {
    const source = data.source ?? {
      message:
        "This live control-plane snapshot does not include source records or source analytics.",
      workspacePath: "/data" as const,
    };
    return (
      <>
        <div className="page-heading">
          <div>
            <div className="eyebrow">LIVE SOURCE</div>
            <h1>{analyticsOnly ? "Community analytics" : "Overview"}</h1>
            <p>
              Source figures are retained measurements
              {analyticsOnly ? "" : " and platform safety reports"}. This
              snapshot does not include event history or daily active users, and
              an unavailable measurement is not zero. {source.message}
            </p>
          </div>
          <span className="heading-date">{dateLabel}</span>
        </div>
        {!analyticsOnly ? <OnboardingChecklist /> : null}
        {!analyticsOnly ? (
          <AttentionPanel attention={attention} now={now} />
        ) : null}
        {!analyticsOnly ? <PlatformSafetyQueue /> : null}
        {retainedPanel}
        <section className="panel">
          <div className="empty-state" role="status">
            <h2>Record-level source work</h2>
            <p>
              Named native writes, the 90-day removal hold, and review handoffs
              run in the scoped source workspace. This summary does not invent
              snapshot totals.
            </p>
            <Link href={source.workspacePath} className="btn btn-primary">
              Open Mobile data workspace
              <ArrowRight size={15} />
            </Link>
          </div>
        </section>
        <div className="dashboard-foot">
          <span>
            <ShieldCheck size={11} /> Control-plane access and scoped source
            access are reported separately.
          </span>
        </div>
      </>
    );
  }
  if (!data.totals) {
    return (
      <>
        <div className="page-heading">
          <div>
            <h1>{analyticsOnly ? "Community analytics" : "Overview"}</h1>
            <p>Demo summary totals are not loaded.</p>
          </div>
        </div>
        {!analyticsOnly ? <OnboardingChecklist /> : null}
        {!analyticsOnly ? (
          <AttentionPanel attention={attention} now={now} />
        ) : null}
        <p className="page-note" role="status">
          Summary metrics are unavailable, not zero.
        </p>
        {retainedPanel}
      </>
    );
  }
  const totals = data.totals;
  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">
            {analyticsOnly
              ? "THE BIGGER PICTURE"
              : "YOUR COMMUNITY, AT A GLANCE"}
          </div>
          <h1>{analyticsOnly ? "Community analytics" : "Overview"}</h1>
          <p>
            {analyticsOnly
              ? "Summary counts from retained records, not an event history or daily-active-user feed."
              : "Members, circles and open moderation work in this workspace."}
          </p>
        </div>
        <div className="heading-actions">
          <span className="heading-date">{dateLabel}</span>
          <button
            className="btn btn-secondary"
            onClick={() =>
              downloadCsv(
                `circles-${days}-day-analytics.csv`,
                points.map(p => ({ ...p }))
              )
            }
          >
            <Download size={15} />
            Export report
          </button>
        </div>
      </div>
      {!analyticsOnly ? <OnboardingChecklist /> : null}
      {!analyticsOnly ? (
        <AttentionPanel attention={attention} now={now} />
      ) : null}
      {isLiveWorkspace ? (
        <SystemPostureStrip
          posture={posture}
          loading={postureLoading}
          error={postureError}
        />
      ) : null}
      {isLiveWorkspace ? <ModerationTrend /> : null}
      {retainedPanel}
      <div className={`metric-grid${analyticsOnly ? "" : " overview-metrics"}`}>
        <Metric
          label={analyticsOnly ? "Member records" : "Total users"}
          value={analyticsOnly ? sums.users : totals.users}
          detail={
            analyticsOnly
              ? `${num(sums.users)} retained-record counts in ${days} days`
              : `${num(sums.users)} joined in ${days} days`
          }
          icon={Users}
        />
        <Metric
          label={analyticsOnly ? "Circle records" : "Active circles"}
          value={analyticsOnly ? sums.circles : totals.circles}
          detail={
            analyticsOnly
              ? `${num(sums.circles)} retained-record counts in ${days} days`
              : `${num(sums.circles)} created in ${days} days`
          }
          icon={Circle}
          tone="sage"
        />
        <Metric
          label={analyticsOnly ? "Post records" : "Posts shared"}
          value={analyticsOnly ? sums.posts : totals.posts}
          detail={
            analyticsOnly
              ? `${num(sums.posts)} retained-record counts in ${days} days`
              : `${num(sums.posts)} shared in ${days} days`
          }
          icon={FileText}
          tone="lavender"
        />
        <Metric
          label="Signed-in users"
          value={totals.activeUsers}
          detail={
            data.connection.mode === "demo"
              ? "Sample count from the previous 30 days"
              : "Signed in during the previous 30 days"
          }
          icon={Eye}
          tone="sand"
        />
      </div>
      <div className="dashboard-split">
        <section className="panel activity-panel">
          <div className="panel-head">
            <div>
              <h2>
                {analyticsOnly
                  ? "Retained records & engagement"
                  : "Community activity"}
              </h2>
              <p>Daily counts for the last {days} days</p>
            </div>
            <RangeSelect days={days} setDays={setDays} />
          </div>
          {analyticsOnly ? (
            <div className="chart-toolbar">
              <div className="chart-tabs">
                <button
                  className={metric === "users" ? "active" : ""}
                  onClick={() => setMetric("users")}
                >
                  Member records
                </button>
                <button
                  className={metric === "posts" ? "active" : ""}
                  onClick={() => setMetric("posts")}
                >
                  Post records
                </button>
                <button
                  className={metric === "engagement" ? "active" : ""}
                  onClick={() => setMetric("engagement")}
                >
                  Likes recorded
                </button>
              </div>
              <span className="chart-legend">
                <i />{" "}
                {data.connection.mode === "demo"
                  ? "Sample retained records"
                  : "Retained-record counts"}
              </span>
            </div>
          ) : null}
          {points.length ? (
            <>
              {analyticsOnly ? (
                <TrendChart points={points} metric={metric} />
              ) : (
                <div className="overview-activity-summary">
                  <div className="period-row">
                    <span>Member records</span>
                    <strong>{num(sums.users)}</strong>
                  </div>
                  <div className="period-row">
                    <span>Post records</span>
                    <strong>{num(sums.posts)}</strong>
                  </div>
                  <p className="page-note">
                    Sample retained-record counts, not an event history or
                    daily-active users.{" "}
                    <Link href="/analytics" className="text-link">
                      Open full analytics <ArrowUpRight size={14} />
                    </Link>
                  </p>
                </div>
              )}
              <ChartDataDisclosure
                id="activity-chart-data"
                title={
                  !analyticsOnly
                    ? "Community activity"
                    : metric === "users"
                      ? "Member records"
                      : metric === "posts"
                        ? "Post records"
                        : "Likes recorded"
                }
                points={points}
                metrics={analyticsOnly ? [metric] : ["users", "posts"]}
                periodLabel={`the selected ${days}-day period`}
              />
            </>
          ) : (
            <div className="empty-state">No activity in this date range.</div>
          )}
        </section>
        {"reports" in attention ? (
          <section className="panel health-panel">
            <div className="panel-head">
              <div>
                <h2>Community health</h2>
                <p>Open moderation work</p>
              </div>
              <ShieldCheck size={20} className="sage-text" />
            </div>
            <div className="health-summary">
              <div className="health-ring">
                <ShieldCheck size={30} />
              </div>
              <strong>
                {openReports.length
                  ? `${openReports.length} open ${openReports.length === 1 ? "report" : "reports"}`
                  : "Your queue is clear."}
              </strong>
              <p>
                {openReports.length
                  ? staleReportCount > 0
                    ? `${staleReportCount} waiting three days or more.`
                    : "None waiting three days or more."
                  : "No unresolved reports in this workspace."}
              </p>
            </div>
            <div className="health-stat">
              <span>
                <Flag size={15} />
                Pending reports
              </span>
              <strong className="coral-text">{openReports.length}</strong>
            </div>
            <div className="health-stat">
              <span>
                <Check size={15} />
                Reviewed reports
              </span>
              <strong>{data.reports.length - openReports.length}</strong>
            </div>
            <div className="health-stat">
              <span>
                <Radio size={15} />
                Live right now
              </span>
              <strong>{live.length}</strong>
            </div>
            <Link href="/reports" className="btn btn-secondary health-button">
              Open moderation queue
              <ArrowRight size={15} />
            </Link>
          </section>
        ) : null}
      </div>
      {analyticsOnly ? (
        <>
          <div className="analytics-bottom">
            <section className="panel">
              <div className="panel-head">
                <div>
                  <h2>Content & moderation</h2>
                  <p>
                    Retained report-record counts across the selected period.
                  </p>
                </div>
              </div>
              <div
                className="bar-chart"
                role="img"
                aria-label={`Report records per day. ${points.length} retained daily records displayed.`}
              >
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={points}
                    margin={{ left: -25, right: 15, top: 10, bottom: 5 }}
                  >
                    <CartesianGrid
                      vertical={false}
                      stroke="var(--chart-grid)"
                    />
                    <XAxis
                      dataKey="date"
                      minTickGap={45}
                      tickFormatter={d => d.slice(5)}
                      tick={{ fontSize: 12, fill: "var(--chart-text)" }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      axisLine={false}
                      tickLine={false}
                      tick={{ fontSize: 12, fill: "var(--chart-text)" }}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: "var(--chart-tooltip-bg)",
                        border: "1px solid var(--border)",
                        color: "var(--chart-text)",
                      }}
                      labelStyle={{ color: "var(--chart-text)" }}
                      itemStyle={{ color: "var(--chart-text)" }}
                      cursor={{ fill: "var(--surface-subtle)" }}
                    />
                    <Bar
                      name="Report records"
                      dataKey="reports"
                      fill="var(--chart-sand)"
                      radius={[3, 3, 0, 0]}
                      isAnimationActive={false}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <ChartDataDisclosure
                id="moderation-chart-data"
                title="Report records"
                points={points}
                metrics={["reports"]}
                periodLabel={`the selected ${days}-day period`}
              />
            </section>
            <section className="panel">
              <div className="panel-head">
                <div>
                  <h2>In this period</h2>
                  <p>{days} days of retained-record counts.</p>
                </div>
              </div>
              {[
                ["Member records", sums.users],
                ["Post records", sums.posts],
                ["Circle records", sums.circles],
                ["Report records", sums.reports],
              ].map(([label, value]) => (
                <div className="period-row" key={label}>
                  <span>{label}</span>
                  <strong>{num(Number(value))}</strong>
                </div>
              ))}
              <p className="page-note">
                These are retained-record counts, not an event history or a
                daily-active-user measure. Signed-in users count members signed
                in during the previous 30 days, independently of this date
                filter.
              </p>
            </section>
          </div>
        </>
      ) : (
        <>
          <div className="dashboard-lower overview-secondary">
            <section className="panel top-circles">
              <div className="panel-head">
                <div>
                  <h2>Largest circles</h2>
                  <p>Ranked by member count</p>
                </div>
                <Link href="/circles" className="text-link">
                  All circles
                  <ArrowUpRight size={14} />
                </Link>
              </div>
              {[...data.circles]
                .sort((a, b) => b.members - a.members)
                .slice(0, 3)
                .map((c, i) => (
                  <Link
                    href={`/circles?record=${encodeURIComponent(c.id)}`}
                    className="circle-rank"
                    key={c.id}
                  >
                    <span className="rank-number">0{i + 1}</span>
                    <img src={c.image} alt="" />
                    <div>
                      <strong>{c.name}</strong>
                      <span>
                        {c.category} · {num(c.members)} members
                      </span>
                    </div>
                    <ArrowUpRight size={16} />
                  </Link>
                ))}
            </section>
          </div>
          <section className="panel recent-panel">
            <div className="panel-head">
              <div>
                <h2>Recent admin records</h2>
                <p>
                  Current summary entries only; open the audit log for paginated
                  records.
                </p>
              </div>
              <Link href="/audit" className="text-link">
                View audit log
                <ArrowUpRight size={14} />
              </Link>
            </div>
            <div className="recent-activity">
              {data.audit.slice(0, 3).map((entry, i) => (
                <div className="recent-item" key={entry.id}>
                  <div
                    className={`activity-symbol ${i === 0 ? "coral" : i === 1 ? "sage" : "sand"}`}
                  >
                    {i === 0 ? (
                      <FileText size={17} />
                    ) : i === 1 ? (
                      <ShieldCheck size={17} />
                    ) : (
                      <Users size={17} />
                    )}
                  </div>
                  <div>
                    <strong>{entry.target}</strong>
                    <p>
                      {entry.action
                        .replaceAll(".", " ")
                        .replaceAll("status", "updated")}{" "}
                      · {entry.actor}
                    </p>
                    <time>
                      {new Date(entry.createdAt).toLocaleTimeString("en-GB", {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </time>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </>
      )}
      <div className="dashboard-foot">
        <span>
          <Circle size={11} />
          {data.connection.mode === "demo"
            ? "All figures and people shown are illustrative."
            : "Data sourced from the connected Circles database."}
        </span>
      </div>
    </>
  );
}
