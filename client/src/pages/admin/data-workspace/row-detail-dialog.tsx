import * as React from "react";
import type { MobileTable, SourceTable, TablePolicy } from "@shared/parity";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  enumValues,
  formatValue,
  isMobileTable,
  isPrivateColumn,
  readableField,
  type CapturedTable,
  type Row,
} from "./model";
import { RecordWorkflow } from "@/admin/workflow/RecordWorkflow";
import { WatchlistFlags } from "@/admin/workflow/WatchlistFlags";

/**
 * Source tables whose records carry operator notes. A note is addressed by the
 * record's own id, so each id space may appear only once: the reports page reads
 * moderation cases, so those are the "report" a note attaches to.
 */
const NOTE_SUBJECTS: Partial<
  Record<MobileTable, "user" | "circle" | "post" | "report">
> = {
  users: "user",
  circles: "circle",
  posts: "post",
  moderationCases: "report",
};

/**
 * One source record, showing only the fields the source actually returned and
 * never a protected value.
 */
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
  const mobileTable = table.table_name as SourceTable;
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
        {row ? (
          <SourceRecordWorkflow
            table={mobileTable}
            row={row}
            text={table.columns
              .filter(
                column =>
                  fields.includes(column.name) &&
                  !isPrivateColumn(mobileTable, column.name, policy)
              )
              .map(column => row[column.name])
              .filter((value): value is string => typeof value === "string")
              .join("\n")
              .slice(0, 20_000)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function SourceRecordWorkflow({
  table,
  row,
  text,
}: {
  table: SourceTable;
  row: Row;
  text: string;
}) {
  const kind = isMobileTable(table) ? NOTE_SUBJECTS[table] : undefined;
  const id = row.id === undefined || row.id === null ? "" : String(row.id);
  if (!kind) return text ? <WatchlistFlags text={text} /> : null;
  return (
    <RecordWorkflow
      kind={kind}
      id={id}
      text={text}
      appealReviewable={table === "posts" && row.takenDown === true}
    />
  );
}
