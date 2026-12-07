// Author: Grok
import * as React from "react";
import { ChevronLeft, ChevronRight, FileText, Search } from "lucide-react";
import type { AdminAction, AdminReport, AdminSnapshot } from "@shared/admin";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Badge } from "@/admin/ui";
import { downloadCsv } from "@/admin/demo";
import { formatBulkOutcome, type BulkOutcomeSummary } from "@/admin/demo-bulk";

/**
 * Building blocks shared by the Operations workspaces. Each per-view module
 * under operations/ and the parent Operations.tsx compose from these so the
 * views stay visually and behaviorally identical.
 */

export const PAGE_SIZE = 8;

export type CanPerform = (type: AdminAction["type"]) => boolean;
export type ActionRunner = (action: AdminAction) => Promise<void>;
export type StatusFilter<T extends string> = "all" | T;

export const ROLE_DESCRIPTIONS = {
  owner:
    "Full platform administration, settings, operator provisioning, and audit oversight.",
  admin:
    "User and circle administration, platform settings, and moderation operations.",
  moderator:
    "Reports, content, and live-stream moderation without account or settings access.",
  analyst:
    "Read-only operational data and analytics; live audit access is limited to permitted aggregate counts.",
} as const;

function normalize(value: unknown) {
  return String(value ?? "").toLocaleLowerCase();
}

export function matches(query: string, ...values: unknown[]) {
  const terms = normalize(query).trim().split(/\s+/).filter(Boolean);
  if (!terms.length) return true;
  const haystack = values.map(normalize).join(" ");
  return terms.every(term => haystack.includes(term));
}

export function formatDate(value: string, withTime = false) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    ...(withTime ? { hour: "numeric", minute: "2-digit" } : {}),
  }).format(date);
}

export function pageItems<T>(items: T[], page: number) {
  const totalPages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const currentPage = Math.min(Math.max(1, page), totalPages);
  return {
    totalPages,
    currentPage,
    items: items.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE),
  };
}

export function toneForStatus(status: string) {
  if (["active", "published", "resolved", "live"].includes(status))
    return "green" as const;
  if (["suspended", "removed", "revoked"].includes(status))
    return "coral" as const;
  if (["open", "reviewing", "paused"].includes(status)) return "amber" as const;
  return "neutral" as const;
}

export function toneForPriority(priority: AdminReport["priority"]) {
  return priority === "high"
    ? "coral"
    : priority === "medium"
      ? "amber"
      : "neutral";
}

export function titleCase(value: string) {
  return value.replace(/\b\w/g, letter => letter.toUpperCase());
}

export function useIdentityReset(
  reset: () => void,
  actorId: string,
  mode: AdminSnapshot["connection"]["mode"]
) {
  // Each view owns its filters and drafts. Switching administrator or connection resets those local values.
  const previousIdentity = React.useRef(`${actorId}:${mode}`);
  React.useEffect(() => {
    const identity = `${actorId}:${mode}`;
    if (previousIdentity.current !== identity) {
      previousIdentity.current = identity;
      reset();
    }
  }, [actorId, mode, reset]);
}

/**
 * The `?record=` deep-link value, read once when a page mounts.
 * Returns null during server rendering, where there is no location.
 */
export function recordParam(): string | null {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get("record");
}

/**
 * A detail drawer opened from a deep link must close when its record is gone
 * from the current snapshot, rather than render another operator's state.
 */
export function useCloseStaleDetail(
  detailId: string | null,
  detail: unknown,
  setDetailId: (id: string | null) => void
) {
  React.useEffect(() => {
    if (detailId && !detail) setDetailId(null);
  }, [detail, detailId, setDetailId]);
}

/** Any filter or search change returns the operator to the first page. */
export function useResetPageOnChange(
  setPage: (page: number) => void,
  changed: readonly unknown[]
) {
  React.useEffect(() => {
    setPage(1);
  }, changed);
}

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

export function BulkOutcomeNote({
  noun,
  outcome,
}: {
  noun: string;
  outcome: BulkOutcomeSummary | null;
}) {
  if (!outcome) return null;
  return (
    <p className="page-note" role="status">
      {formatBulkOutcome(noun, outcome)}
    </p>
  );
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

export type PageProps = {
  data: AdminSnapshot;
  search: string;
  can: CanPerform;
  runAction: ActionRunner;
  busy: boolean;
  error: string;
  /** Re-pulls the workspace snapshot without a page reload. */
  refresh: () => Promise<void>;
};

/**
 * Operational admin workspaces. All mutation actions are delegated to the parent data provider;
 * this component only maintains ephemeral view filters, dialogs, and controlled form drafts.
 */

export function isPrivateLiveSourceSnapshot(data: AdminSnapshot): boolean {
  return (
    data.connection.mode === "live" &&
    (data.source?.projection === "private-projection" || data.totals === null)
  );
}
