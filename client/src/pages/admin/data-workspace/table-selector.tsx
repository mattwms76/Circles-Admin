// Author: Grok
import * as React from "react";
import type { MobileTable, SourceParityStatus } from "@shared/parity";
import { Badge } from "@/admin/ui";
import { TABLES, policyFor, toneForClassification } from "./model";

/**
 * Splits an identifier such as `activityCirclePreferences` or `_dataMigrations`
 * at camelCase and underscore boundaries, inserting `<wbr>` so long names wrap
 * between words instead of mid-word in the narrow selector column.
 */
export function withWordBreaks(name: string): React.ReactNode[] {
  const parts = name.split(/(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Za-z0-9]_)(?=[^_])/);
  return parts.flatMap((part, index) =>
    index === 0 ? [part] : [<wbr key={index} />, part]
  );
}

/**
 * The captured-table index. It shows classification per table at a glance so an
 * operator knows which tables are even browsable before selecting one.
 */
export function TableSelector({
  schema,
  selectedTable,
  onSelect,
  hidden,
}: {
  schema: SourceParityStatus;
  selectedTable: MobileTable;
  onSelect: (table: MobileTable) => void;
  hidden: boolean;
}) {
  return (
    <aside
      hidden={hidden}
      className="panel parity-table-selector"
      aria-label="Mobile source tables"
    >
      <div className="panel-head">
        <div>
          <p className="eyebrow">CAPTURED TABLES</p>
          <h2>All {TABLES.length} tables</h2>
          <p>Classification is policy-controlled.</p>
        </div>
      </div>
      <div
        className="parity-table-list"
        role="group"
        aria-label="Captured source tables"
      >
        {TABLES.map(table => {
          const name = table.table_name as MobileTable;
          const itemPolicy = policyFor(schema, name);
          return (
            <button
              key={name}
              type="button"
              className={`parity-table-option ${selectedTable === name ? "active" : ""}`}
              onClick={() => onSelect(name)}
              aria-pressed={selectedTable === name}
            >
              <span>
                <strong title={name}>{withWordBreaks(name)}</strong>
                <small>
                  {table.columns.length} fields ·{" "}
                  {table.rls_enabled ? "RLS" : "No RLS"}
                </small>
              </span>
              <Badge tone={toneForClassification(itemPolicy.classification)}>
                {itemPolicy.classification}
              </Badge>
            </button>
          );
        })}
      </div>
    </aside>
  );
}
