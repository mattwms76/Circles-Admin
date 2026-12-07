// Author: Grok
import * as React from "react";
import { toast } from "sonner";
import {
  ANNOUNCEMENT_LIMITS,
  ANNOUNCEMENT_SEVERITIES,
  announcementState,
  type AnnouncementSeverity,
  type AnnouncementState,
} from "@shared/workflow/announcements";
import { Badge, type BadgeTone } from "../ui";
import { useResource, useWorkflow } from "./WorkflowProvider";
import { formatWhen, messageOf } from "./format";

const STATE_TONE: Record<AnnouncementState, BadgeTone> = {
  active: "green",
  scheduled: "amber",
  ended: "neutral",
  withdrawn: "neutral",
};

/** `datetime-local` has no zone; read it as the operator's local time. */
function localToIso(value: string): string {
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? new Date(time).toISOString() : "";
}

function localInput(offsetMs: number): string {
  const date = new Date(Date.now() + offsetMs);
  date.setSeconds(0, 0);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * Notices the mobile app may show. Only the owner writes them. They reach end
 * users only once the app reads the fixed announcements reader described in
 * docs/announcements-contract.md; until then this is a prepared notice, not a
 * live banner.
 */
export function AnnouncementsManager() {
  const workflow = useWorkflow();
  const isOwner = workflow.role === "owner";
  const list = useResource(
    () => workflow.client.listAnnouncements(),
    `${workflow.mode}:${workflow.role}`
  );
  const [title, setTitle] = React.useState("");
  const [body, setBody] = React.useState("");
  const [severity, setSeverity] = React.useState<AnnouncementSeverity>("info");
  const [startsAt, setStartsAt] = React.useState(() => localInput(0));
  const [endsAt, setEndsAt] = React.useState(() => localInput(86_400_000));
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState("");
  const headingId = React.useId();
  const ids = {
    title: React.useId(),
    body: React.useId(),
    severity: React.useId(),
    start: React.useId(),
    end: React.useId(),
  };

  async function create(event: React.FormEvent) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError("");
    try {
      await workflow.client.createAnnouncement({
        title: title.trim(),
        body: body.trim(),
        severity,
        startsAt: localToIso(startsAt),
        endsAt: localToIso(endsAt),
      });
      setTitle("");
      setBody("");
      toast.success("Announcement saved");
      list.reload();
    } catch (cause) {
      setError(messageOf(cause, "The announcement could not be saved."));
    } finally {
      setPending(false);
    }
  }

  async function withdraw(id: string) {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      await workflow.client.withdrawAnnouncement(id);
      toast.success("Announcement withdrawn");
      list.reload();
    } catch (cause) {
      setError(messageOf(cause, "The announcement could not be withdrawn."));
    } finally {
      setPending(false);
    }
  }

  const now = Date.now();
  const rows = list.data ?? [];
  return (
    <section className="panel wf-panel" aria-labelledby={headingId}>
      <div className="panel-head">
        <div>
          <h2 id={headingId}>Announcements</h2>
          <p>
            Notices for the mobile app, such as planned maintenance. Up to{" "}
            {ANNOUNCEMENT_LIMITS.maxActive} can be active or scheduled, each for
            at most {ANNOUNCEMENT_LIMITS.maxDays} days. The app must read them
            through the announcements reader before anyone sees one.
          </p>
        </div>
      </div>
      <div className="wf-body">
        {list.loading && !list.data ? (
          <p className="table-note" role="status">
            Loading announcements…
          </p>
        ) : null}
        {list.error ? (
          <p className="form-error" role="alert">
            Announcements are unavailable: {list.error}{" "}
            <button type="button" className="text-link" onClick={list.reload}>
              Try again
            </button>
          </p>
        ) : null}
        {list.data && rows.length === 0 ? (
          <p className="table-note">No announcements yet.</p>
        ) : null}
        {rows.length > 0 ? (
          <ul className="wf-list" aria-label="Announcements">
            {rows.map(item => {
              const state = announcementState(item, now);
              return (
                <li key={item.id}>
                  <p>
                    <strong>{item.title}</strong>{" "}
                    <Badge tone={STATE_TONE[state]}>{state}</Badge>{" "}
                    <Badge>{item.severity}</Badge>
                  </p>
                  <p className="wf-note-body">{item.body}</p>
                  <p className="table-note">
                    {formatWhen(item.startsAt)} to {formatWhen(item.endsAt)} ·{" "}
                    {item.authorName}
                  </p>
                  {isOwner && (state === "active" || state === "scheduled") ? (
                    <button
                      type="button"
                      className="btn btn-ghost"
                      disabled={pending}
                      aria-label={`Withdraw announcement ${item.title}`}
                      onClick={() => void withdraw(item.id)}
                    >
                      Withdraw
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : null}
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
        {isOwner ? (
          <form onSubmit={create} className="wf-form">
            <h3>New announcement</h3>
            <label className="field-label" htmlFor={ids.title}>
              Title
            </label>
            <input
              id={ids.title}
              className="input"
              maxLength={ANNOUNCEMENT_LIMITS.maxTitle}
              value={title}
              onChange={event => setTitle(event.target.value)}
            />
            <label className="field-label" htmlFor={ids.body}>
              Message
            </label>
            <textarea
              id={ids.body}
              className="input"
              rows={3}
              maxLength={ANNOUNCEMENT_LIMITS.maxBody}
              value={body}
              onChange={event => setBody(event.target.value)}
            />
            <label className="field-label" htmlFor={ids.severity}>
              Severity
            </label>
            <select
              id={ids.severity}
              className="input"
              value={severity}
              onChange={event =>
                setSeverity(event.target.value as AnnouncementSeverity)
              }
            >
              {ANNOUNCEMENT_SEVERITIES.map(value => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
            <label className="field-label" htmlFor={ids.start}>
              Starts
            </label>
            <input
              id={ids.start}
              type="datetime-local"
              className="input"
              value={startsAt}
              onChange={event => setStartsAt(event.target.value)}
            />
            <label className="field-label" htmlFor={ids.end}>
              Ends
            </label>
            <input
              id={ids.end}
              type="datetime-local"
              className="input"
              value={endsAt}
              onChange={event => setEndsAt(event.target.value)}
            />
            <button
              type="submit"
              className="btn btn-secondary"
              disabled={pending || !title.trim() || !body.trim()}
            >
              {pending ? "Saving…" : "Save announcement"}
            </button>
          </form>
        ) : (
          <p className="table-note">Only the owner can write announcements.</p>
        )}
      </div>
    </section>
  );
}
