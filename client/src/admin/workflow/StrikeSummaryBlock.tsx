// Author: Grok
import * as React from "react";
import {
  STRIKE_ADVICE_COPY,
  type StrikeAdvice,
} from "@shared/workflow/strikes";
import { Badge, type BadgeTone } from "../ui";
import { useResource, useWorkflow } from "./WorkflowProvider";
import { formatDay } from "./format";

const TONE: Record<StrikeAdvice, BadgeTone> = {
  none: "green",
  watch: "neutral",
  review: "amber",
  escalate: "coral",
};
const READERS = ["owner", "admin", "moderator"];

/**
 * Recent moderation history for one person. Advisory: the console never acts on
 * the number, it only gives a reviewer context before they decide.
 */
function count(value: number, noun: string) {
  return `${value} ${noun}${value === 1 ? "" : "s"}`;
}

export function StrikeSummaryBlock({ userId }: { userId: string }) {
  const workflow = useWorkflow();
  const allowed = READERS.includes(workflow.role);
  const strikes = useResource(
    allowed ? () => workflow.client.loadStrikes(userId) : null,
    `${workflow.mode}:${workflow.role}:${userId}`
  );
  const headingId = React.useId();
  if (!allowed) return null;
  const summary = strikes.data;
  return (
    <section className="wf-section" aria-labelledby={headingId}>
      <h3 id={headingId}>Recent history</h3>
      {strikes.loading && !summary ? (
        <p className="table-note" role="status">
          Loading history…
        </p>
      ) : null}
      {strikes.error ? (
        <p className="form-error" role="alert">
          History is unavailable: {strikes.error}{" "}
          <button type="button" className="text-link" onClick={strikes.reload}>
            Try again
          </button>
        </p>
      ) : null}
      {summary ? (
        <>
          <p>
            <Badge tone={TONE[summary.advice]}>
              {summary.strikes} {summary.strikes === 1 ? "strike" : "strikes"}
            </Badge>{" "}
            in the last {summary.windowDays} days.{" "}
            {STRIKE_ADVICE_COPY[summary.advice]}
          </p>
          <ul className="wf-facts" aria-label="History counts">
            <li>{count(summary.counts.actionedReports, "report")} acted on</li>
            <li>
              {count(summary.counts.dismissedReports, "report")} dismissed
            </li>
            <li>{count(summary.counts.openReports, "report")} open</li>
            <li>{count(summary.counts.suspensions, "suspension")}</li>
          </ul>
          {summary.nextExpiryAt ? (
            <p className="table-note">
              The oldest counted strike leaves the window on{" "}
              {formatDay(summary.nextExpiryAt)}.
            </p>
          ) : null}
          <p className="table-note">
            Advisory only. Nothing is done automatically, and the reporter is
            never shown.
          </p>
        </>
      ) : null}
    </section>
  );
}
