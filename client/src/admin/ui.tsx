// Author: Grok
import * as React from "react";
import { AlertTriangle, Download, LoaderCircle, UserRound } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { ReasonKind } from "@shared/workflow/reasons";
import { ReasonPicker } from "./workflow/ReasonPicker";

export type BadgeTone = "green" | "coral" | "amber" | "neutral";

export function Badge({
  tone = "neutral",
  children,
  className = "",
}: {
  tone?: BadgeTone;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span className={`badge badge-${tone} ${className}`.trim()}>
      {children}
    </span>
  );
}

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(part => part[0])
    .join("")
    .toUpperCase();
}

export function Avatar({
  name,
  src,
  size = "default",
}: {
  name: string;
  src?: string;
  size?: "small" | "default" | "large";
}) {
  const [imageFailed, setImageFailed] = React.useState(false);

  React.useEffect(() => setImageFailed(false), [src]);

  return (
    <span className={`avatar avatar-${size}`} aria-hidden="true" title={name}>
      {src && !imageFailed ? (
        <img src={src} alt="" onError={() => setImageFailed(true)} />
      ) : initials(name) ? (
        <span aria-hidden="true">{initials(name)}</span>
      ) : (
        <UserRound aria-hidden="true" size={16} />
      )}
    </span>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="empty-state" role="status">
      <AlertTriangle aria-hidden="true" size={22} />
      <div>
        <strong>{title}</strong>
        <p className="muted">{description}</p>
      </div>
      {action}
    </div>
  );
}

function escapeCsv(value: unknown) {
  let stringValue = value == null ? "" : String(value);
  if (/^[=+@\-\t\r]/.test(stringValue)) stringValue = `'${stringValue}`;
  return `"${stringValue.replace(/"/g, '""')}"`;
}

/** Downloads the supplied rows in the browser. The action is intentionally local and read-only. */
export function exportCsv(
  filename: string,
  rows: Array<Record<string, unknown>>
) {
  if (typeof document === "undefined") return;

  const keys = Array.from(new Set(rows.flatMap(row => Object.keys(row))));
  const csv = [
    keys.map(escapeCsv).join(","),
    ...rows.map(row => keys.map(key => escapeCsv(row[key])).join(",")),
  ].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const href = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = href;
  link.download = filename.endsWith(".csv") ? filename : `${filename}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}

export function ExportCsvButton({
  filename,
  rows,
  disabled = false,
}: {
  filename: string;
  rows: Array<Record<string, unknown>>;
  disabled?: boolean;
}) {
  return (
    <button
      className="btn btn-secondary"
      type="button"
      disabled={disabled || rows.length === 0}
      onClick={() => exportCsv(filename, rows)}
    >
      <Download aria-hidden="true" size={16} />
      Export CSV
    </button>
  );
}

/** Bounded, permitted presentation context; never used to build or authorize a write. */
export interface ActionReviewSummary {
  operation: string;
  targets: Array<{ label: string; value: string }>;
  changes: Array<{ label: string; before: string; after: string }>;
  consequence: string;
}

export function ActionReview({ summary }: { summary: ActionReviewSummary }) {
  return (
    <section
      className="note-box parity-action-review"
      aria-label="Final action review"
    >
      <p>
        <strong>Operation:</strong> {summary.operation}
      </p>
      <dl>
        {summary.targets.map(target => (
          <div key={target.label}>
            <dt>
              <strong>{target.label}</strong>
            </dt>
            <dd>{target.value}</dd>
          </div>
        ))}
      </dl>
      {summary.changes.map(change => (
        <div className="parity-review-change" key={change.label}>
          <strong>{change.label}</strong>
          <p>
            Before:{" "}
            <span style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
              {change.before}
            </span>
          </p>
          <p>
            After:{" "}
            <span style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
              {change.after}
            </span>
          </p>
        </div>
      ))}
      <p>
        <strong>Consequence:</strong> {summary.consequence}
      </p>
      <p className="field-help">
        Review context is not permission. The source rechecks current authority
        when applying the action.
      </p>
    </section>
  );
}

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel: string;
  initialReason?: string;
  danger?: boolean;
  onConfirm: (reason: string) => Promise<void> | void;
  summary?: ActionReviewSummary;
  cancelLabel?: string;
  /** Render inside an existing DialogContent to avoid stacked modal focus traps. */
  embedded?: boolean;
  /** Optional controlled audit-reason draft for return-to-edit flows. */
  reasonValue?: string;
  onReasonChange?: (reason: string) => void;
  onSubmittingChange?: (submitting: boolean) => void;
  pending?: boolean;
  errorValue?: string;
  onErrorChange?: (error: string) => void;
  /** Offers the saved reasons for this kind of decision; they only fill the box. */
  reasonKind?: ReasonKind;
}

/** A modal confirmation that records a concise, auditable reason for high-impact operations. */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  initialReason = "",
  danger = false,
  onConfirm,
  summary,
  cancelLabel = "Cancel",
  embedded = false,
  reasonValue,
  onReasonChange,
  onSubmittingChange,
  pending = false,
  errorValue,
  onErrorChange,
  reasonKind,
}: ConfirmDialogProps) {
  const [localReason, setReason] = React.useState(initialReason);
  const reason = reasonValue ?? localReason;
  const [localError, setError] = React.useState("");
  const error = errorValue ?? localError;
  const [submitting, setSubmitting] = React.useState(false);
  const submittingRef = React.useRef(false);
  const blocked = submitting || pending;
  const reasonId = React.useId();
  const errorId = React.useId();

  React.useEffect(() => {
    if (open) {
      setReason(initialReason);
      setError("");
    }
  }, [open, initialReason, title]);

  function updateError(message: string) {
    setError(message);
    onErrorChange?.(message);
  }

  async function handleConfirm() {
    if (submittingRef.current || pending) return;
    const trimmed = reason.trim();
    if (trimmed.length < 5 || trimmed.length > 500) {
      updateError("Enter a reason between 5 and 500 characters.");
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    onSubmittingChange?.(true);
    updateError("");
    try {
      await onConfirm(trimmed);
      onOpenChange(false);
    } catch (cause) {
      updateError(
        cause instanceof Error
          ? cause.message
          : "The operation could not be completed. Please try again."
      );
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
      onSubmittingChange?.(false);
    }
  }

  function requestOpenChange(next: boolean) {
    if (!blocked) onOpenChange(next);
  }

  const content = (
    <>
      <DialogHeader>
        <DialogTitle tabIndex={-1} data-review-title>
          {title}
        </DialogTitle>
        <DialogDescription id={reasonId}>{description}</DialogDescription>
      </DialogHeader>
      {summary ? <ActionReview summary={summary} /> : null}
      {reasonKind && !blocked ? (
        <ReasonPicker
          kind={reasonKind}
          onPick={body => {
            setReason(body);
            onReasonChange?.(body);
          }}
        />
      ) : null}
      <div className="field">
        <label className="field-label" htmlFor={errorId}>
          Reason for this action
        </label>
        <textarea
          id={errorId}
          className="input"
          rows={4}
          value={reason}
          onChange={event => {
            setReason(event.target.value);
            onReasonChange?.(event.target.value);
          }}
          disabled={blocked}
          minLength={5}
          maxLength={500}
          autoFocus
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${errorId}-error` : reasonId}
          placeholder="Record the operational reason. This will be retained in the audit log."
        />
        <p className="muted">{reason.trim().length}/500 characters</p>
        {error ? (
          <p id={`${errorId}-error`} className="field-error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
      <DialogFooter>
        <button
          className="btn btn-secondary"
          type="button"
          disabled={blocked}
          onClick={() => requestOpenChange(false)}
        >
          {cancelLabel}
        </button>
        <button
          className={`btn ${danger ? "btn-danger" : "btn-primary"}`}
          type="button"
          onClick={handleConfirm}
          disabled={blocked}
        >
          {blocked ? (
            <LoaderCircle className="spin" aria-hidden="true" size={16} />
          ) : null}
          {confirmLabel}
        </button>
      </DialogFooter>
    </>
  );
  if (embedded) return open ? content : null;
  return (
    <Dialog open={open} onOpenChange={requestOpenChange}>
      <DialogContent
        className="drawer drawer-content"
        aria-describedby={reasonId}
        showCloseButton={!blocked}
        onEscapeKeyDown={event => {
          if (blocked) event.preventDefault();
        }}
        onInteractOutside={event => {
          if (blocked) event.preventDefault();
        }}
      >
        {content}
      </DialogContent>
    </Dialog>
  );
}
