// Author: Grok
import * as React from "react";
import type { AuditEntry } from "@shared/admin";
import { api } from "@/admin/useAdmin";

/**
 * The audit trail for the record currently open in a detail dialog.
 *
 * A moderator deciding a case needs the history that led to it: earlier
 * decisions, re-reports after a dismissal, a suspension that landed in between.
 * Without it every decision is made from the single snapshot on screen.
 *
 * Fails quiet: history is context, so a lookup that cannot be read shows one
 * line rather than blocking the record or shouting an alert.
 */
export function RecordHistory({
  targetKind,
  targetId,
  live,
}: {
  targetKind: string | null;
  targetId: string | null;
  /**
   * Only the live workspace has an admin API. Demo must never call it: the
   * request can only answer 401, and a 401 is treated as an expired session,
   * which resets the demo and opens the connection dialog over the record.
   */
  live: boolean;
}) {
  const [entries, setEntries] = React.useState<AuditEntry[] | null>(null);
  const [error, setError] = React.useState("");

  React.useEffect(() => {
    if (!targetKind || !targetId) {
      setEntries(null);
      setError("");
      return;
    }
    // Demo mode and jsdom have no admin API; skip the lookup entirely rather
    // than issuing a request that can only fail.
    if (!live || typeof fetch !== "function") return;
    let cancelled = false;
    setEntries(null);
    setError("");
    void api<{ entries: AuditEntry[] }>(
      `/api/admin/record-history?kind=${encodeURIComponent(targetKind)}&id=${encodeURIComponent(targetId)}`
    )
      .then(next => {
        // Never trust the envelope: a malformed response is "no history", not a
        // crash inside a detail dialog the operator is using.
        if (!cancelled)
          setEntries(Array.isArray(next?.entries) ? next.entries : []);
      })
      .catch(cause => {
        if (cancelled) return;
        setError(
          cause instanceof Error ? cause.message : "History is unavailable."
        );
      });
    return () => {
      cancelled = true;
    };
  }, [targetKind, targetId, live]);

  if (!targetKind || !targetId) return null;

  return (
    <section className="record-history" aria-label="Record history">
      <h3>History</h3>
      {!live ? (
        <p className="page-note muted">
          Record history is kept in the live workspace. Demo changes are listed
          in the audit log.
        </p>
      ) : error ? (
        <p className="page-note">{error}</p>
      ) : entries === null ? (
        <p className="page-note">Loading history…</p>
      ) : entries.length === 0 ? (
        <p className="page-note muted">No recorded history for this record.</p>
      ) : (
        <ul className="record-history-list">
          {entries.map(entry => (
            <li key={entry.id}>
              <span className="record-history-when">
                {new Date(entry.createdAt).toLocaleString("en-GB", {
                  day: "numeric",
                  month: "short",
                  year: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </span>
              <span>
                <strong>{entry.action}</strong>
                {entry.actor ? <> by {entry.actor}</> : null}
              </span>
              {entry.note ? (
                <span className="record-history-note">{entry.note}</span>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
