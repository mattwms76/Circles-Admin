// Author: Grok
import * as React from "react";
import type {
  SchemaDriftDiagnostic,
  SchemaDriftRunbookGuidance,
  SourceParityDiagnostics,
} from "@shared/enhancements/schema-drift";
import type { SourceParityStatus } from "@shared/parity";
import { Badge, type BadgeTone } from "./ui";

export interface SchemaDriftPanelProps {
  /** Original source flags from the schema/readiness response. */
  status: SourceParityStatus;
  /** Sanitized server diagnostics. Omit only for legacy/captured compatibility. */
  diagnostics?: SourceParityDiagnostics;
}

type DiagnosticGroup = {
  key: string;
  label: string;
  issues: readonly SchemaDriftDiagnostic[];
};

const FALLBACK_GUIDANCE: readonly SchemaDriftRunbookGuidance[] = [
  {
    key: "contact-owner",
    title: "Use the source readiness status",
    steps: [
      "Detailed server diagnostics were not included in this response.",
      "Do not inspect or display raw source errors in the browser.",
      "Share the source status and safe diagnostic code with the platform owner.",
    ],
  },
];

function fallbackDiagnostics(
  status: SourceParityStatus
): SourceParityDiagnostics {
  const captured = status.source === "captured";
  return {
    issues: [
      {
        code: captured ? "CAPTURED_METADATA_ONLY" : "DIAGNOSTICS_UNAVAILABLE",
        group: {
          kind: "capability",
          capability: "source-availability",
          label: "Source availability",
        },
        blocks: captured || !status.ready ? "read" : "none",
        summary: captured
          ? "Only captured schema metadata is available; it is not a current live inspection."
          : "Detailed schema diagnostics were not included in this response. Raw source messages are intentionally not shown.",
        remediationKey: "contact-owner",
      },
    ],
    truncated: false,
    guidance: FALLBACK_GUIDANCE,
  };
}

function safeTimestamp(value: string | null, kind: "checked" | "captured") {
  if (!value) return null;
  const valid =
    kind === "captured"
      ? /^\d{4}-\d{2}-\d{2}$/.test(value)
      : /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(value);
  if (!valid) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return kind === "captured"
    ? value
    : parsed.toLocaleString("en-GB", {
        dateStyle: "medium",
        timeStyle: "medium",
        timeZone: "UTC",
      }) + " UTC";
}

function grouped(
  issues: readonly SchemaDriftDiagnostic[]
): readonly DiagnosticGroup[] {
  const groups = new Map<string, DiagnosticGroup>();
  for (const issue of issues) {
    const key =
      issue.group.kind === "table"
        ? `table:${issue.group.table}`
        : `capability:${issue.group.capability}`;
    const prior = groups.get(key);
    if (prior) groups.set(key, { ...prior, issues: [...prior.issues, issue] });
    else groups.set(key, { key, label: issue.group.label, issues: [issue] });
  }
  return [...groups.values()];
}

function toneFor(issue: SchemaDriftDiagnostic): BadgeTone {
  if (issue.blocks === "read") return "coral";
  if (issue.blocks === "write") return "amber";
  return "neutral";
}

function blockLabel(blocks: SchemaDriftDiagnostic["blocks"]) {
  if (blocks === "read") return "Read check blocked";
  if (blocks === "write") return "Writes disabled";
  return "Review needed";
}

function statusSummary(
  status: SourceParityStatus,
  diagnostics: SourceParityDiagnostics
) {
  const hasReadBlock = diagnostics.issues.some(item => item.blocks === "read");
  const hasWriteBlock = diagnostics.issues.some(
    item => item.blocks === "write"
  );
  const unavailable = diagnostics.issues.some(
    item => item.code === "LIVE_METADATA_UNAVAILABLE"
  );

  if (status.source === "captured") {
    return {
      tone: "amber" as const,
      label: unavailable
        ? "Live metadata check unavailable"
        : "Captured metadata only",
      detail: unavailable
        ? "The live source could not be checked. Captured metadata is not proof of current readiness."
        : "Captured metadata is not a live source check.",
    };
  }
  if (!status.ready || hasReadBlock) {
    return {
      tone: "coral" as const,
      label: "Read drift detected",
      detail:
        "Source reads are not confirmed. Native source writes remain disabled until the check is resolved.",
    };
  }
  if (!status.sourceWritesReady || hasWriteBlock) {
    return {
      tone: "amber" as const,
      label: "Writes disabled",
      detail:
        "The live read check is ready, but reviewed native source writes are disabled.",
    };
  }
  return {
    tone: "green" as const,
    label: "Read and write checks reported ready",
    detail:
      "This is a metadata readiness result, not proof that a live source mutation has run.",
  };
}

function sourceLine(
  status: SourceParityStatus,
  diagnostics: SourceParityDiagnostics
) {
  const capturedAt = safeTimestamp(status.capturedAt, "captured");
  if (status.source === "captured") {
    const liveFailure = diagnostics.issues.some(
      item => item.code === "LIVE_METADATA_UNAVAILABLE"
    );
    return liveFailure
      ? "Inspection error: live metadata was unavailable; captured schema evidence is shown."
      : capturedAt
        ? `Captured schema evidence from ${capturedAt}; no live inspection is represented.`
        : "Captured schema evidence; capture date unavailable. No live inspection is represented.";
  }
  const checkedAt = safeTimestamp(status.checkedAt, "checked");
  return checkedAt
    ? `Live metadata check at ${checkedAt}.`
    : "Live metadata response did not include a usable check time.";
}

/**
 * Standalone renderer for parent-owned DataWorkspace integration. It never
 * parses SourceParityStatus.issues in the browser; detailed results must arrive
 * as the server-sanitized diagnostics DTO.
 */
export function SchemaDriftPanel({
  status,
  diagnostics: suppliedDiagnostics,
}: SchemaDriftPanelProps) {
  const diagnostics = suppliedDiagnostics ?? fallbackDiagnostics(status);
  const groups = grouped(diagnostics.issues);
  const summary = statusSummary(status, diagnostics);
  const headingId = React.useId();
  const sourceId = React.useId();
  const guidanceId = React.useId();

  return (
    <section
      className="panel parity-schema-catalog schema-drift-panel"
      aria-labelledby={headingId}
    >
      <div className="panel-head">
        <div>
          <h2 id={headingId}>Schema drift diagnostics</h2>
          <p id={sourceId}>{sourceLine(status, diagnostics)}</p>
        </div>
        <Badge tone={summary.tone}>{summary.label}</Badge>
      </div>

      <div className="parity-schema-body">
        <p className="page-note" role="status" aria-live="polite">
          <strong>{summary.label}.</strong> {summary.detail}
        </p>
        {diagnostics.truncated && (
          <p className="page-note page-note-error" role="alert">
            The diagnostic list was capped at 100 findings. Resolve the shown
            categories and rerun the bounded check for an updated result.
          </p>
        )}

        <div
          className="schema-drift-groups"
          aria-label="Grouped schema drift findings"
          aria-describedby={sourceId}
        >
          {groups.map(group => (
            <details className="parity-schema-item" key={group.key}>
              <summary>
                <span>
                  <strong>{group.label}</strong>
                  <small>
                    {group.issues.length}{" "}
                    {group.issues.length === 1 ? "finding" : "findings"}
                  </small>
                </span>
                <Badge tone={toneFor(group.issues[0]!)}>
                  {blockLabel(group.issues[0]!.blocks)}
                </Badge>
              </summary>
              <div className="parity-schema-body">
                <ul className="parity-issues">
                  {group.issues.map((issue, index) => (
                    <li key={`${issue.code}-${index}`}>
                      <Badge tone={toneFor(issue)}>{issue.code}</Badge>{" "}
                      {issue.summary}
                      {issue.expected && (
                        <span> Expected: {issue.expected}.</span>
                      )}
                      {issue.observed && (
                        <span> Observed: {issue.observed}.</span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            </details>
          ))}
        </div>

        <aside className="note-box" aria-labelledby={guidanceId}>
          <h3 id={guidanceId}>Safe remediation guidance</h3>
          {diagnostics.guidance.map(guidance => (
            <section key={guidance.key}>
              <strong>{guidance.title}</strong>
              <ul>
                {guidance.steps.map(step => (
                  <li key={step}>{step}</li>
                ))}
              </ul>
            </section>
          ))}
        </aside>
      </div>
    </section>
  );
}

export default SchemaDriftPanel;
