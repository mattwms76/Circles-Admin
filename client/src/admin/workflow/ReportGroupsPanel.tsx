// Author: Grok
import * as React from "react";
import {
  groupReportsByTarget,
  type GroupableReport,
} from "@shared/workflow/report-groups";
import { ageLabel } from "./format";

/**
 * A view over the reports already on screen that collapses those about the same
 * target, so a repeatedly reported item is reviewed once. It reads the loaded
 * list only; it never changes a report or its status.
 */
export function ReportGroupsPanel({
  reports,
  now,
  noun = "reports",
}: {
  reports: readonly GroupableReport[];
  now?: number;
  noun?: string;
}) {
  const [open, setOpen] = React.useState(false);
  const panelId = React.useId();
  const repeated = React.useMemo(
    () => groupReportsByTarget(reports).filter(group => group.count > 1),
    [reports]
  );
  const clock = now ?? Date.now();
  return (
    <div className="wf-groups">
      <button
        type="button"
        className="btn btn-secondary"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen(value => !value)}
      >
        Related {noun} by target
        {repeated.length > 0 ? ` (${repeated.length})` : ""}
      </button>
      <div id={panelId} hidden={!open}>
        {open ? (
          repeated.length === 0 ? (
            <p className="table-note" role="status">
              No target has more than one {noun.replace(/s$/, "")} in this view.
            </p>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <caption>
                  Targets with more than one {noun.replace(/s$/, "")} in this
                  view, most reported first
                </caption>
                <thead>
                  <tr>
                    <th>Target</th>
                    <th>Reports</th>
                    <th>Reasons</th>
                    <th>Waiting since</th>
                  </tr>
                </thead>
                <tbody>
                  {repeated.map(group => (
                    <tr key={group.key}>
                      <th scope="row">
                        {group.targetType} {group.targetId}
                      </th>
                      <td>{group.count}</td>
                      <td>
                        {group.reasons
                          .map(item =>
                            item.count > 1
                              ? `${item.reason} (${item.count})`
                              : item.reason
                          )
                          .join(", ")}
                      </td>
                      <td>
                        {group.oldestAt
                          ? `${ageLabel(group.oldestAt, clock)} ago`
                          : "Unknown"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : null}
      </div>
    </div>
  );
}
