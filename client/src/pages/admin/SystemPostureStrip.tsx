// Author: Grok
import * as React from "react";
import { Link } from "wouter";
import type { SystemPosture } from "@shared/posture";

/**
 * Four binary signals across the top of the overview.
 *
 * Deliberately not charts: an operator opening the console needs "is anything
 * wrong right now", and a sparkline answers a different question. Unknown is a
 * first-class state — a signal the console cannot read says so, with the reason,
 * instead of rendering a reassuring green.
 */
const LABELS: Record<keyof Omit<SystemPosture, "checkedAt">, string> = {
  database: "Control-plane database",
  schemaDrift: "Source contract",
  sessions: "Admin sessions",
  backup: "Backups",
};

const ORDER: (keyof Omit<SystemPosture, "checkedAt">)[] = [
  "database",
  "schemaDrift",
  "sessions",
  "backup",
];

export function SystemPostureStrip({
  posture,
  loading,
  error,
}: {
  posture: SystemPosture | null;
  loading: boolean;
  error: string;
}) {
  if (loading)
    return (
      <section className="panel posture-strip" aria-busy="true">
        <p className="page-note">Checking system posture…</p>
      </section>
    );
  if (error || !posture)
    return (
      <section className="panel posture-strip">
        <p className="page-note" role="status">
          {error
            ? `System posture could not be read: ${error}`
            : "System posture is unavailable."}
        </p>
      </section>
    );

  return (
    <section
      className="panel posture-strip"
      aria-label="System posture"
      aria-live="polite"
    >
      <div className="posture-grid">
        {ORDER.map(key => {
          // A malformed payload must degrade the strip, never crash the overview.
          const signal = posture[key] ?? {
            state: "unknown" as const,
            detail: "This signal was not returned.",
          };
          const body = (
            <>
              <span
                className={`posture-dot posture-${signal.state}`}
                aria-hidden="true"
              />
              <span>
                <strong>{LABELS[key]}</strong>
                <small>{signal.detail}</small>
              </span>
              <span className="sr-only">
                {signal.state === "ok"
                  ? "Healthy"
                  : signal.state === "warn"
                    ? "Needs attention"
                    : "Unknown"}
              </span>
            </>
          );
          return signal.href ? (
            <Link
              key={key}
              href={signal.href}
              className="posture-item posture-linked"
            >
              {body}
            </Link>
          ) : (
            <div key={key} className="posture-item">
              {body}
            </div>
          );
        })}
      </div>
    </section>
  );
}
