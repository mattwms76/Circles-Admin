// Author: Grok
import { Database, LoaderCircle, SlidersHorizontal } from "lucide-react";
import type { MobileTable } from "@shared/parity";
import { ExportCsvButton } from "@/admin/ui";
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from "./model";
import type { DomainWorkspaceDefinition } from "./domain-workspace";

export interface WorkspaceFilterToolbarProps {
  domain: DomainWorkspaceDefinition | undefined;
  selectedTable: MobileTable;
  isAggregate: boolean;
  query: string;
  onQueryChange: (query: string) => void;
  limit: number;
  onLimitChange: (limit: number) => void;
  scope: string;
  loading: boolean;
  readDisabledReason: string | undefined | null | false;
  onBrowse: () => void;
  onReset: () => void;
  exportRows: Array<Record<string, unknown>>;
  exportDisabled: boolean;
}

/** Query, row-limit, load, reset and export controls. Holds no state of its own. */
export function WorkspaceFilterToolbar({
  domain,
  selectedTable,
  isAggregate,
  query,
  onQueryChange,
  limit,
  onLimitChange,
  scope,
  loading,
  readDisabledReason,
  onBrowse,
  onReset,
  exportRows,
  exportDisabled,
}: WorkspaceFilterToolbarProps) {
  return (
    <div className="toolbar parity-query-toolbar workspace-filter-toolbar">
      <div className="toolbar-group workspace-filter-controls">
        <label className="search-field workspace-query-field">
          <span className={domain ? "workspace-filter-label" : "sr-only"}>
            {domain?.searchLabel ?? `Query ${selectedTable}`}
          </span>
          <SlidersHorizontal size={16} aria-hidden="true" />
          <input
            className="input"
            type="search"
            value={isAggregate ? "" : query}
            onChange={event => onQueryChange(event.target.value)}
            placeholder={
              isAggregate
                ? "Aggregates do not support query"
                : (domain?.placeholder ?? "Server-side query")
            }
            disabled={isAggregate}
          />
        </label>
        <label className="parity-limit-field">
          <span>Rows</span>
          <input
            className="input"
            type="number"
            min={1}
            max={MAX_PAGE_SIZE}
            value={limit}
            onChange={event =>
              onLimitChange(
                Math.min(
                  MAX_PAGE_SIZE,
                  Math.max(1, Number(event.target.value) || DEFAULT_PAGE_SIZE)
                )
              )
            }
          />
        </label>
        <button
          className="btn btn-primary"
          type="button"
          onClick={onBrowse}
          disabled={Boolean(readDisabledReason)}
          aria-describedby={
            readDisabledReason ? "workspace-read-reason" : undefined
          }
        >
          {loading ? (
            <LoaderCircle className="spin" size={16} />
          ) : (
            <Database size={16} />
          )}
          {isAggregate
            ? "Load aggregates"
            : domain
              ? `Load ${domain.title.toLowerCase()}`
              : "Browse source"}
        </button>
        <button
          className="btn btn-secondary"
          type="button"
          onClick={onReset}
          disabled={!query && !scope && limit === DEFAULT_PAGE_SIZE}
        >
          Reset filters
        </button>
      </div>
      <ExportCsvButton
        filename={`${selectedTable}-page`}
        rows={exportRows}
        disabled={exportDisabled}
      />
    </div>
  );
}
