import * as React from "react";
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  LoaderCircle,
  RefreshCw,
} from "lucide-react";
import type { AdminRole } from "@shared/admin";
import type { DataPage, MobileTable, SourceParityStatus } from "@shared/parity";
import { Badge } from "@/admin/ui";
import type { DataLoadState } from "@/admin/useData";
import {
  TABLES,
  actionAvailableForRow,
  actionLabel,
  actionRoleAllowed,
  formatValue,
  policyFor,
  readableField,
  stringValue,
  toneForClassification,
  type NativeActionType,
  type Row,
} from "./model";

/** Presentational pieces of the data workspace; all state stays in DataWorkspace. */

export function SourceStatus({
  title,
  schema,
  schemaState,
  schemaError,
  onRefresh,
}: {
  title?: string;
  schema: SourceParityStatus;
  schemaState: DataLoadState;
  schemaError: string;
  onRefresh: () => void;
}) {
  const sourceLabel =
    schema.source === "live" ? "Live source" : "Captured metadata";
  return (
    <>
      <header className="page-heading">
        <div>
          <p className="eyebrow">CIRCLES_APP SOURCE PARITY</p>
          <h1 id="data-workspace-title">{title ?? "Mobile data workspace"}</h1>
          <p>
            Current mobile schema metadata and tightly scoped source operations.
            Legacy console prototype controls do not edit native mobile columns.
          </p>
        </div>
        <div className="heading-actions">
          <Badge tone={schema.source === "live" ? "green" : "amber"}>
            {sourceLabel}
          </Badge>
          <button
            className="btn btn-secondary"
            type="button"
            onClick={onRefresh}
            disabled={schemaState === "loading"}
          >
            {schemaState === "loading" ? (
              <LoaderCircle className="spin" size={16} />
            ) : (
              <RefreshCw size={16} />
            )}
            Refresh source status
          </button>
        </div>
      </header>

      <section
        className="panel parity-source-notice"
        aria-label="Source status"
      >
        <div className="panel-head">
          <div>
            <p className="eyebrow">SOURCE DISCLOSURE</p>
            <h2>{sourceLabel}</h2>
            <p>
              Schema: {schema.schema} · capture date {schema.capturedAt}
              {schema.checkedAt ? ` · source checked ${schema.checkedAt}` : ""}
            </p>
          </div>
          <Badge tone={schema.sourceWritesReady ? "green" : "neutral"}>
            {schema.sourceWritesReady
              ? "Source writes ready"
              : "Source writes unavailable"}
          </Badge>
        </div>
        <p className="page-note">
          Captured schema metadata is not a current runtime inspection. Demo
          displays only this captured contract; it never invents mobile source
          rows. Live row browsing and source-backed controls require an
          authorized, ready source connection.
        </p>
        {schemaState === "error" ? (
          <div className="page-note page-note-error" role="alert">
            <strong>Live source status is unavailable.</strong> {schemaError}
            <button className="text-link" type="button" onClick={onRefresh}>
              Retry source status
            </button>
          </div>
        ) : null}
      </section>
    </>
  );
}

export function TableSelector({
  hidden,
  schema,
  selectedTable,
  onSelect,
}: {
  hidden: boolean;
  schema: SourceParityStatus;
  selectedTable: MobileTable;
  onSelect: (table: MobileTable) => void;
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
      <div className="parity-table-list" role="list">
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
                <strong>{name}</strong>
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

export function SourceRowsTable({
  page,
  rowFields,
  table,
  availableActions,
  liveWritesReady,
  actorRole,
  actionBusy,
  total,
  currentPage,
  pageCount,
  hasPrevious,
  hasNext,
  onBrowse,
  onView,
  onAction,
}: {
  page: DataPage;
  rowFields: string[];
  table: MobileTable;
  availableActions: NativeActionType[];
  liveWritesReady: boolean;
  actorRole: AdminRole;
  actionBusy: boolean;
  total: number | null;
  currentPage: number;
  pageCount: number | null;
  hasPrevious: boolean;
  hasNext: boolean;
  onBrowse: (offset: number) => void;
  onView: (row: Row) => void;
  onAction: (action: NativeActionType, row: Row) => void;
}) {
  const offset = page.offset;
  return (
    <>
      <div className="table-wrap">
        <table className="data-table parity-data-table">
          <thead>
            <tr>
              {rowFields.map(field => (
                <th key={field} title={field}>
                  {readableField(field)}
                </th>
              ))}
              <th>
                <span className="sr-only">Record actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {page.rows.map((row, index) => (
              <tr key={`${stringValue(row, "id") || "row"}-${offset + index}`}>
                {rowFields.map(field => (
                  <td key={field}>{formatValue(row[field])}</td>
                ))}
                <td>
                  <div className="table-action">
                    <button
                      className="btn btn-ghost"
                      type="button"
                      onClick={() => onView(row)}
                      aria-label={`View ${table} record ${index + 1}`}
                    >
                      <Eye size={15} />
                    </button>
                    {availableActions
                      .filter(action => actionAvailableForRow(action, row))
                      .map(action => (
                        <button
                          className="btn btn-secondary"
                          type="button"
                          key={action}
                          disabled={
                            !liveWritesReady ||
                            !actionRoleAllowed(actorRole, action) ||
                            actionBusy
                          }
                          onClick={() => onAction(action, row)}
                        >
                          {actionLabel(action)}
                        </button>
                      ))}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="parity-page-footer">
        <p className="table-note">
          {page.notice}{" "}
          {total === null
            ? "Server total unavailable."
            : `${total} source row${total === 1 ? "" : "s"} total.`}
        </p>
        <nav className="pagination" aria-label="Source data pagination">
          <span className="pagination-meta">
            {pageCount
              ? `Page ${currentPage} of ${pageCount}`
              : `Offset ${offset}`}
          </span>
          <div>
            <button
              className="btn btn-ghost icon-button"
              type="button"
              disabled={!hasPrevious}
              onClick={() => onBrowse(Math.max(0, offset - page.limit))}
              aria-label="Previous source page"
            >
              <ChevronLeft size={16} />
            </button>
            <button
              className="btn btn-ghost icon-button"
              type="button"
              disabled={!hasNext}
              onClick={() => onBrowse(offset + page.limit)}
              aria-label="Next source page"
            >
              <ChevronRight size={16} />
            </button>
          </div>
        </nav>
      </div>
    </>
  );
}
