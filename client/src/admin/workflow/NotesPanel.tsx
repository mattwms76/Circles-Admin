// Author: Grok
import * as React from "react";
import { toast } from "sonner";
import { NOTE_LIMITS, type NoteSubjectKind } from "@shared/workflow/notes";
import { useResource, useWorkflow } from "./WorkflowProvider";
import { formatWhen, messageOf } from "./format";

const WRITERS = ["owner", "admin", "moderator"];

/**
 * Append-only notes on one record. Every operator can read them; owners, admins
 * and moderators can add. A note cannot be edited or deleted, and each addition
 * is written to the audit log by the server.
 */
export function NotesPanel({
  kind,
  id,
}: {
  kind: NoteSubjectKind;
  id: string;
}) {
  const workflow = useWorkflow();
  const canWrite = WRITERS.includes(workflow.role);
  const notes = useResource(
    () => workflow.client.listNotes(kind, id),
    `${workflow.mode}:${workflow.role}:${kind}:${id}`
  );
  const [draft, setDraft] = React.useState("");
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState("");
  const headingId = React.useId();
  const fieldId = React.useId();

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (pending) return;
    const body = draft.trim();
    if (!body) {
      setError("Write a note before adding it.");
      return;
    }
    setPending(true);
    setError("");
    try {
      await workflow.client.addNote({ subjectKind: kind, subjectId: id, body });
      setDraft("");
      toast.success("Note added");
      notes.reload();
    } catch (cause) {
      setError(messageOf(cause, "The note could not be added."));
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="wf-section" aria-labelledby={headingId}>
      <h3 id={headingId}>Operator notes</h3>
      <p className="table-note">
        Shared with every operator. Notes cannot be edited or deleted, and each
        one is recorded in the audit log.
      </p>
      {notes.loading && !notes.data ? (
        <p className="table-note" role="status">
          Loading notes…
        </p>
      ) : null}
      {notes.error ? (
        <p className="form-error" role="alert">
          Notes are unavailable: {notes.error}{" "}
          <button type="button" className="text-link" onClick={notes.reload}>
            Try again
          </button>
        </p>
      ) : null}
      {notes.data && notes.data.length === 0 ? (
        <p className="table-note">No notes on this record yet.</p>
      ) : null}
      {notes.data && notes.data.length > 0 ? (
        <ul className="wf-list" aria-label="Notes, newest first">
          {notes.data.map(note => (
            <li key={note.id}>
              <p className="wf-note-body">{note.body}</p>
              <p className="table-note">
                {note.authorName} · {formatWhen(note.createdAt)}
              </p>
            </li>
          ))}
        </ul>
      ) : null}
      {canWrite ? (
        <form onSubmit={submit} className="wf-form">
          <label className="field-label" htmlFor={fieldId}>
            Add a note
          </label>
          <textarea
            id={fieldId}
            className="input"
            rows={3}
            maxLength={NOTE_LIMITS.maxBody}
            value={draft}
            disabled={pending}
            onChange={event => setDraft(event.target.value)}
            aria-describedby={error ? `${fieldId}-error` : undefined}
            aria-invalid={Boolean(error)}
          />
          <p className="table-note">
            {draft.trim().length}/{NOTE_LIMITS.maxBody} characters
          </p>
          {error ? (
            <p id={`${fieldId}-error`} className="form-error" role="alert">
              {error}
            </p>
          ) : null}
          <button
            type="submit"
            className="btn btn-secondary"
            disabled={pending || draft.trim() === ""}
          >
            {pending ? "Adding…" : "Add note"}
          </button>
        </form>
      ) : (
        <p className="table-note">Your role can read notes but not add them.</p>
      )}
    </section>
  );
}
