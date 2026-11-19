import * as React from "react";
import { LoaderCircle } from "lucide-react";
import { type MobileTable, type TablePolicy } from "@shared/parity";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  type CapturedTable,
  type Row,
  readableField,
  enumValues,
  isPrivateColumn,
  formatValue,
} from "./model";

export function RowDetailDialog({
  open,
  onOpenChange,
  table,
  policy,
  row,
  fields,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  table: CapturedTable;
  policy: TablePolicy;
  row: Row | null;
  fields: string[];
}) {
  const mobileTable = table.table_name as MobileTable;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="drawer drawer-content parity-detail-dialog">
        <DialogHeader>
          <DialogTitle>{table.table_name} record</DialogTitle>
          <DialogDescription>
            Returned source fields only. Protected metadata and values are never
            displayed in this console.
          </DialogDescription>
        </DialogHeader>
        {row ? (
          <dl className="detail-grid parity-row-detail">
            {table.columns
              .filter(
                column =>
                  fields.includes(column.name) &&
                  !isPrivateColumn(mobileTable, column.name, policy)
              )
              .map(column => {
                const protectedColumn = isPrivateColumn(
                  mobileTable,
                  column.name,
                  policy
                );
                const returned =
                  fields.includes(column.name) && !protectedColumn;
                const values = enumValues(column.udt_name);
                return (
                  <div key={column.name}>
                    <dt>
                      <span
                        title={`${column.name} · ${column.type}${values.length ? ` · ${values.join(" | ")}` : ""}`}
                      >
                        {readableField(column.name)}
                      </span>
                    </dt>
                    <dd>
                      {protectedColumn
                        ? "Protected — not available in this console"
                        : returned
                          ? formatValue(row[column.name])
                          : "Not returned by the source projection"}
                    </dd>
                  </div>
                );
              })}
          </dl>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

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
