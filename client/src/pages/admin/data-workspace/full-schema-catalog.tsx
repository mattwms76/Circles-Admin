import * as React from "react";
import { FileWarning } from "lucide-react";
import {
  MOBILE_SCHEMA,
  type SourceParityStatus,
  type SourceTable,
} from "@shared/parity";
import { CATALOG_TABLES, TABLES, policyFor, type CapturedTable } from "./model";
import { SchemaTableSummary } from "./schema-summary";

export function FullSchemaCatalog({ schema }: { schema: SourceParityStatus }) {
  return (
    <details
      className="panel parity-schema-catalog"
      aria-labelledby="schema-catalog-title"
    >
      <summary>Full schema reference</summary>
      <div className="panel-head">
        <div>
          <p className="eyebrow">FULL CAPTURED SCHEMA</p>
          <h2 id="schema-catalog-title">
            All {TABLES.length} tables · {MOBILE_SCHEMA.enums.length} enum types
          </h2>
          <p>
            Fields, types, nullability, defaults, enum values, constraints, RLS,
            and policy classification.
          </p>
        </div>
        <FileWarning size={18} aria-hidden="true" />
      </div>
      <p className="page-note">
        Protected labels describe console exposure. They do not imply a current
        production schema or permission; use the live source status only when it
        is explicitly ready.
      </p>
      <div className="parity-schema-catalog-list">
        {TABLES.map(table => (
          <SchemaTableSummary
            key={table.table_name}
            table={table}
            policy={policyFor(schema, table.table_name as SourceTable)}
            initiallyOpen={false}
          />
        ))}
        {CATALOG_TABLES.map(table => (
          <SchemaTableSummary
            key={table.table_name}
            table={table as unknown as CapturedTable}
            policy={policyFor(schema, table.table_name as SourceTable)}
            initiallyOpen={false}
          />
        ))}
      </div>
    </details>
  );
}
