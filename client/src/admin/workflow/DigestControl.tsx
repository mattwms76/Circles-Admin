// Author: Grok
import * as React from "react";
import { useWorkflow } from "./WorkflowProvider";
import { messageOf } from "./format";

const MANAGERS = ["owner", "admin"];

/**
 * Sends the safety digest to the configured webhook now. It carries counts only:
 * no names, emails, report text or reporter identity. Scheduling it daily is done
 * by the deployment calling this request on a timer, not by this page.
 */
export function DigestControl() {
  const workflow = useWorkflow();
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState("");
  const [result, setResult] = React.useState<{
    sent: boolean;
    preview: string;
  } | null>(null);
  const headingId = React.useId();
  if (!MANAGERS.includes(workflow.role)) return null;

  async function send() {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      setResult(await workflow.client.sendDigest());
    } catch (cause) {
      setResult(null);
      setError(messageOf(cause, "The digest could not be built."));
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="panel wf-panel" aria-labelledby={headingId}>
      <div className="panel-head">
        <div>
          <h2 id={headingId}>Safety digest</h2>
          <p>
            A short summary of open reports and claimed cases, sent to the
            digest webhook. Counts only. Nothing identifying leaves the console.
          </p>
        </div>
      </div>
      <div className="wf-body">
        <button
          type="button"
          className="btn btn-secondary"
          disabled={pending}
          onClick={() => void send()}
        >
          {pending ? "Building…" : "Send the digest now"}
        </button>
        <div aria-live="polite">
          {result ? (
            <>
              <p className="table-note">
                {result.sent
                  ? "Sent to the digest webhook."
                  : workflow.mode === "demo"
                    ? "Nothing was sent. The demo workspace never contacts a webhook."
                    : "Nothing was sent: no digest webhook is configured. This is what it would have said."}
              </p>
              <pre className="wf-preview">{result.preview}</pre>
            </>
          ) : null}
          {error ? (
            <p className="form-error" role="alert">
              {error}
            </p>
          ) : null}
        </div>
        <p className="table-note">
          To send it on a schedule, have your scheduler call the digest request
          with an operator session. The console runs no timer of its own, so a
          deployment with several copies never sends it twice.
        </p>
      </div>
    </section>
  );
}
