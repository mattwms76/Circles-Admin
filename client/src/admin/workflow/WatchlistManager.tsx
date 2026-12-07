// Author: Grok
import * as React from "react";
import { toast } from "sonner";
import { WATCHLIST_LIMITS } from "@shared/workflow/watchlist";
import { Badge } from "../ui";
import { useResource, useWorkflow } from "./WorkflowProvider";
import { messageOf } from "./format";

const MANAGERS = ["owner", "admin"];

/**
 * Literal terms that flag content for a person to look at. A term is never a
 * pattern and never triggers removal; it only adds a flag where text is shown.
 */
export function WatchlistManager() {
  const workflow = useWorkflow();
  const canManage = MANAGERS.includes(workflow.role);
  const terms = useResource(
    () => workflow.client.listWatchlist(),
    `${workflow.mode}:${workflow.role}`
  );
  const [term, setTerm] = React.useState("");
  const [wholeWord, setWholeWord] = React.useState(true);
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState("");
  const headingId = React.useId();
  const termId = React.useId();
  const wordId = React.useId();

  async function run(work: () => Promise<unknown>, done?: string) {
    setPending(true);
    setError("");
    try {
      await work();
      if (done) toast.success(done);
      terms.reload();
      workflow.reloadWatchlist();
      return true;
    } catch (cause) {
      setError(messageOf(cause, "The watchlist could not be changed."));
      return false;
    } finally {
      setPending(false);
    }
  }

  async function add(event: React.FormEvent) {
    event.preventDefault();
    if (pending) return;
    const ok = await run(
      () =>
        workflow.client.saveTerm({
          term: term.trim(),
          wholeWord,
          active: true,
        }),
      "Term added"
    );
    if (ok) setTerm("");
  }

  const rows = terms.data ?? [];
  return (
    <section className="panel wf-panel" aria-labelledby={headingId}>
      <div className="panel-head">
        <div>
          <h2 id={headingId}>Watchlist</h2>
          <p>
            Words and phrases that flag content for a closer look. Matching is
            literal text only. A flag never removes, hides or reports anything.
          </p>
        </div>
      </div>
      <div className="wf-body">
        {terms.loading && !terms.data ? (
          <p className="table-note" role="status">
            Loading watchlist…
          </p>
        ) : null}
        {terms.error ? (
          <p className="form-error" role="alert">
            The watchlist is unavailable: {terms.error}{" "}
            <button type="button" className="text-link" onClick={terms.reload}>
              Try again
            </button>
          </p>
        ) : null}
        {terms.data && rows.length === 0 ? (
          <p className="table-note">No terms yet.</p>
        ) : null}
        {rows.length > 0 ? (
          <ul className="wf-list" aria-label="Watchlist terms">
            {rows.map(item => (
              <li key={item.id}>
                <p>
                  <strong>{item.term}</strong>{" "}
                  <Badge tone={item.active ? "green" : "neutral"}>
                    {item.active ? "Active" : "Paused"}
                  </Badge>{" "}
                  <span className="table-note">
                    {item.wholeWord ? "whole word" : "anywhere in a word"}
                  </span>
                </p>
                {canManage ? (
                  <div className="button-row">
                    <button
                      type="button"
                      className="btn btn-ghost"
                      disabled={pending}
                      aria-label={`${item.active ? "Pause" : "Resume"} term ${item.term}`}
                      onClick={() =>
                        void run(() =>
                          workflow.client.saveTerm({
                            id: item.id,
                            term: item.term,
                            wholeWord: item.wholeWord,
                            active: !item.active,
                          })
                        )
                      }
                    >
                      {item.active ? "Pause" : "Resume"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      disabled={pending}
                      aria-label={`Remove term ${item.term}`}
                      onClick={() =>
                        void run(
                          () => workflow.client.removeTerm(item.id),
                          "Term removed"
                        )
                      }
                    >
                      Remove
                    </button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
        {canManage ? (
          <form onSubmit={add} className="wf-form">
            <h3>Add a term</h3>
            <label className="field-label" htmlFor={termId}>
              Term
            </label>
            <input
              id={termId}
              className="input"
              maxLength={WATCHLIST_LIMITS.maxTerm}
              value={term}
              onChange={event => setTerm(event.target.value)}
            />
            <label className="wf-check" htmlFor={wordId}>
              <input
                id={wordId}
                type="checkbox"
                checked={wholeWord}
                onChange={event => setWholeWord(event.target.checked)}
              />
              Match whole words only
            </label>
            <button
              type="submit"
              className="btn btn-secondary"
              disabled={
                pending || term.trim().length < WATCHLIST_LIMITS.minTerm
              }
            >
              {pending ? "Saving…" : "Add term"}
            </button>
          </form>
        ) : (
          <p className="table-note">
            Only owners and admins can change the watchlist.
          </p>
        )}
      </div>
    </section>
  );
}
