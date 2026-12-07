// Author: Grok
import * as React from "react";
import type { MobileTable, TablePolicy } from "@shared/parity";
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
  isPrivateColumn,
  readableField,
  type CapturedTable,
  type Row,
} from "./model";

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
