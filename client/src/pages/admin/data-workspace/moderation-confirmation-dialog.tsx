// Author: Grok
import * as React from "react";
import { LoaderCircle } from "lucide-react";
import { ActionReview, type ActionReviewSummary } from "@/admin/ui";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { SourceRemovalMode } from "./native-action-review";

export interface ModerationConfirmationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  description: string;
  note: string;
  remove: boolean;
  /** Legacy callers may explicitly assert the installed hold contract. */
  holds?: boolean;
  /** Source-reported mode only. Missing/unknown must not imply deletion or hold. */
  removalMode?: SourceRemovalMode;
  /** Display-only, already permitted record context. Never authority or payload. */
  summary?: ActionReviewSummary;
  cancelLabel?: string;
  embedded?: boolean;
  pending?: boolean;
  onSubmittingChange?: (submitting: boolean) => void;
  onConfirm: () => Promise<void>;
  errorValue?: string;
  onErrorChange?: (error: string) => void;
}

/** Keeps failed decisions and their exact note available for an idempotent retry. */
export function ModerationConfirmationDialog({
  open,
  onOpenChange,
  description,
  note,
  remove,
  holds,
  removalMode = holds === true
    ? "hold"
    : holds === false
      ? "delete"
      : "unknown",
  summary,
  cancelLabel = "Return to edit",
  embedded = false,
  pending = false,
  onSubmittingChange,
  onConfirm,
  errorValue,
  onErrorChange,
}: ModerationConfirmationDialogProps) {
  const [localError, setError] = React.useState("");
  const error = errorValue ?? localError;
  const [submitting, setSubmitting] = React.useState(false);
  const submittingRef = React.useRef(false);
  const blocked = submitting || pending;

  React.useEffect(() => {
    if (open) setError("");
  }, [open]);

  function updateError(message: string) {
    setError(message);
    onErrorChange?.(message);
  }

  async function confirm() {
    if (submittingRef.current || pending) return;
    submittingRef.current = true;
    setSubmitting(true);
    onSubmittingChange?.(true);
    updateError("");
    try {
      await onConfirm();
      onOpenChange(false);
    } catch (cause) {
      updateError(
        cause instanceof Error
          ? cause.message
          : "The source resolution could not be completed. Please try again."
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
          Confirm source {remove ? "remove" : "keep"} decision?
        </DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>
      {summary ? <ActionReview summary={summary} /> : null}
      <p className="page-note">
        <strong>Exact decision:</strong> {remove ? "remove" : "keep"}
      </p>
      <p className="page-note">
        <strong>Resolution note:</strong>{" "}
        {note || "No source decision note will be stored."}
      </p>
      {error ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}
      <DialogFooter>
        <button
          className="btn btn-secondary"
          type="button"
          onClick={() => requestOpenChange(false)}
          disabled={blocked}
        >
          {cancelLabel}
        </button>
        <button
          className={`btn ${remove ? "btn-danger" : "btn-primary"}`}
          type="button"
          onClick={() => void confirm()}
          disabled={blocked}
        >
          {blocked ? (
            <LoaderCircle className="spin" aria-hidden="true" size={16} />
          ) : null}
          {remove
            ? removalMode === "hold"
              ? "Remove and hold 90 days"
              : removalMode === "delete"
                ? "Remove permanently"
                : "Remove source post"
            : "Keep post and resolve case"}
        </button>
      </DialogFooter>
    </>
  );
  if (embedded) return open ? content : null;
  return (
    <Dialog open={open} onOpenChange={requestOpenChange}>
      <DialogContent
        className="drawer drawer-content"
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
