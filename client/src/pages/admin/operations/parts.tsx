import * as React from "react";
import {
  ChevronLeft,
  ChevronRight,
  FileText,
  Search,
  ShieldAlert,
} from "lucide-react";
import { type AdminSnapshot, type PageKey } from "@shared/admin";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Badge } from "@/admin/ui";
import { downloadCsv } from "@/admin/demo";
import { type StatusFilter, titleCase } from "./common";

export function PageHeader({
  title,
  description,
  data,
  count,
  actions,
}: {
  title: string;
  description: string;
  data: AdminSnapshot;
  count?: number;
  actions?: React.ReactNode;
}) {
  const isLive = data.connection.mode === "live";
  return (
    <header className="panel-head operations-header">
      <div>
        <p className="eyebrow">
          {isLive ? "Live connection" : "Demo workspace"}
        </p>
        <h1>{title}</h1>
        <p className="muted">{description}</p>
      </div>
      <div className="header-actions">
        {typeof count === "number" ? (
          <span className="summary-count">{count} matching</span>
        ) : null}
        <Badge tone={isLive ? "coral" : "neutral"}>
          {isLive ? "Live" : "Demo"}
        </Badge>
        {actions}
      </div>
    </header>
  );
}

export function SourceWorkspaceNotice({
  data,
  page,
}: {
  data: AdminSnapshot;
  page: PageKey;
}) {
  const source = data.source;
  const title =
    page === "users"
      ? "Users"
      : page === "circles"
        ? "Circles"
        : page === "content"
          ? "Content"
          : page === "reports"
            ? "Reports"
            : "Live streams";
  return (
    <section className="panel operations-page">
      <PageHeader
        title={title}
        description="Live source records are intentionally not projected through this control-plane snapshot."
        data={data}
      />
      <div className="empty-state" role="status">
        <ShieldAlert aria-hidden="true" size={24} />
        <h3>Use the Mobile data workspace</h3>
        <p>
          {source?.message ??
            "This source scope is not included in the live control-plane snapshot."}
        </p>
        <p>
          The empty legacy compatibility fields do not mean this source scope is
          empty, available, or ready.
          {page === "reports"
            ? " Select an exact-circle moderation case in the Mobile data workspace and use moderation.resolve there."
            : " Use the approved scoped reader or named native operation in the Mobile data workspace."}
        </p>
        <a className="btn btn-primary" href={source?.workspacePath ?? "/data"}>
          Open Mobile data workspace
        </a>
      </div>
    </section>
  );
}

export function WriteNotice({
  data,
  canWrite,
}: {
  data: AdminSnapshot;
  canWrite: boolean;
}) {
  if (!data.connection.ready || !data.connection.writesReady) {
    return (
      <p className="page-note" role="status">
        {data.connection.message ||
          "Writes are unavailable until the connection is ready."}
      </p>
    );
  }
  if (!canWrite) {
    return (
      <p className="page-note" role="status">
        Your role has read-only access to this operation.
      </p>
    );
  }
  return null;
}

export function ActionError({ error }: { error: string }) {
  return error ? (
    <p className="page-note page-note-error" role="alert">
      {error}
    </p>
  ) : null;
}

export function SearchField({
  value,
  onChange,
  label = "Search this view",
}: {
  value: string;
  onChange: (value: string) => void;
  label?: string;
}) {
  return (
    <label className="search-field">
      <Search aria-hidden="true" size={16} />
      <span className="sr-only">{label}</span>
      <input
        className="input"
        type="search"
        value={value}
        onChange={event => onChange(event.target.value)}
        placeholder={label}
      />
    </label>
  );
}

export function Pagination({
  page,
  totalPages,
  count,
  onPageChange,
}: {
  page: number;
  totalPages: number;
  count: number;
  onPageChange: (page: number) => void;
}) {
  return (
    <nav className="pagination" aria-label="Pagination">
      <span className="pagination-meta">
        {count ? `Page ${page} of ${totalPages}` : "No matching records"}
      </span>
      <div>
        <button
          className="btn btn-ghost icon-button"
          type="button"
          onClick={() => onPageChange(page - 1)}
          disabled={page <= 1}
          aria-label="Previous page"
        >
          <ChevronLeft aria-hidden="true" size={16} />
        </button>
        <button
          className="btn btn-ghost icon-button"
          type="button"
          onClick={() => onPageChange(page + 1)}
          disabled={page >= totalPages}
          aria-label="Next page"
        >
          <ChevronRight aria-hidden="true" size={16} />
        </button>
      </div>
    </nav>
  );
}

export function ServerPagination({
  page,
  hasNext,
  loading,
  onPageChange,
}: {
  page: number;
  hasNext: boolean;
  loading: boolean;
  onPageChange: (page: number) => void;
}) {
  return (
    <nav className="pagination" aria-label="Server pagination">
      <span className="pagination-meta">
        {loading ? `Loading page ${page}` : `Page ${page}`}
      </span>
      <div>
        <button
          className="btn btn-ghost icon-button"
          type="button"
          onClick={() => onPageChange(page - 1)}
          disabled={loading || page <= 1}
          aria-label="Previous page"
        >
          <ChevronLeft aria-hidden="true" size={16} />
        </button>
        <button
          className="btn btn-ghost icon-button"
          type="button"
          onClick={() => onPageChange(page + 1)}
          disabled={loading || !hasNext}
          aria-label="Next page"
        >
          <ChevronRight aria-hidden="true" size={16} />
        </button>
      </div>
    </nav>
  );
}

export function LoadedPageCsvButton({
  filename,
  rows,
}: {
  filename: string;
  rows: Record<string, unknown>[];
}) {
  return (
    <button
      className="btn btn-secondary"
      type="button"
      disabled={!rows.length}
      onClick={() => downloadCsv(filename, rows)}
    >
      <FileText aria-hidden="true" size={16} />
      Export loaded page CSV
    </button>
  );
}

export function StatusTabs<T extends string>({
  value,
  values,
  labels,
  onChange,
}: {
  value: StatusFilter<T>;
  values: readonly T[];
  labels?: Partial<Record<T | "all", string>>;
  onChange: (value: StatusFilter<T>) => void;
}) {
  const allValues: Array<StatusFilter<T>> = ["all", ...values];
  return (
    <div className="tabs" role="group" aria-label="Filter records">
      {allValues.map(item => (
        <button
          className={`tab ${value === item ? "active" : ""}`}
          type="button"
          aria-pressed={value === item}
          key={item}
          onClick={() => onChange(item)}
        >
          {labels?.[item] ?? (item === "all" ? "All" : titleCase(item))}
        </button>
      ))}
    </div>
  );
}

export function DetailDialog({
  open,
  onOpenChange,
  title,
  description,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="drawer drawer-content drawer-wide">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}
