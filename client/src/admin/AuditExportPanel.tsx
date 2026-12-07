// Author: Grok
import * as React from "react";
import type { AdminSnapshot, AuditEntry } from "@shared/admin";
import {
  AUDIT_EXPORT_CHUNK_SIZE,
  AUDIT_EXPORT_MAX_ACTION_LENGTH,
  AUDIT_EXPORT_MAX_DAYS,
  AUDIT_EXPORT_MAX_ROWS,
  type AuditExportResponse,
} from "@shared/enhancements/audit-export";
import { downloadCsv } from "./demo";
import { adminDataFetch } from "./useData";

export interface AuditExportPanelProps {
  data: AdminSnapshot;
}

type ExportResult = {
  entries: number;
  cap: number;
  truncated: boolean;
  asOf: string;
  demo: boolean;
};

const CAP_OPTIONS = [100, 250, 500, AUDIT_EXPORT_MAX_ROWS] as const;

function utcDateInput(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function initialReviewStart(): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() - 29);
  return utcDateInput(date);
}

function toUtcInterval(startDate: string, endDate: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate))
    throw new Error("Choose a UTC start date.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(endDate))
    throw new Error("Choose a UTC end date.");
  const start = new Date(`${startDate}T00:00:00.000Z`);
  const endInclusive = new Date(`${endDate}T00:00:00.000Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(endInclusive.getTime()))
    throw new Error("Choose valid UTC calendar dates.");
  if (endInclusive.getTime() < start.getTime())
    throw new Error("The UTC end date must be on or after the start date.");
  const end = new Date(endInclusive.getTime() + 86_400_000);
  if (end.getTime() - start.getTime() > AUDIT_EXPORT_MAX_DAYS * 86_400_000)
    throw new Error(
      `Review periods may not exceed ${AUDIT_EXPORT_MAX_DAYS} days.`
    );
  return { start: start.toISOString(), end: end.toISOString() };
}

function exportRows(entries: AuditEntry[]): Record<string, unknown>[] {
  return entries.map(entry => ({
    timestamp: entry.createdAt,
    actor: entry.actor,
    role: entry.actorRole,
    action: entry.action,
    target: entry.target,
    targetId: entry.targetId,
    note: entry.note,
  }));
}

function responseIsValid(value: unknown): value is AuditExportResponse {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const response = value as Partial<AuditExportResponse>;
  return (
    Array.isArray(response.entries) &&
    typeof response.cap === "number" &&
    Number.isSafeInteger(response.cap) &&
    typeof response.truncated === "boolean" &&
    typeof response.asOf === "string" &&
    (typeof response.nextCursor === "string" || response.nextCursor === null)
  );
}

function matchingSample(
  entries: AuditEntry[],
  start: string,
  end: string,
  action: string | undefined
): AuditEntry[] {
  const startAt = new Date(start).getTime();
  const endAt = new Date(end).getTime();
  return entries.filter(entry => {
    const createdAt = new Date(entry.createdAt).getTime();
    return (
      Number.isFinite(createdAt) &&
      createdAt >= startAt &&
      createdAt < endAt &&
      (!action || entry.action === action)
    );
  });
}

/**
 * Independent audit-export control intended for the audit workspace mount.
 * Live records come only from the bounded POST endpoint, never `data.audit`.
 */
export function AuditExportPanel({ data }: AuditExportPanelProps) {
  const [startDate, setStartDate] = React.useState(initialReviewStart);
  const [endDate, setEndDate] = React.useState(() => utcDateInput(new Date()));
  const [action, setAction] = React.useState("");
  const [cap, setCap] = React.useState<number>(100);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const [result, setResult] = React.useState<ExportResult | null>(null);

  const identity = `${data.connection.mode}:${data.actor.operatorId ?? data.actor.id}:${data.actor.role}`;
  const identityRef = React.useRef(identity);
  identityRef.current = identity;
  const mountedRef = React.useRef(false);
  const operationRef = React.useRef(0);
  const abortRef = React.useRef<AbortController | null>(null);
  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      operationRef.current++;
      abortRef.current?.abort();
    };
  }, []);

  const isLive = data.connection.mode === "live";
  const roleAllowed =
    data.actor.role === "owner" || data.actor.role === "admin";
  const canExport = roleAllowed && (isLive || data.connection.mode === "demo");

  React.useEffect(() => {
    setError("");
    setResult(null);
  }, [identity]);

  async function exportAudit() {
    const operationIdentity = identity;
    const operation = ++operationRef.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const isCurrent = () =>
      mountedRef.current &&
      identityRef.current === operationIdentity &&
      operationRef.current === operation;
    setError("");
    setResult(null);
    const trimmedAction = action.trim();
    if (Array.from(trimmedAction).length > AUDIT_EXPORT_MAX_ACTION_LENGTH) {
      setError(
        `Action must be at most ${AUDIT_EXPORT_MAX_ACTION_LENGTH} characters.`
      );
      return;
    }

    let interval: { start: string; end: string };
    try {
      interval = toUtcInterval(startDate, endDate);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Review period is invalid."
      );
      return;
    }

    if (!CAP_OPTIONS.includes(cap as (typeof CAP_OPTIONS)[number])) {
      setError("Choose one of the bounded export row caps.");
      return;
    }

    setBusy(true);
    try {
      if (!isLive) {
        const matching = matchingSample(
          data.audit,
          interval.start,
          interval.end,
          trimmedAction || undefined
        );
        const entries = matching.slice(0, cap);
        if (entries.length) {
          downloadCsv(
            `circles-admin-demo-audit-${startDate}-to-${endDate}.csv`,
            exportRows(entries)
          );
        }
        setResult({
          entries: entries.length,
          cap,
          truncated: matching.length > entries.length,
          asOf: new Date().toISOString(),
          demo: true,
        });
        return;
      }

      const entries: AuditEntry[] = [];
      const maxChunks = Math.ceil(cap / AUDIT_EXPORT_CHUNK_SIZE);
      let cursor: string | undefined;
      let truncated = false;
      let asOf = "";
      for (let page = 0; page < maxChunks; page += 1) {
        const response = await adminDataFetch<unknown>(
          "/api/admin/audit/export",
          {
            method: "POST",
            signal: controller.signal,
            headers: {
              "Content-Type": "application/json",
              "x-circles-admin": "1",
            },
            body: JSON.stringify({
              start: interval.start,
              end: interval.end,
              action: trimmedAction || undefined,
              cap,
              cursor,
            }),
          }
        );
        if (!isCurrent()) return;
        if (!responseIsValid(response) || response.cap !== cap)
          throw new Error("The audit export response was invalid.");
        entries.push(...response.entries);
        asOf = response.asOf;
        truncated = truncated || response.truncated;
        cursor = response.nextCursor ?? undefined;
        if (!cursor) break;
      }

      // The fixed upper bound above is defense in depth against a malformed
      // response. It never turns export into an unbounded pagination loop.
      truncated = truncated || Boolean(cursor);
      if (!isCurrent()) return;
      const boundedEntries = entries.slice(0, cap);
      if (boundedEntries.length) {
        downloadCsv(
          `circles-admin-audit-${startDate}-to-${endDate}.csv`,
          exportRows(boundedEntries)
        );
      }
      setResult({
        entries: boundedEntries.length,
        cap,
        truncated,
        asOf: asOf || new Date().toISOString(),
        demo: false,
      });
    } catch (cause) {
      if (!isCurrent()) return;
      setError(
        cause instanceof Error
          ? cause.message
          : "The audit export could not be completed."
      );
    } finally {
      if (isCurrent()) setBusy(false);
    }
  }

  return (
    <section
      className="panel operations-page"
      aria-labelledby="audit-export-title"
    >
      <header className="panel-head operations-header">
        <div>
          <p className="eyebrow">Bounded review export</p>
          <h3 id="audit-export-title">Export audit review period</h3>
          <p className="muted">
            Uses a UTC start-inclusive/end-exclusive review interval, an exact
            optional action, and an explicit cap of at most{" "}
            {AUDIT_EXPORT_MAX_ROWS.toLocaleString()} rows.
          </p>
        </div>
      </header>

      {!canExport ? (
        <p className="page-note" role="status">
          Audit exports are available only to owner and admin roles. Moderator
          audit summaries remain unchanged and cannot be exported here.
        </p>
      ) : (
        <>
          {isLive ? (
            <p className="page-note" role="status">
              Live exports load fresh server-authorized audit chunks; the capped
              audit snapshot is not used for this export.
            </p>
          ) : (
            <p className="page-note" role="status">
              Demo sample only: this downloads matching synthetic records
              already present in the local demo workspace. It is not a live
              audit-history export or proof of a live connection.
            </p>
          )}
          <div className="form-grid">
            <label className="field">
              <span className="field-label">UTC start date</span>
              <input
                className="input"
                type="date"
                value={startDate}
                onChange={event => setStartDate(event.target.value)}
                disabled={busy}
              />
            </label>
            <label className="field">
              <span className="field-label">UTC end date (inclusive)</span>
              <input
                className="input"
                type="date"
                value={endDate}
                onChange={event => setEndDate(event.target.value)}
                disabled={busy}
              />
            </label>
            <label className="field">
              <span className="field-label">Exact action (optional)</span>
              <input
                className="input"
                type="text"
                value={action}
                maxLength={AUDIT_EXPORT_MAX_ACTION_LENGTH + 1}
                onChange={event => setAction(event.target.value)}
                placeholder="For example: report.resolve"
                disabled={busy}
              />
            </label>
            <label className="field">
              <span className="field-label">Export row cap</span>
              <select
                className="input"
                value={cap}
                onChange={event => setCap(Number(event.target.value))}
                disabled={busy}
              >
                {CAP_OPTIONS.map(option => (
                  <option key={option} value={option}>
                    {option.toLocaleString()} rows
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="toolbar">
            <button
              className="btn btn-secondary"
              type="button"
              onClick={() => void exportAudit()}
              disabled={busy}
            >
              {busy ? "Preparing bounded export…" : "Export audit CSV"}
            </button>
          </div>
          {error ? (
            <p className="page-note page-note-error" role="alert">
              {error}
            </p>
          ) : null}
          {result ? (
            <p className="page-note" role="status">
              {result.entries
                ? `${result.demo ? "Sampled" : "Exported"} ${result.entries.toLocaleString()} ${result.entries === 1 ? "record" : "records"}.`
                : "No matching records were returned."}{" "}
              {result.cap.toLocaleString()}-row cap;{" "}
              {result.truncated
                ? "additional matching records were truncated by that cap."
                : "no additional matching records were reported within that cap."}{" "}
              As of {result.asOf}.
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}

export default AuditExportPanel;
