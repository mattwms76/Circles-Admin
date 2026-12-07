// Author: Grok
import * as React from "react";
import { toast } from "sonner";
import {
  REASON_KINDS,
  REASON_LIMITS,
  type ReasonKind,
  type ReasonTemplate,
} from "@shared/workflow/reasons";
import { Badge } from "../ui";
import { useResource, useWorkflow } from "./WorkflowProvider";
import { messageOf } from "./format";

const MANAGERS = ["owner", "admin"];

/** Owners and admins keep the reusable decision wording here. */
export function ReasonTemplateManager() {
  const workflow = useWorkflow();
  const canManage = MANAGERS.includes(workflow.role);
  const reasons = useResource(
    () => workflow.client.listReasons(),
    `${workflow.mode}:${workflow.role}`
  );
  const [kind, setKind] = React.useState<ReasonKind>("removal");
  const [title, setTitle] = React.useState("");
  const [body, setBody] = React.useState("");
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState("");
  const headingId = React.useId();
  const ids = {
    kind: React.useId(),
    title: React.useId(),
    body: React.useId(),
  };

  async function save(input: {
    id?: string;
    kind: ReasonKind;
    title: string;
    body: string;
    active: boolean;
  }) {
    setPending(true);
    setError("");
    try {
      await workflow.client.saveReason(input);
      reasons.reload();
      return true;
    } catch (cause) {
      setError(messageOf(cause, "The reason could not be saved."));
      return false;
    } finally {
      setPending(false);
    }
  }

  async function create(event: React.FormEvent) {
    event.preventDefault();
    if (pending) return;
    if (
      await save({ kind, title: title.trim(), body: body.trim(), active: true })
    ) {
      setTitle("");
      setBody("");
      toast.success("Reason saved");
    }
  }

  const rows = reasons.data ?? [];
  return (
    <section className="panel wf-panel" aria-labelledby={headingId}>
      <div className="panel-head">
        <div>
          <h2 id={headingId}>Decision reasons</h2>
          <p>
            Reusable wording for removals, dismissals, suspensions and
            restorations. Operators pick one to fill the reason box, then edit
            it. Each change is audited.
          </p>
        </div>
      </div>
      <div className="wf-body">
        {reasons.loading && !reasons.data ? (
          <p className="table-note" role="status">
            Loading reasons…
          </p>
        ) : null}
        {reasons.error ? (
          <p className="form-error" role="alert">
            Reasons are unavailable: {reasons.error}{" "}
            <button
              type="button"
              className="text-link"
              onClick={reasons.reload}
            >
              Try again
            </button>
          </p>
        ) : null}
        {REASON_KINDS.map(group => {
          const items = rows.filter(row => row.kind === group);
          return (
            <div key={group} className="wf-group">
              <h3>{group[0]!.toUpperCase() + group.slice(1)}</h3>
              {items.length === 0 ? (
                <p className="table-note">No reasons yet.</p>
              ) : (
                <ul className="wf-list">
                  {items.map(item => (
                    <ReasonRow
                      key={item.id}
                      item={item}
                      canManage={canManage}
                      pending={pending}
                      onToggle={() =>
                        void save({
                          id: item.id,
                          kind: item.kind,
                          title: item.title,
                          body: item.body,
                          active: !item.active,
                        })
                      }
                    />
                  ))}
                </ul>
              )}
            </div>
          );
        })}
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
        {canManage ? (
          <form onSubmit={create} className="wf-form">
            <h3>Add a reason</h3>
            <label className="field-label" htmlFor={ids.kind}>
              For
            </label>
            <select
              id={ids.kind}
              className="input"
              value={kind}
              onChange={event => setKind(event.target.value as ReasonKind)}
            >
              {REASON_KINDS.map(value => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
            <label className="field-label" htmlFor={ids.title}>
              Title
            </label>
            <input
              id={ids.title}
              className="input"
              maxLength={REASON_LIMITS.maxTitle}
              value={title}
              onChange={event => setTitle(event.target.value)}
            />
            <label className="field-label" htmlFor={ids.body}>
              Wording
            </label>
            <textarea
              id={ids.body}
              className="input"
              rows={3}
              maxLength={REASON_LIMITS.maxBody}
              value={body}
              onChange={event => setBody(event.target.value)}
            />
            <button
              type="submit"
              className="btn btn-secondary"
              disabled={pending || !title.trim() || !body.trim()}
            >
              {pending ? "Saving…" : "Save reason"}
            </button>
          </form>
        ) : (
          <p className="table-note">
            Only owners and admins can change saved reasons.
          </p>
        )}
      </div>
    </section>
  );
}

function ReasonRow({
  item,
  canManage,
  pending,
  onToggle,
}: {
  item: ReasonTemplate;
  canManage: boolean;
  pending: boolean;
  onToggle: () => void;
}) {
  return (
    <li>
      <p>
        <strong>{item.title}</strong>{" "}
        <Badge tone={item.active ? "green" : "neutral"}>
          {item.active ? "Active" : "Inactive"}
        </Badge>
      </p>
      <p className="wf-note-body">{item.body}</p>
      {canManage ? (
        <button
          type="button"
          className="btn btn-ghost"
          disabled={pending}
          onClick={onToggle}
          aria-label={`${item.active ? "Deactivate" : "Activate"} reason ${item.title}`}
        >
          {item.active ? "Deactivate" : "Activate"}
        </button>
      ) : null}
    </li>
  );
}
