import * as React from "react";
import { AlertTriangle, Download, LoaderCircle, UserRound } from "lucide-react";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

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

/** Time since the current workspace snapshot was received, for the shell strip. */
export function SnapshotAge({ at }: { at: number }) {
  const [now, setNow] = React.useState(() => Date.now());

  React.useEffect(() => setNow(Date.now()), [at]);

  React.useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const seconds = Math.max(0, Math.floor((now - at) / 1000));
  const stale = seconds >= 60;
  return (
    <span
      className={`snapshot-age ${stale ? "stale" : ""}`.trim()}
      title="Time since this workspace view was last received."
    >
      updated {seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m`}{" "}
      ago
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
    <span
      className={`avatar avatar-${size}`}
      aria-label={`${name} avatar`}
      title={name}
    >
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

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel: string;
  initialReason?: string;
  danger?: boolean;
  onConfirm: (reason: string) => Promise<void> | void;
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
}: ConfirmDialogProps) {
  const [reason, setReason] = React.useState(initialReason);
  const [error, setError] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const reasonId = React.useId();
  const errorId = React.useId();

  React.useEffect(() => {
    if (open) {
      setReason(initialReason);
      setError("");
    }
  }, [open, initialReason, title]);

  async function handleConfirm() {
    const trimmed = reason.trim();
    if (trimmed.length < 5 || trimmed.length > 500) {
      setError("Enter a reason between 5 and 500 characters.");
      return;
    }

    setSubmitting(true);
    setError("");
    try {
      await onConfirm(trimmed);
      onOpenChange(false);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "The operation could not be completed. Please try again."
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="drawer drawer-content"
        aria-describedby={reasonId}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription id={reasonId}>{description}</DialogDescription>
        </DialogHeader>
        <div className="field">
          <label className="field-label" htmlFor={errorId}>
            Reason for this action
          </label>
          <textarea
            id={errorId}
            className="input"
            rows={4}
            value={reason}
            onChange={event => setReason(event.target.value)}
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
          <DialogClose asChild>
            <button
              className="btn btn-secondary"
              type="button"
              disabled={submitting}
            >
              Cancel
            </button>
          </DialogClose>
          <button
            className={`btn ${danger ? "btn-danger" : "btn-primary"}`}
            type="button"
            onClick={handleConfirm}
            disabled={submitting}
          >
            {submitting ? (
              <LoaderCircle className="spin" aria-hidden="true" size={16} />
            ) : null}
            {confirmLabel}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
