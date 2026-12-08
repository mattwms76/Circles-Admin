import * as React from "react";
import { toast } from "sonner";
import {
  APPEAL_STANCES,
  APPEAL_STATE_COPY,
  appealReviewState,
  canReviewAppeal,
  type AppealReviewState,
  type AppealStance,
  type SourceAppealRead,
} from "@shared/workflow/appeals";
import { Badge, type BadgeTone } from "../ui";
import { useResource, useWorkflow } from "./WorkflowProvider";
import { formatWhen, messageOf } from "./format";

const STANCE_LABEL: Record<AppealStance, string> = {
  restore: "Restore the post",
  keep: "Keep it removed",
  need_info: "Need more information",
};
const STATE_TONE: Record<AppealReviewState, BadgeTone> = {
  unreviewed: "neutral",
  needs_info: "amber",
  awaiting_second: "amber",
  confirmed_restore: "green",
  confirmed_keep: "neutral",
  disputed: "coral",
};
const REVIEWERS = ["owner", "admin", "moderator"];

export function sourceAppealCopy(
  read: SourceAppealRead | null,
  failed: boolean
): string {
  if (failed || !read || !read.available)
    return "The source appeal could not be read. This review stays advisory and does not decide it.";
  if (read.status === "none")
    return "No source appeal is filed for this post. This review stays advisory and does not decide it.";
  if (read.status === "pending")
    return "A source appeal is pending. This review does not decide it.";
  if (read.status === "upheld")
    return "The source appeal was upheld. This review does not change that decision.";
  return "The source appeal was overturned. This review does not change that decision.";
}

/**
 * Second-reviewer oversight for an appeal against a removal. Two different
 * operators must agree before the console calls a stance confirmed, and nobody
 * can review twice. A confirmed stance is a recommendation: restoring is still
 * the ordinary restore action with its own permission check.
 */
export function AppealOversight({ postId }: { postId: string }) {
  const workflow = useWorkflow();
  const allowed = REVIEWERS.includes(workflow.role);
  const reviews = useResource(
    allowed ? () => workflow.client.listAppealReviews([postId]) : null,
    `${workflow.mode}:${workflow.role}:${postId}`
  );
  const source = useResource(
    allowed ? () => workflow.client.readAppealStatus(postId) : null,
    `source:${workflow.mode}:${workflow.role}:${postId}`
  );
  const [stance, setStance] = React.useState<AppealStance>("restore");
  const [note, setNote] = React.useState("");
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState("");
  const headingId = React.useId();
  const noteId = React.useId();
  const stanceId = React.useId();
  if (!allowed) return null;

  const list = reviews.data ?? [];
  const state = appealReviewState(list);
  const meId = workflow.actorId;
  const mayReview = canReviewAppeal(meId, list);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError("");
    try {
      await workflow.client.submitAppealReview({
        postId,
        stance,
        note: note.trim(),
      });
      setNote("");
      toast.success("Review recorded");
      reviews.reload();
    } catch (cause) {
      setError(messageOf(cause, "The review could not be recorded."));
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="wf-section" aria-labelledby={headingId}>
      <h3 id={headingId}>Appeal review</h3>
      <p className="table-note">
        If the author appealed this removal, two different operators should
        agree before it is restored. Reviews here are advisory.
      </p>
      {source.loading && !source.data ? (
        <p className="table-note" role="status">
          Reading the source appeal…
        </p>
      ) : (
        <p className="table-note" data-testid="source-appeal-status">
          {sourceAppealCopy(source.data, Boolean(source.error) || !source.data)}
        </p>
      )}
      {reviews.loading && !reviews.data ? (
        <p className="table-note" role="status">
          Loading reviews…
        </p>
      ) : null}
      {reviews.error ? (
        <p className="form-error" role="alert">
          Reviews are unavailable: {reviews.error}{" "}
          <button type="button" className="text-link" onClick={reviews.reload}>
            Try again
          </button>
        </p>
      ) : null}
      {reviews.data ? (
        <>
          <p>
            <Badge tone={STATE_TONE[state]}>{state.replace(/_/g, " ")}</Badge>{" "}
            {APPEAL_STATE_COPY[state]}
          </p>
          {list.length > 0 ? (
            <ul className="wf-list" aria-label="Appeal reviews">
              {list.map(review => (
                <li key={review.id}>
                  <p>
                    <strong>{STANCE_LABEL[review.stance]}</strong>
                  </p>
                  <p className="wf-note-body">{review.note}</p>
                  <p className="table-note">
                    {review.reviewerName} · {formatWhen(review.createdAt)}
                  </p>
                </li>
              ))}
            </ul>
          ) : null}
          {mayReview ? (
            <form onSubmit={submit} className="wf-form">
              <label className="field-label" htmlFor={stanceId}>
                Your view
              </label>
              <select
                id={stanceId}
                className="input"
                value={stance}
                disabled={pending}
                onChange={event =>
                  setStance(event.target.value as AppealStance)
                }
              >
                {APPEAL_STANCES.map(value => (
                  <option key={value} value={value}>
                    {STANCE_LABEL[value]}
                  </option>
                ))}
              </select>
              <label className="field-label" htmlFor={noteId}>
                Why
              </label>
              <textarea
                id={noteId}
                className="input"
                rows={3}
                maxLength={500}
                value={note}
                disabled={pending}
                onChange={event => setNote(event.target.value)}
              />
              {error ? (
                <p className="form-error" role="alert">
                  {error}
                </p>
              ) : null}
              <button
                type="submit"
                className="btn btn-secondary"
                disabled={pending || note.trim() === ""}
              >
                {pending ? "Recording…" : "Record my review"}
              </button>
            </form>
          ) : (
            <p className="table-note">You have already reviewed this appeal.</p>
          )}
        </>
      ) : null}
    </section>
  );
}
