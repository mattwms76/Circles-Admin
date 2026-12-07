// Author: Grok
import * as React from "react";
import type { MobileTable, TablePolicy } from "@shared/parity";
import { Badge } from "@/admin/ui";
import {
  enumValues,
  isPrivateColumn,
  toneForClassification,
  type CapturedTable,
} from "./model";

/**
 * Read-only rendering of the captured PostgreSQL schema: fields, constraints,
 * indexes and row-level security for one source table. Nothing here can mutate
 * source state or reveal a protected value.
 */

export function SchemaField({
  table,
  column,
  policy,
}: {
  table: MobileTable;
  column: CapturedTable["columns"][number];
  policy: TablePolicy;
}) {
  const values = enumValues(column.udt_name);
  const protectedColumn = isPrivateColumn(table, column.name, policy);
  return (
    <div className="parity-schema-field">
      <div>
        <code>{column.name}</code>{" "}
        {protectedColumn ? <Badge tone="coral">Protected</Badge> : null}
      </div>
      <p>
        <strong>{column.type}</strong> ·{" "}
        {column.nullable === "YES" ? "nullable" : "required"}
        {column.identity ? ` · identity ${column.identity}` : ""}
        {column.maxLength ? ` · max ${column.maxLength}` : ""}
      </p>
      <p className="muted">
        Default: <code>{column.default ?? "none"}</code>
        {values.length ? ` · Enum: ${values.join(" | ")}` : ""}
      </p>
    </div>
  );
}

export function SchemaTableSummary({
  table,
  policy,
  initiallyOpen,
}: {
  table: CapturedTable;
  policy: TablePolicy;
  initiallyOpen: boolean;
}) {
  const mobileTable = table.table_name as MobileTable;
  return (
    <details className="parity-schema-item" open={initiallyOpen}>
      <summary>
        <span>
          <strong>{table.table_name}</strong>
          <small>
            {table.columns.length} fields · RLS{" "}
            {table.rls_enabled ? "enabled" : "disabled"}
            {table.rls_forced ? " (forced)" : ""}
          </small>
        </span>
        <Badge tone={toneForClassification(policy.classification)}>
          {policy.classification}
        </Badge>
      </summary>
      <div className="parity-schema-body">
        <p className="page-note">{policy.description}</p>
        <div
          className="parity-schema-fields"
          aria-label={`${table.table_name} fields`}
        >
          {table.columns.map(column => (
            <SchemaField
              key={column.name}
              table={mobileTable}
              column={column}
              policy={policy}
            />
          ))}
        </div>
        <section className="parity-schema-section">
          <h3>Constraints</h3>
          {table.constraints.length ? (
            <ul>
              {table.constraints.map(constraint => (
                <li key={constraint.constraint_name}>
                  <strong>{constraint.constraint_name}</strong> (
                  {constraint.constraint_type}
                  {constraint.validated ? ", validated" : ", not validated"})
                  <code>{constraint.definition}</code>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">No captured constraints.</p>
          )}
        </section>
        <section className="parity-schema-section">
          <h3>Indexes</h3>
          {table.indexes.length ? (
            <ul>
              {table.indexes.map(index => (
                <li key={index.index_name}>
                  <strong>{index.index_name}</strong>
                  {index.is_unique ? " · unique" : ""}
                  {index.constraint_backed ? " · constraint-backed" : ""}
                  <code>{index.definition}</code>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">No captured indexes.</p>
          )}
        </section>
        <section className="parity-schema-section">
          <h3>Row-level security</h3>
          <p>
            RLS is <strong>{table.rls_enabled ? "enabled" : "disabled"}</strong>
            {table.rls_forced ? " and forced." : "."}
          </p>
          {table.policies.length ? (
            <ul>
              {table.policies.map(rls => (
                <li key={rls.policyname}>
                  <strong>{rls.policyname}</strong> · {rls.cmd} · {rls.roles}
                  <code>
                    USING {rls.qual ?? "—"}; WITH CHECK {rls.with_check ?? "—"}
                  </code>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">No captured RLS policies.</p>
          )}
        </section>
      </div>
    </details>
  );
}
