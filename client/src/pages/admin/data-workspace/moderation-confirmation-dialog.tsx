import * as React from "react";
import { LoaderCircle } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/**
 * The last gate before an irreversible source resolution. It keeps the failure
 * message inline so an operator can retry without losing the note they wrote.
 */
export function ModerationConfirmationDialog({
  open,
  onOpenChange,
  description,
  note,
  remove,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  description: string;
  note: string;
  remove: boolean;
  onConfirm: () => Promise<void>;
}) {
  const [error, setError] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);

  React.useEffect(() => {
    if (open) {
      setError("");
      setSubmitting(false);
    }
  }, [open]);

  async function confirm() {
    setSubmitting(true);
    setError("");
    try {
      await onConfirm();
      onOpenChange(false);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "The source resolution could not be completed. Please try again."
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="drawer drawer-content">
        <DialogHeader>
          <DialogTitle>Confirm source resolution?</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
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
            onClick={() => onOpenChange(false)}
            disabled={submitting}
          >
            Cancel
          </button>
          <button
            className={`btn ${remove ? "btn-danger" : "btn-primary"}`}
            type="button"
            onClick={() => void confirm()}
            disabled={submitting}
          >
            {submitting ? (
              <LoaderCircle className="spin" aria-hidden="true" size={16} />
            ) : null}
            {remove ? "Remove permanently" : "Apply source action"}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
