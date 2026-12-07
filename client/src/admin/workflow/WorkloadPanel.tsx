// Author: Grok
import * as React from "react";
import { Badge } from "../ui";
import { useResource, useWorkflow } from "./WorkflowProvider";
import { ageLabel } from "./format";

const MANAGERS = ["owner", "admin"];

/**
 * How much claimed review work each reviewer holds. Counts only: no case,
 * circle or subject. Moving a case to someone else is done with the existing
 * review handoff controls, which apply their own limits and are audited.
 */
export function WorkloadPanel() {
  const workflow = useWorkflow();
  const allowed = MANAGERS.includes(workflow.role);
  const workload = useResource(
    allowed ? () => workflow.client.loadWorkload() : null,
    `${workflow.mode}:${workflow.role}`
  );
  const headingId = React.useId();
  if (!allowed) return null;
  const report = workload.data;
  const now = Date.now();
  return (
    <section className="panel wf-panel" aria-labelledby={headingId}>
      <div className="panel-head">
        <div>
          <h2 id={headingId}>Reviewer workload</h2>
          <p>
            Claimed review cases per reviewer. To move a case, use the review
            handoff controls in the Data workspace.
          </p>
        </div>
      </div>
      <div className="wf-body">
        {workload.loading && !report ? (
          <p className="table-note" role="status">
            Loading workload…
          </p>
        ) : null}
        {workload.error ? (
          <p className="form-error" role="alert">
            Workload is unavailable: {workload.error}{" "}
            <button
              type="button"
              className="text-link"
              onClick={workload.reload}
            >
              Try again
            </button>
          </p>
        ) : null}
        {report && report.reviewers.length === 0 ? (
          <p className="table-note">No active reviewers.</p>
        ) : null}
        {report && report.reviewers.length > 0 ? (
          <table className="data-table wf-table">
            <caption className="sr-only">
              Claimed review cases per reviewer
            </caption>
            <thead>
              <tr>
                <th scope="col">Reviewer</th>
                <th scope="col">Claimed</th>
                <th scope="col">Longest held</th>
              </tr>
            </thead>
            <tbody>
              {report.reviewers.map(reviewer => {
                const near =
                  reviewer.claimedCases >= Math.ceil(report.capacity * 0.8);
                return (
                  <tr key={reviewer.operatorId}>
                    <th scope="row">
                      {reviewer.name}
                      <span className="table-note"> · {reviewer.role}</span>
                    </th>
                    <td>
                      <meter
                        min={0}
                        max={report.capacity}
                        value={Math.min(reviewer.claimedCases, report.capacity)}
                        aria-label={`${reviewer.name} holds ${reviewer.claimedCases} of ${report.capacity} cases`}
                      />{" "}
                      {reviewer.claimedCases} of {report.capacity}{" "}
                      {near ? <Badge tone="amber">Near the limit</Badge> : null}
                    </td>
                    <td>
                      {reviewer.oldestClaimAt
                        ? ageLabel(reviewer.oldestClaimAt, now)
                        : "Nothing held"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : null}
      </div>
    </section>
  );
}
