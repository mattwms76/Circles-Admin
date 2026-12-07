// Author: Grok
import * as React from "react";
import { api, AdminApiError } from "@/admin/useAdmin";
import { formatQueueAge, summariseQueueAge } from "@/admin/queue-age";
import { ReportGroupsPanel } from "@/admin/workflow/ReportGroupsPanel";
import { useOptionalWorkflow } from "@/admin/workflow/WorkflowProvider";

export type PlatformSafetyReport = {
  id: number;
  targetType: string;
  targetId: number;
  subjectName: string;
  reason: string;
  status: "open" | "actioned" | "dismissed";
  createdAt: string;
  openRelated: number;
};

export type PlatformSafetyPage = {
  items: PlatformSafetyReport[];
  nextCursor: number | null;
  total: number;
  status: PlatformSafetyReport["status"];
  notice: string;
};

const STATUSES = ["open", "actioned", "dismissed"] as const;

function wholeNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : null;
}

function boundedText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text.length <= max ? text : null;
}

/** Accept only the safety-queue page shape. A bad payload is unavailable, not an empty queue. */
export function parsePlatformSafetyPage(
  value: unknown
): PlatformSafetyPage | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const page = value as Record<string, unknown>;
  const status = page.status;
  const total = wholeNumber(page.total);
  const notice = boundedText(page.notice, 400);
  const nextCursor =
    page.nextCursor === null ? null : wholeNumber(page.nextCursor);
  if (
    (STATUSES as readonly string[]).includes(String(status)) === false ||
    total === null ||
    notice === null ||
    (nextCursor === null && page.nextCursor !== null) ||
    !Array.isArray(page.items)
  )
    return null;
  const items: PlatformSafetyReport[] = [];
  for (const item of page.items) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const row = item as Record<string, unknown>;
    const id = wholeNumber(row.id);
    const targetId = wholeNumber(row.targetId);
    const targetType = boundedText(row.targetType, 40);
    const subjectName = boundedText(row.subjectName, 200);
    const reason = boundedText(row.reason, 2000);
    const createdAt = boundedText(row.createdAt, 40);
    const openRelated = wholeNumber(row.openRelated);
    const rowStatus = row.status;
    if (
      id === null ||
      id < 1 ||
      targetId === null ||
      !targetType ||
      subjectName === null ||
      reason === null ||
      createdAt === null ||
      openRelated === null ||
      !(STATUSES as readonly string[]).includes(String(rowStatus))
    )
      return null;
    items.push({
      id,
      targetType,
      targetId,
      subjectName,
      reason,
      status: rowStatus as PlatformSafetyReport["status"],
      createdAt,
      openRelated,
    });
  }
  return {
    items,
    nextCursor: page.nextCursor === null ? null : nextCursor,
    total,
    status: status as PlatformSafetyReport["status"],
    notice,
  };
}

function QueueAge({ createdAt, now }: { createdAt: string[]; now: number }) {
  const summary = summariseQueueAge(createdAt, now);
  return (
    <div className="queue-age" aria-label="Waiting time on this page">
      {summary.attention > 0 ? (
        <p className="page-note" role="alert">
          {summary.attention} report{summary.attention === 1 ? "" : "s"} on this
          page {summary.attention === 1 ? "has" : "have"} waited 3 days or
          longer.
        </p>
      ) : null}
      <p className="page-note">
        Waiting time on this page only; other pages are not counted.
        {summary.oldestMs !== null
          ? ` Oldest here: ${formatQueueAge(summary.oldestMs)}.`
          : ""}
        {summary.unreadable > 0
          ? ` ${summary.unreadable} report${summary.unreadable === 1 ? " has" : "s have"} no readable date.`
          : ""}
      </p>
      <ul className="queue-age-buckets">
        {summary.buckets.map(bucket => (
          <li key={bucket.key}>
            {bucket.label}: {bucket.count}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function PlatformSafetyQueue({ now }: { now?: number } = {}) {
  const [status, setStatus] =
    React.useState<PlatformSafetyReport["status"]>("open");
  const workflow = useOptionalWorkflow();
  const preferredQueue = workflow?.preferencesReady
    ? workflow.preferences.defaultQueue
    : null;
  const choseStatus = React.useRef(false);
  React.useEffect(() => {
    if (preferredQueue && !choseStatus.current) setStatus(preferredQueue);
  }, [preferredQueue]);
  const [cursor, setCursor] = React.useState<number | null>(null);
  const [cursors, setCursors] = React.useState<Array<number | null>>([null]);
  const [page, setPage] = React.useState<PlatformSafetyPage | null>(null);
  const [state, setState] = React.useState<"loading" | "unavailable" | "ready">(
    "loading"
  );
  const [error, setError] = React.useState("");

  React.useEffect(() => {
    let cancelled = false;
    setState("loading");
    setError("");
    const params = new URLSearchParams({ status, limit: "25" });
    if (cursor !== null) params.set("cursor", String(cursor));
    void api<unknown>(`/api/admin/safety-queue?${params.toString()}`)
      .then(value => {
        if (cancelled) return;
        const parsed = parsePlatformSafetyPage(value);
        if (!parsed) {
          setPage(null);
          setState("unavailable");
          return;
        }
        setPage(parsed);
        setState("ready");
      })
      .catch(cause => {
        if (cancelled) return;
        setPage(null);
        setState("unavailable");
        if (cause instanceof AdminApiError && cause.status === 401) return;
        setError(
          cause instanceof Error
            ? cause.message
            : "Platform safety reports could not be read."
        );
      });
    return () => {
      cancelled = true;
    };
  }, [status, cursor]);

  function selectStatus(next: PlatformSafetyReport["status"]) {
    choseStatus.current = true;
    setStatus(next);
    setCursor(null);
    setCursors([null]);
  }

  return (
    <section className="panel" aria-label="Platform safety reports">
      <div className="panel-head">
        <div>
          <h2>Platform safety reports</h2>
          <p>
            Reports filed through the app safety control. Reporter identity is
            not loaded. Circle moderation cases stay in the scoped Reports
            workspace.
          </p>
        </div>
      </div>
      <div className="toolbar" role="group" aria-label="Safety report status">
        {STATUSES.map(value => (
          <button
            key={value}
            className={`btn ${status === value ? "btn-primary" : "btn-secondary"}`}
            type="button"
            aria-pressed={status === value}
            onClick={() => selectStatus(value)}
          >
            {value === "open"
              ? "Open"
              : value === "actioned"
                ? "Actioned"
                : "Dismissed"}
          </button>
        ))}
      </div>
      {state === "loading" ? (
        <p className="page-note" role="status">
          Loading platform safety reports.
        </p>
      ) : null}
      {state === "unavailable" ? (
        <p className="page-note" role="status">
          {error ? `${error} ` : "Platform safety reports are unavailable. "}
          An unavailable queue is not an empty queue.
        </p>
      ) : null}
      {state === "ready" && page ? (
        <>
          <p className="page-note" role="status">
            {page.total.toLocaleString("en")} {page.status} platform safety
            report{page.total === 1 ? "" : "s"}. {page.notice}
          </p>
          {page.status === "open" && page.items.length > 0 ? (
            <QueueAge
              createdAt={page.items.map(item => item.createdAt)}
              now={now ?? Date.now()}
            />
          ) : null}
          {page.items.length > 1 ? (
            <ReportGroupsPanel
              reports={page.items}
              now={now}
              noun="safety reports"
            />
          ) : null}
          {page.items.length === 0 ? (
            <p className="page-note">
              No {page.status} platform safety reports in this page.
            </p>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <caption>
                  Platform safety reports, newest identifier first
                </caption>
                <thead>
                  <tr>
                    <th>Report</th>
                    <th>Subject</th>
                    <th>Target</th>
                    <th>Reason</th>
                    <th>Open on target</th>
                  </tr>
                </thead>
                <tbody>
                  {page.items.map(item => (
                    <tr key={item.id}>
                      <th scope="row">#{item.id}</th>
                      <td>{item.subjectName || "Subject name unavailable"}</td>
                      <td>
                        {item.targetType} {item.targetId}
                      </td>
                      <td>{item.reason}</td>
                      <td>{item.openRelated}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="toolbar">
            <button
              className="btn btn-secondary"
              type="button"
              disabled={cursors.length < 2}
              onClick={() => {
                const previous = cursors.slice(0, -1);
                setCursors(previous);
                setCursor(previous.at(-1) ?? null);
              }}
            >
              Previous page
            </button>
            <button
              className="btn btn-secondary"
              type="button"
              disabled={page.nextCursor === null}
              onClick={() => {
                if (page.nextCursor === null) return;
                setCursors(current => [...current, page.nextCursor]);
                setCursor(page.nextCursor);
              }}
            >
              Next page
            </button>
          </div>
        </>
      ) : null}
    </section>
  );
}
