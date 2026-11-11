import AuditExportPanel from "@/admin/AuditExportPanel";
import SessionControls from "@/admin/SessionControls";
import * as React from "react";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  CircleOff,
  Clock3,
  Eye,
  FileText,
  Globe2,
  Image as ImageIcon,
  Lock,
  Mail,
  Pause,
  Play,
  Radio,
  RefreshCcw,
  Save,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserPlus,
  UserRoundCog,
  UsersRound,
  Video,
  X,
} from "lucide-react";
import {
  canAct,
  type AdminAction,
  type AdminCircle,
  type AdminOperator,
  type AdminPost,
  type AdminReport,
  type AdminSnapshot,
  type AdminUser,
  type PageKey,
  type PlatformSettings,
} from "@shared/admin";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Avatar, Badge, ConfirmDialog, EmptyState } from "@/admin/ui";
import { downloadCsv } from "@/admin/demo";
import { useControlPage } from "@/admin/useControlPage";
import { useSettingsDraft } from "@/admin/useSettingsDraft";

const PAGE_SIZE = 8;

type OperationsProps = {
  page: PageKey;
  data: AdminSnapshot;
  onAction: (action: AdminAction) => Promise<AdminSnapshot | void>;
  search: string;
};

type CanPerform = (type: AdminAction["type"]) => boolean;
type ActionRunner = (action: AdminAction) => Promise<AdminSnapshot | void>;
type StatusFilter<T extends string> = "all" | T;

function workspaceIdentity(data: AdminSnapshot) {
  return JSON.stringify([
    data.actor.id,
    data.actor.openId ?? null,
    data.actor.operatorId ?? null,
    data.actor.role,
    data.connection.mode,
  ]);
}

function useOperationLease() {
  const [lease] = React.useState(() => {
    let mounted = false;
    let pending = false;
    let generation = 0;
    return {
      isMounted: () => mounted,
      isPending: () => pending,
      mount: () => {
        mounted = true;
      },
      cancel: () => {
        mounted = false;
        pending = false;
        generation++;
      },
      begin: () => {
        pending = true;
        const activeGeneration = ++generation;
        const current = () => mounted && generation === activeGeneration;
        return {
          current,
          finish: () => {
            if (current()) pending = false;
          },
        };
      },
    };
  });
  React.useEffect(() => {
    lease.mount();
    return lease.cancel;
  }, [lease]);
  return lease;
}

const ROLE_DESCRIPTIONS = {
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

function matches(query: string, ...values: unknown[]) {
  const terms = normalize(query).trim().split(/\s+/).filter(Boolean);
  if (!terms.length) return true;
  const haystack = values.map(normalize).join(" ");
  return terms.every(term => haystack.includes(term));
}

function formatDate(value: string, withTime = false) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    ...(withTime ? { hour: "numeric", minute: "2-digit" } : {}),
  }).format(date);
}

function pageItems<T>(items: T[], page: number) {
  const totalPages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const currentPage = Math.min(Math.max(1, page), totalPages);
  return {
    totalPages,
    currentPage,
    items: items.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE),
  };
}

function toneForStatus(status: string) {
  if (["active", "published", "resolved", "live"].includes(status))
    return "green" as const;
  if (["suspended", "removed", "revoked"].includes(status))
    return "coral" as const;
  if (["open", "reviewing", "paused"].includes(status)) return "amber" as const;
  return "neutral" as const;
}

function toneForPriority(priority: AdminReport["priority"]) {
  return priority === "high"
    ? "coral"
    : priority === "medium"
      ? "amber"
      : "neutral";
}

function titleCase(value: string) {
  return value.replace(/\b\w/g, letter => letter.toUpperCase());
}

function useIdentityReset(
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

function PageHeader({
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

const LIVE_SOURCE_SNAPSHOT_PAGES = new Set<PageKey>([
  "users",
  "circles",
  "content",
  "reports",
  "live",
]);

function isPrivateLiveSourceSnapshot(data: AdminSnapshot): boolean {
  return (
    data.connection.mode === "live" &&
    data.source?.projection === "private-projection"
  );
}

function SourceWorkspaceNotice({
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

function WriteNotice({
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

function ActionError({ error }: { error: string }) {
  return error ? (
    <p className="page-note page-note-error" role="alert">
      {error}
    </p>
  ) : null;
}

function SearchField({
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

function Pagination({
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

function ServerPagination({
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

function LoadedPageCsvButton({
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

function StatusTabs<T extends string>({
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

function DetailDialog({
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

function UsersPage({ data, search, can, runAction, busy, error }: PageProps) {
  const [query, setQuery] = React.useState("");
  const [status, setStatus] =
    React.useState<StatusFilter<AdminUser["status"]>>("all");
  const [page, setPage] = React.useState(1);
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const [detailId, setDetailId] = React.useState<string | null>(() =>
    typeof window === "undefined"
      ? null
      : new URLSearchParams(window.location.search).get("record")
  );
  const [confirm, setConfirm] = React.useState<{
    ids: string[];
    activate: boolean;
  } | null>(null);

  const reset = React.useCallback(() => {
    setQuery("");
    setStatus("all");
    setPage(1);
    setSelectedIds([]);
    setDetailId(null);
    setConfirm(null);
  }, []);
  useIdentityReset(reset, data.actor.id, data.connection.mode);

  const filtered = React.useMemo(
    () =>
      data.users.filter(
        user =>
          (status === "all" || user.status === status) &&
          matches(
            `${search} ${query}`,
            user.name,
            user.handle,
            user.email,
            user.bio,
            user.status
          )
      ),
    [data.users, query, search, status]
  );
  const pageData = pageItems(filtered, page);
  const detail = data.users.find(user => user.id === detailId) ?? null;
  const eligibleSelection = selectedIds
    .map(id => data.users.find(user => user.id === id))
    .filter((user): user is AdminUser =>
      Boolean(
        user &&
          user.status === "active" &&
          user.id !== data.actor.id &&
          user.role !== "admin"
      )
    );

  React.useEffect(() => {
    setPage(1);
    setSelectedIds([]);
  }, [query, search, status]);
  React.useEffect(() => {
    if (detailId && !detail) setDetailId(null);
  }, [detail, detailId]);

  function toggleSelection(id: string) {
    setSelectedIds(current =>
      current.includes(id)
        ? current.filter(currentId => currentId !== id)
        : [...current, id]
    );
  }

  async function applyStatus(
    ids: string[],
    value: AdminUser["status"],
    note: string
  ) {
    for (const id of ids)
      await runAction({ type: "user.status", id, value, note });
    setSelectedIds(current => current.filter(id => !ids.includes(id)));
  }

  const selfDetail = detail?.id === data.actor.id;
  const canChangeUsers = can("user.status");

  return (
    <section className="panel operations-page">
      <PageHeader
        title="Users"
        description="Review member accounts, verification, and account standing."
        data={data}
        count={filtered.length}
      />
      <WriteNotice
        data={data}
        canWrite={canChangeUsers || can("user.verify")}
      />
      <ActionError error={error} />
      <div className="toolbar">
        <SearchField
          value={query}
          onChange={setQuery}
          label="Search users by name, handle, or email"
        />
        <StatusTabs
          value={status}
          values={["active", "suspended"]}
          onChange={setStatus}
        />
        {eligibleSelection.length ? (
          <button
            className="btn btn-danger"
            type="button"
            disabled={busy || !canChangeUsers}
            onClick={() =>
              setConfirm({
                ids: eligibleSelection.map(user => user.id),
                activate: false,
              })
            }
          >
            <CircleOff aria-hidden="true" size={16} />
            Suspend selected ({eligibleSelection.length})
          </button>
        ) : null}
      </div>
      {filtered.length ? (
        <>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th className="checkbox-cell">
                    <span className="sr-only">Select</span>
                  </th>
                  <th>User</th>
                  <th>Status</th>
                  <th>Activity</th>
                  <th>Participation</th>
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {pageData.items.map(user => {
                  const isSelf = user.id === data.actor.id;
                  const selected = selectedIds.includes(user.id);
                  return (
                    <tr key={user.id}>
                      <td className="checkbox-cell">
                        <input
                          aria-label={`Select ${user.name}`}
                          type="checkbox"
                          checked={selected}
                          disabled={
                            isSelf ||
                            user.role === "admin" ||
                            user.status !== "active" ||
                            !canChangeUsers
                          }
                          onChange={() => toggleSelection(user.id)}
                        />
                      </td>
                      <td>
                        <button
                          className="person person-button"
                          type="button"
                          onClick={() => setDetailId(user.id)}
                        >
                          <Avatar
                            name={user.name}
                            src={user.avatar}
                            size="small"
                          />
                          <span>
                            <strong>{user.name}</strong>
                            <small>@{user.handle}</small>
                          </span>
                        </button>
                      </td>
                      <td>
                        <Badge tone={toneForStatus(user.status)}>
                          {titleCase(user.status)}
                        </Badge>
                        {user.verified ? (
                          <span
                            className="verified"
                            title="Verified account"
                            role="img"
                            aria-label="Verified account"
                          >
                            <ShieldCheck aria-hidden="true" size={15} />
                          </span>
                        ) : null}
                      </td>
                      <td>
                        <span>{formatDate(user.lastActiveAt, true)}</span>
                        <small>Joined {formatDate(user.joinedAt)}</small>
                      </td>
                      <td>
                        {user.posts} posts <span className="muted">·</span>{" "}
                        {user.circles} circles
                      </td>
                      <td className="action-cell">
                        <button
                          className="btn btn-ghost"
                          type="button"
                          onClick={() => setDetailId(user.id)}
                        >
                          <Eye aria-hidden="true" size={16} />
                          View
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pagination
            page={pageData.currentPage}
            totalPages={pageData.totalPages}
            count={filtered.length}
            onPageChange={setPage}
          />
        </>
      ) : (
        <EmptyState
          title="No users match these filters"
          description="Try a different status or clear the search terms."
          action={
            <button className="btn btn-secondary" type="button" onClick={reset}>
              Clear filters
            </button>
          }
        />
      )}

      <DetailDialog
        open={Boolean(detail)}
        onOpenChange={open => !open && setDetailId(null)}
        title={detail?.name ?? "User profile"}
        description="Member profile and account controls"
      >
        {detail ? (
          <>
            <div className="person person-detail">
              <Avatar name={detail.name} src={detail.avatar} size="large" />
              <div>
                <h3>{detail.name}</h3>
                <p className="muted">
                  @{detail.handle} · {detail.email}
                </p>
                <Badge tone={toneForStatus(detail.status)}>
                  {titleCase(detail.status)}
                </Badge>
              </div>
            </div>
            <div className="detail-grid">
              <div>
                <span className="field-label">Bio</span>
                <p>{detail.bio || "No biography provided."}</p>
              </div>
              <div>
                <span className="field-label">Joined</span>
                <p>{formatDate(detail.joinedAt, true)}</p>
              </div>
              <div>
                <span className="field-label">Last active</span>
                <p>{formatDate(detail.lastActiveAt, true)}</p>
              </div>
              <div>
                <span className="field-label">Participation</span>
                <p>
                  {detail.posts} posts · {detail.circles} circles
                </p>
              </div>
            </div>
            <div className="divider" />
            {selfDetail ? (
              <p className="page-note">
                You cannot change your own account from the administrator
                console.
              </p>
            ) : null}
            <div className="dialog-actions">
              <button
                className="btn btn-secondary"
                type="button"
                disabled={busy || !can("user.verify") || selfDetail}
                onClick={() =>
                  void runAction({
                    type: "user.verify",
                    id: detail.id,
                    value: !detail.verified,
                    note: detail.verified
                      ? "Verification removed by administrator."
                      : "Account verified by administrator.",
                  }).catch(() => undefined)
                }
              >
                <ShieldCheck aria-hidden="true" size={16} />
                {detail.verified ? "Remove verification" : "Verify account"}
              </button>
              <button
                className={`btn ${detail.status === "active" ? "btn-danger" : "btn-primary"}`}
                type="button"
                disabled={
                  busy ||
                  !canChangeUsers ||
                  selfDetail ||
                  detail.role === "admin"
                }
                onClick={() =>
                  setConfirm({
                    ids: [detail.id],
                    activate: detail.status === "suspended",
                  })
                }
              >
                {detail.status === "active" ? (
                  <CircleOff aria-hidden="true" size={16} />
                ) : (
                  <RefreshCcw aria-hidden="true" size={16} />
                )}
                {detail.status === "active"
                  ? "Suspend account"
                  : "Reinstate account"}
              </button>
            </div>
          </>
        ) : null}
      </DetailDialog>
      <ConfirmDialog
        open={Boolean(confirm)}
        onOpenChange={open => !open && setConfirm(null)}
        title={
          confirm?.activate
            ? "Reinstate account"
            : confirm && confirm.ids.length > 1
              ? "Suspend selected accounts"
              : "Suspend account"
        }
        description={`${confirm?.ids.map(id => data.users.find(user => user.id === id)?.name ?? id).join(", ")} (${confirm?.ids.length ?? 0} accounts). ${
          confirm?.activate
            ? "Reinstatement returns the account to active standing."
            : "Suspended accounts cannot participate until an administrator reinstates them."
        }`}
        confirmLabel={
          confirm?.activate ? "Reinstate account" : "Confirm suspension"
        }
        danger={!confirm?.activate}
        onConfirm={async note => {
          if (!confirm) return;
          await applyStatus(
            confirm.ids,
            confirm.activate ? "active" : "suspended",
            note
          );
        }}
      />
    </section>
  );
}

function CirclesPage({ data, search, can, runAction, busy, error }: PageProps) {
  const [query, setQuery] = React.useState("");
  const [standing, setStanding] = React.useState("all");
  const [privacy, setPrivacy] =
    React.useState<StatusFilter<AdminCircle["privacy"]>>("all");
  const [category, setCategory] = React.useState("all");
  const [page, setPage] = React.useState(1);
  const [detailId, setDetailId] = React.useState<string | null>(() =>
    typeof window === "undefined"
      ? null
      : new URLSearchParams(window.location.search).get("record")
  );
  const [confirmId, setConfirmId] = React.useState<string | null>(null);
  const reset = React.useCallback(() => {
    setQuery("");
    setStanding("all");
    setPrivacy("all");
    setCategory("all");
    setPage(1);
    setDetailId(null);
    setConfirmId(null);
  }, []);
  useIdentityReset(reset, data.actor.id, data.connection.mode);

  const categories = React.useMemo(
    () =>
      Array.from(new Set(data.circles.map(circle => circle.category))).sort(),
    [data.circles]
  );
  const filtered = React.useMemo(
    () =>
      data.circles.filter(
        circle =>
          (standing === "all" || circle.status === standing) &&
          (privacy === "all" || circle.privacy === privacy) &&
          (category === "all" || circle.category === category) &&
          matches(
            `${search} ${query}`,
            circle.name,
            circle.description,
            circle.owner,
            circle.category,
            circle.status,
            circle.privacy
          )
      ),
    [category, data.circles, privacy, query, search, standing]
  );
  const pageData = pageItems(filtered, page);
  const detail = data.circles.find(circle => circle.id === detailId) ?? null;
  const confirmCircle =
    data.circles.find(circle => circle.id === confirmId) ?? null;
  React.useEffect(
    () => setPage(1),
    [query, search, privacy, category, standing]
  );
  React.useEffect(() => {
    if (detailId && !detail) setDetailId(null);
  }, [detail, detailId]);

  const canChange = can("circle.status");
  const queueStatus = (circle: AdminCircle) => setConfirmId(circle.id);
  return (
    <section className="panel operations-page">
      <PageHeader
        title="Circles"
        description="Inspect community spaces, membership, and operational standing."
        data={data}
        count={filtered.length}
      />
      <WriteNotice data={data} canWrite={canChange} />
      <ActionError error={error} />
      <div className="toolbar">
        <label className="filter-group">
          <span className="sr-only">Circle standing</span>
          <select
            className="input"
            value={standing}
            onChange={event => setStanding(event.target.value)}
          >
            <option value="all">All standing</option>
            {["active", "paused"].map(status => (
              <option key={status} value={status}>
                {titleCase(status)}
              </option>
            ))}
          </select>
        </label>
        <SearchField
          value={query}
          onChange={setQuery}
          label="Search circles, owners, and categories"
        />
        <StatusTabs
          value={privacy}
          values={["public", "private"]}
          onChange={setPrivacy}
        />
        <label className="filter-group">
          <span className="sr-only">Category</span>
          <select
            className="input"
            value={category}
            onChange={event => setCategory(event.target.value)}
          >
            <option value="all">All categories</option>
            {categories.map(item => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </label>
      </div>
      {filtered.length ? (
        <>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Circle</th>
                  <th>Access</th>
                  <th>Owner</th>
                  <th>Members</th>
                  <th>Created</th>
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {pageData.items.map(circle => (
                  <tr key={circle.id}>
                    <td>
                      <button
                        className="person person-button"
                        type="button"
                        onClick={() => setDetailId(circle.id)}
                      >
                        <span
                          className="circle-mark"
                          style={{ backgroundColor: circle.color }}
                          aria-hidden="true"
                        >
                          {circle.name.slice(0, 1)}
                        </span>
                        <span>
                          <strong>{circle.name}</strong>
                          <small>
                            {circle.category} · {circle.posts} posts
                          </small>
                        </span>
                      </button>
                    </td>
                    <td>
                      <Badge
                        tone={circle.privacy === "public" ? "green" : "neutral"}
                      >
                        {circle.privacy === "public" ? (
                          <Globe2 aria-hidden="true" size={13} />
                        ) : (
                          <Lock aria-hidden="true" size={13} />
                        )}
                        {titleCase(circle.privacy)}
                      </Badge>
                      <Badge tone={toneForStatus(circle.status)}>
                        {titleCase(circle.status)}
                      </Badge>
                    </td>
                    <td>{circle.owner}</td>
                    <td>{circle.members.toLocaleString()}</td>
                    <td>{formatDate(circle.createdAt)}</td>
                    <td className="action-cell">
                      <button
                        className="btn btn-ghost"
                        type="button"
                        onClick={() => setDetailId(circle.id)}
                      >
                        <Eye aria-hidden="true" size={16} />
                        View
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination
            page={pageData.currentPage}
            totalPages={pageData.totalPages}
            count={filtered.length}
            onPageChange={setPage}
          />
        </>
      ) : (
        <EmptyState
          title="No circles match these filters"
          description="Try a different privacy setting, category, or search phrase."
          action={
            <button className="btn btn-secondary" type="button" onClick={reset}>
              Clear filters
            </button>
          }
        />
      )}

      <DetailDialog
        open={Boolean(detail)}
        onOpenChange={open => !open && setDetailId(null)}
        title={detail?.name ?? "Circle details"}
        description="Circle details and membership roles"
      >
        {detail ? (
          <>
            <div className="circle-hero">
              <span
                className="circle-mark circle-mark-large"
                style={{ backgroundColor: detail.color }}
                aria-hidden="true"
              >
                {detail.name.slice(0, 1)}
              </span>
              <div>
                <p className="eyebrow">{detail.category}</p>
                <p>{detail.description}</p>
                <Badge tone={detail.privacy === "public" ? "green" : "neutral"}>
                  {titleCase(detail.privacy)}
                </Badge>
                <Badge tone={toneForStatus(detail.status)}>
                  {titleCase(detail.status)}
                </Badge>
              </div>
            </div>
            <div className="detail-grid">
              <div>
                <span className="field-label">Circle owner</span>
                <p>{detail.owner}</p>
              </div>
              <div>
                <span className="field-label">Created</span>
                <p>{formatDate(detail.createdAt, true)}</p>
              </div>
              <div>
                <span className="field-label">Members</span>
                <p>{detail.members.toLocaleString()}</p>
              </div>
              <div>
                <span className="field-label">Posts</span>
                <p>{detail.posts.toLocaleString()}</p>
              </div>
            </div>
            <div className="divider" />
            <h3>Membership</h3>
            <div className="member-list">
              {detail.membership.length ? (
                detail.membership.map(member => (
                  <div className="person" key={member.id}>
                    <Avatar
                      name={member.name}
                      src={member.avatar}
                      size="small"
                    />
                    <span>
                      <strong>{member.name}</strong>
                      <small>Circle member</small>
                    </span>
                    <Badge
                      tone={
                        member.role === "owner"
                          ? "coral"
                          : member.role === "moderator"
                            ? "amber"
                            : member.role === "pending"
                              ? "neutral"
                              : "green"
                      }
                    >
                      {titleCase(member.role)}
                    </Badge>
                  </div>
                ))
              ) : (
                <p className="muted">
                  No membership details are available for this circle.
                </p>
              )}
            </div>
            <div className="divider" />
            <button
              className={`btn ${detail.status === "active" ? "btn-danger" : "btn-primary"}`}
              type="button"
              disabled={busy || !canChange}
              onClick={() => queueStatus(detail)}
            >
              {detail.status === "active" ? (
                <Pause aria-hidden="true" size={16} />
              ) : (
                <Play aria-hidden="true" size={16} />
              )}
              {detail.status === "active"
                ? "Pause circle"
                : "Reactivate circle"}
            </button>
          </>
        ) : null}
      </DetailDialog>
      <ConfirmDialog
        open={Boolean(confirmCircle)}
        onOpenChange={open => !open && setConfirmId(null)}
        title={
          confirmCircle?.status === "active"
            ? "Pause circle"
            : "Reactivate circle"
        }
        description={`${confirmCircle?.name ?? "Circle"} · ID ${confirmCircle?.id ?? ""}. ${
          confirmCircle?.status === "active"
            ? "Pausing a circle prevents new activity while preserving its owner and membership."
            : "Reactivating a circle allows new community activity."
        }`}
        confirmLabel={
          confirmCircle?.status === "active"
            ? "Pause circle"
            : "Reactivate circle"
        }
        danger={confirmCircle?.status === "active"}
        onConfirm={async note => {
          if (confirmCircle)
            await runAction({
              type: "circle.status",
              id: confirmCircle.id,
              value: confirmCircle.status === "active" ? "paused" : "active",
              note,
            });
        }}
      />
    </section>
  );
}

function ContentPage({ data, search, can, runAction, busy, error }: PageProps) {
  const [query, setQuery] = React.useState("");
  const [status, setStatus] =
    React.useState<StatusFilter<AdminPost["status"]>>("all");
  const [kind, setKind] = React.useState<"all" | AdminPost["kind"]>("all");
  const [page, setPage] = React.useState(1);
  const [detailId, setDetailId] = React.useState<string | null>(() =>
    typeof window === "undefined"
      ? null
      : new URLSearchParams(window.location.search).get("record")
  );
  const [confirmId, setConfirmId] = React.useState<string | null>(null);
  const reset = React.useCallback(() => {
    setQuery("");
    setStatus("all");
    setKind("all");
    setPage(1);
    setDetailId(null);
    setConfirmId(null);
  }, []);
  useIdentityReset(reset, data.actor.id, data.connection.mode);

  const filtered = React.useMemo(
    () =>
      data.posts.filter(
        post =>
          (status === "all" || post.status === status) &&
          (kind === "all" || post.kind === kind) &&
          matches(
            `${search} ${query}`,
            post.author,
            post.text,
            post.circle,
            post.kind,
            post.status
          )
      ),
    [data.posts, kind, query, search, status]
  );
  const pageData = pageItems(filtered, page);
  const detail = data.posts.find(post => post.id === detailId) ?? null;
  const confirmPost = data.posts.find(post => post.id === confirmId) ?? null;
  React.useEffect(() => setPage(1), [query, search, status, kind]);
  React.useEffect(() => {
    if (detailId && !detail) setDetailId(null);
  }, [detail, detailId]);
  const canChange = can("post.status");

  return (
    <section className="panel operations-page">
      <PageHeader
        title="Content"
        description="Review posts available for moderation. Private direct messages are not available here."
        data={data}
        count={filtered.length}
      />
      <WriteNotice data={data} canWrite={canChange} />
      <ActionError error={error} />
      <div className="toolbar">
        <SearchField
          value={query}
          onChange={setQuery}
          label="Search content, author, or circle"
        />
        <StatusTabs
          value={status}
          values={["published", "removed"]}
          onChange={setStatus}
        />
        <label className="filter-group">
          <span className="sr-only">Content type</span>
          <select
            className="input"
            value={kind}
            onChange={event => setKind(event.target.value as typeof kind)}
          >
            <option value="all">All formats</option>
            <option value="text">Text</option>
            <option value="photo">Photo</option>
            <option value="video">Video</option>
          </select>
        </label>
      </div>
      {filtered.length ? (
        <>
          <div className="card-grid content-grid">
            {pageData.items.map(post => (
              <article className="content-card" key={post.id}>
                {post.image ? (
                  <div className="post-media">
                    <img
                      src={post.image}
                      alt={`Media attached to post ${post.id}: ${post.text.slice(0, 100)}`}
                    />
                    {post.kind === "video" ? (
                      <span className="media-kind">
                        <Video aria-hidden="true" size={15} />
                        Video
                      </span>
                    ) : null}
                  </div>
                ) : (
                  <div className="post-placeholder">
                    <FileText aria-hidden="true" size={26} />
                  </div>
                )}
                <div className="content-card-body">
                  <div className="content-meta">
                    <span className="person">
                      <Avatar
                        name={post.author}
                        src={post.avatar}
                        size="small"
                      />
                      <strong>{post.author}</strong>
                    </span>
                    <Badge tone={toneForStatus(post.status)}>
                      {titleCase(post.status)}
                    </Badge>
                  </div>
                  <p className="content-copy">
                    {post.text || "No text provided with this post."}
                  </p>
                  <div className="content-meta muted">
                    <span>{post.circle || "No circle"}</span>
                    <span>
                      {post.kind === "photo" ? (
                        <ImageIcon aria-hidden="true" size={14} />
                      ) : post.kind === "video" ? (
                        <Video aria-hidden="true" size={14} />
                      ) : (
                        <FileText aria-hidden="true" size={14} />
                      )}
                      {titleCase(post.kind)}
                    </span>
                  </div>
                  <div className="content-meta muted">
                    <span>
                      {post.likes} likes · {post.comments} comments
                    </span>
                    <span>{formatDate(post.createdAt)}</span>
                  </div>
                  <div className="card-actions">
                    <button
                      className="btn btn-ghost"
                      type="button"
                      onClick={() => setDetailId(post.id)}
                    >
                      <Eye aria-hidden="true" size={16} />
                      Review
                    </button>
                    <button
                      className={`btn ${post.status === "published" ? "btn-danger" : "btn-secondary"}`}
                      type="button"
                      disabled={busy || !canChange}
                      onClick={() => setConfirmId(post.id)}
                    >
                      {post.status === "published" ? (
                        <Trash2 aria-hidden="true" size={16} />
                      ) : (
                        <RefreshCcw aria-hidden="true" size={16} />
                      )}
                      {post.status === "published" ? "Remove" : "Restore"}
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>
          <Pagination
            page={pageData.currentPage}
            totalPages={pageData.totalPages}
            count={filtered.length}
            onPageChange={setPage}
          />
        </>
      ) : (
        <EmptyState
          title="No content matches these filters"
          description="Try another moderation state, media type, or search phrase."
          action={
            <button className="btn btn-secondary" type="button" onClick={reset}>
              Clear filters
            </button>
          }
        />
      )}
      <DetailDialog
        open={Boolean(detail)}
        onOpenChange={open => !open && setDetailId(null)}
        title="Post review"
        description="Current post details and moderation controls"
      >
        {detail ? (
          <>
            <div className="report-post">
              {detail.image ? (
                <img
                  src={detail.image}
                  alt={`Media attached to post ${detail.id}: ${detail.text.slice(0, 100)}`}
                />
              ) : (
                <div className="post-placeholder">
                  <FileText aria-hidden="true" size={26} />
                </div>
              )}
              <div>
                <div className="person">
                  <Avatar
                    name={detail.author}
                    src={detail.avatar}
                    size="small"
                  />
                  <span>
                    <strong>{detail.author}</strong>
                    <small>{formatDate(detail.createdAt, true)}</small>
                  </span>
                </div>
                <p>{detail.text || "No text provided with this post."}</p>
              </div>
            </div>
            <div className="detail-grid">
              <div>
                <span className="field-label">Circle</span>
                <p>{detail.circle || "No circle"}</p>
              </div>
              <div>
                <span className="field-label">Format</span>
                <p>{titleCase(detail.kind)}</p>
              </div>
              <div>
                <span className="field-label">Engagement</span>
                <p>
                  {detail.likes} likes · {detail.comments} comments
                </p>
              </div>
              <div>
                <span className="field-label">Status</span>
                <p>
                  <Badge tone={toneForStatus(detail.status)}>
                    {titleCase(detail.status)}
                  </Badge>
                </p>
              </div>
            </div>
            <div className="divider" />
            <button
              className={`btn ${detail.status === "published" ? "btn-danger" : "btn-primary"}`}
              type="button"
              disabled={busy || !canChange}
              onClick={() => setConfirmId(detail.id)}
            >
              {detail.status === "published" ? (
                <Trash2 aria-hidden="true" size={16} />
              ) : (
                <RefreshCcw aria-hidden="true" size={16} />
              )}
              {detail.status === "published"
                ? "Remove content"
                : "Restore content"}
            </button>
          </>
        ) : null}
      </DetailDialog>
      <ConfirmDialog
        open={Boolean(confirmPost)}
        onOpenChange={open => !open && setConfirmId(null)}
        title={
          confirmPost?.status === "published"
            ? "Remove content"
            : "Restore content"
        }
        description={`Post ${confirmPost?.id ?? ""}: ${confirmPost?.text.slice(0, 140) ?? ""}. ${
          confirmPost?.status === "published"
            ? "Removal hides this post from its normal published context. It can be restored later."
            : "Restoring republishes this post to its previous context."
        }`}
        confirmLabel={
          confirmPost?.status === "published"
            ? "Remove content"
            : "Restore content"
        }
        danger={confirmPost?.status === "published"}
        onConfirm={async note => {
          if (confirmPost)
            await runAction({
              type: "post.status",
              id: confirmPost.id,
              value:
                confirmPost.status === "published" ? "removed" : "published",
              note,
            });
        }}
      />
    </section>
  );
}

function ReportsPage({ data, search, can, runAction, busy, error }: PageProps) {
  const [query, setQuery] = React.useState("");
  const [status, setStatus] =
    React.useState<StatusFilter<AdminReport["status"]>>("all");
  const [priority, setPriority] = React.useState<
    "all" | AdminReport["priority"]
  >("all");
  const [page, setPage] = React.useState(1);
  const [detailId, setDetailId] = React.useState<string | null>(() =>
    typeof window === "undefined"
      ? null
      : new URLSearchParams(window.location.search).get("record")
  );
  const [reviewNote, setReviewNote] = React.useState("");
  const [decision, setDecision] = React.useState<
    "resolved" | "dismissed" | "remove" | null
  >(null);
  const reset = React.useCallback(() => {
    setQuery("");
    setStatus("all");
    setPriority("all");
    setPage(1);
    setDetailId(null);
    setReviewNote("");
    setDecision(null);
  }, []);
  useIdentityReset(reset, data.actor.id, data.connection.mode);

  const filtered = React.useMemo(
    () =>
      data.reports.filter(
        report =>
          (status === "all" || report.status === status) &&
          (priority === "all" || report.priority === priority) &&
          matches(
            `${search} ${query}`,
            report.id,
            report.subject,
            report.reason,
            report.details,
            report.reviewer,
            report.status,
            report.priority
          )
      ),
    [data.reports, priority, query, search, status]
  );
  const pageData = pageItems(filtered, page);
  const detail = data.reports.find(report => report.id === detailId) ?? null;
  const currentPost = detail
    ? (data.posts.find(post => post.id === detail.postId) ?? null)
    : null;
  const cannotReviewSelf = detail?.subjectUserId === data.actor.id;
  const canResolve = can("report.resolve");
  const canRemove = can("post.status");
  React.useEffect(() => setPage(1), [query, search, status, priority]);
  React.useEffect(() => {
    if (detailId && !detail) setDetailId(null);
  }, [detail, detailId]);
  React.useEffect(() => {
    if (detail) setReviewNote(detail.note || "");
  }, [detailId]);

  const decisionCopy =
    decision === "remove"
      ? {
          title: "Remove content and resolve report",
          description:
            "The current post will be removed first, then this report will be recorded as resolved.",
          label: "Remove and resolve",
          danger: true,
        }
      : decision === "dismissed"
        ? {
            title: "Dismiss report",
            description:
              "The report will be dismissed. The decision note will be retained in the audit history.",
            label: "Dismiss report",
            danger: false,
          }
        : {
            title: "Resolve report",
            description:
              "The report will be marked as resolved. The decision note will be retained in the audit history.",
            label: "Resolve report",
            danger: false,
          };

  return (
    <section className="panel operations-page">
      <PageHeader
        title="Reports"
        description="Work the moderation queue with an auditable decision trail."
        data={data}
        count={filtered.length}
      />
      {data.connection.mode === "demo" ? (
        <p className="page-note" role="status">
          Demo-only legacy report records are isolated sample data. They are not
          source moderation case state.
        </p>
      ) : null}
      <WriteNotice data={data} canWrite={canResolve || canRemove} />
      <ActionError error={error} />
      <div className="toolbar">
        <SearchField
          value={query}
          onChange={setQuery}
          label="Search reports, subjects, and reasons"
        />
        <StatusTabs
          value={status}
          values={["open", "reviewing", "resolved", "dismissed"]}
          onChange={setStatus}
        />
        <label className="filter-group">
          <span className="sr-only">Priority</span>
          <select
            className="input"
            value={priority}
            onChange={event =>
              setPriority(event.target.value as typeof priority)
            }
          >
            <option value="all">All priorities</option>
            <option value="high">High priority</option>
            <option value="medium">Medium priority</option>
            <option value="low">Low priority</option>
          </select>
        </label>
      </div>
      {filtered.length ? (
        <>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Report</th>
                  <th>Priority</th>
                  <th>Status</th>
                  <th>Reports</th>
                  <th>Submitted</th>
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {pageData.items.map(report => (
                  <tr key={report.id}>
                    <td>
                      <button
                        className="report-link"
                        type="button"
                        onClick={() => setDetailId(report.id)}
                      >
                        <strong>{report.subject}</strong>
                        <small>{report.reason}</small>
                      </button>
                    </td>
                    <td>
                      <Badge tone={toneForPriority(report.priority)}>
                        {titleCase(report.priority)}
                      </Badge>
                    </td>
                    <td>
                      <Badge tone={toneForStatus(report.status)}>
                        {titleCase(report.status)}
                      </Badge>
                    </td>
                    <td>{report.count}</td>
                    <td>{formatDate(report.createdAt, true)}</td>
                    <td className="action-cell">
                      <button
                        className="btn btn-ghost"
                        type="button"
                        onClick={() => setDetailId(report.id)}
                      >
                        <Eye aria-hidden="true" size={16} />
                        Review
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination
            page={pageData.currentPage}
            totalPages={pageData.totalPages}
            count={filtered.length}
            onPageChange={setPage}
          />
        </>
      ) : (
        <EmptyState
          title="No reports match these filters"
          description="The current moderation queue has no matching reports."
          action={
            <button className="btn btn-secondary" type="button" onClick={reset}>
              Clear filters
            </button>
          }
        />
      )}
      <DetailDialog
        open={Boolean(detail)}
        onOpenChange={open => !open && setDetailId(null)}
        title="Report review"
        description="Review the report, current post, and resolution notes before acting."
      >
        {detail ? (
          <>
            <div className="report-summary">
              <Badge tone={toneForPriority(detail.priority)}>
                {titleCase(detail.priority)} priority
              </Badge>
              <Badge tone={toneForStatus(detail.status)}>
                {titleCase(detail.status)}
              </Badge>
              <span className="muted">
                {detail.count} report{detail.count === 1 ? "" : "s"}
              </span>
            </div>
            <div className="detail-grid">
              <div>
                <span className="field-label">Subject</span>
                <p>{detail.subject}</p>
              </div>
              <div>
                <span className="field-label">Reason</span>
                <p>{detail.reason}</p>
              </div>
              <div>
                <span className="field-label">Reviewer</span>
                <p>{detail.reviewer || "Unassigned"}</p>
              </div>
              <div>
                <span className="field-label">Submitted</span>
                <p>{formatDate(detail.createdAt, true)}</p>
              </div>
            </div>
            <div className="field">
              <span className="field-label">Report details</span>
              <p>{detail.details || "No additional details were provided."}</p>
            </div>
            <div className="divider" />
            <h3>Current post</h3>
            {currentPost ? (
              <div className="report-post">
                {currentPost.image ? (
                  <img src={currentPost.image} alt="" />
                ) : (
                  <div className="post-placeholder">
                    <FileText aria-hidden="true" size={24} />
                  </div>
                )}
                <div>
                  <div className="person">
                    <Avatar
                      name={currentPost.author}
                      src={currentPost.avatar}
                      size="small"
                    />
                    <span>
                      <strong>{currentPost.author}</strong>
                      <small>
                        {currentPost.circle || "No circle"} ·{" "}
                        {formatDate(currentPost.createdAt)}
                      </small>
                    </span>
                  </div>
                  <p>
                    {currentPost.text || "No text provided with this post."}
                  </p>
                  <Badge tone={toneForStatus(currentPost.status)}>
                    {titleCase(currentPost.status)}
                  </Badge>
                </div>
              </div>
            ) : (
              <p className="page-note">
                The reported post is no longer available in the current data
                source.
              </p>
            )}
            <div className="divider" />
            {cannotReviewSelf ? (
              <p className="page-note">
                You cannot review a report concerning your own account.
              </p>
            ) : null}
            <div className="field">
              <label className="field-label" htmlFor="report-review-note">
                Reviewer note
              </label>
              <textarea
                id="report-review-note"
                className="input"
                rows={3}
                maxLength={500}
                value={reviewNote}
                onChange={event => setReviewNote(event.target.value)}
                disabled={
                  busy ||
                  !canResolve ||
                  cannotReviewSelf ||
                  detail.status === "resolved" ||
                  detail.status === "dismissed"
                }
                placeholder="Add context for the moderation record."
              />
            </div>
            {detail.status !== "resolved" && detail.status !== "dismissed" ? (
              <div className="dialog-actions">
                <button
                  className="btn btn-secondary"
                  type="button"
                  disabled={busy || !canResolve || cannotReviewSelf}
                  onClick={() =>
                    void runAction({
                      type: "report.resolve",
                      id: detail.id,
                      value: "reviewing",
                      note: reviewNote.trim() || "Review started.",
                    }).catch(() => undefined)
                  }
                >
                  <Clock3 aria-hidden="true" size={16} />
                  Mark reviewing
                </button>
                <button
                  className="btn btn-secondary"
                  type="button"
                  disabled={busy || !canResolve || cannotReviewSelf}
                  onClick={() => setDecision("dismissed")}
                >
                  <X aria-hidden="true" size={16} />
                  Dismiss
                </button>
                <button
                  className="btn btn-primary"
                  type="button"
                  disabled={busy || !canResolve || cannotReviewSelf}
                  onClick={() => setDecision("resolved")}
                >
                  <Check aria-hidden="true" size={16} />
                  Resolve
                </button>
                <button
                  className="btn btn-danger"
                  type="button"
                  disabled={
                    busy ||
                    !canResolve ||
                    !canRemove ||
                    cannotReviewSelf ||
                    !currentPost ||
                    currentPost.status === "removed"
                  }
                  onClick={() => setDecision("remove")}
                >
                  <Trash2 aria-hidden="true" size={16} />
                  Remove and resolve
                </button>
              </div>
            ) : (
              <p className="page-note">
                This report is {detail.status}; its recorded decision remains
                available for audit.
              </p>
            )}
          </>
        ) : null}
      </DetailDialog>
      <ConfirmDialog
        open={Boolean(decision)}
        onOpenChange={open => !open && setDecision(null)}
        title={decisionCopy.title}
        description={decisionCopy.description}
        confirmLabel={decisionCopy.label}
        initialReason={reviewNote}
        danger={decisionCopy.danger}
        onConfirm={async note => {
          if (!detail || !decision) return;
          if (decision === "remove") {
            const latestPost = data.posts.find(
              post => post.id === detail.postId
            );
            if (!latestPost || latestPost.status === "removed")
              throw new Error("The current post cannot be removed.");
            await runAction({
              type: "post.status",
              id: latestPost.id,
              value: "removed",
              note,
            });
          }
          await runAction({
            type: "report.resolve",
            id: detail.id,
            value: decision === "dismissed" ? "dismissed" : "resolved",
            note,
          });
          setReviewNote(note);
        }}
      />
    </section>
  );
}

function LivePage({ data, search, can, runAction, busy, error }: PageProps) {
  const [query, setQuery] = React.useState("");
  const [standing, setStanding] = React.useState("all");
  const [page, setPage] = React.useState(1);
  const [confirmId, setConfirmId] = React.useState<string | null>(null);
  const reset = React.useCallback(() => {
    setQuery("");
    setStanding("all");
    setPage(1);
    setConfirmId(null);
  }, []);
  useIdentityReset(reset, data.actor.id, data.connection.mode);
  const filtered = React.useMemo(
    () =>
      data.streams.filter(
        stream =>
          (standing === "all" || stream.status === standing) &&
          matches(
            `${search} ${query}`,
            stream.title,
            stream.host,
            stream.circle,
            stream.status
          )
      ),
    [data.streams, query, search, standing]
  );
  const pageData = pageItems(filtered, page);
  const stream = data.streams.find(item => item.id === confirmId) ?? null;
  const canEnd = can("stream.end");
  React.useEffect(() => setPage(1), [query, search, standing]);

  return (
    <section className="panel operations-page">
      <PageHeader
        title="Live streams"
        description="Monitor broadcast status and end active broadcasts when necessary."
        data={data}
        count={filtered.length}
      />
      <WriteNotice data={data} canWrite={canEnd} />
      <ActionError error={error} />
      <div className="toolbar">
        <label className="filter-group">
          <span className="sr-only">Broadcast status</span>
          <select
            className="input"
            value={standing}
            onChange={event => setStanding(event.target.value)}
          >
            <option value="all">All broadcast states</option>
            {["live", "ended"].map(status => (
              <option key={status} value={status}>
                {titleCase(status)}
              </option>
            ))}
          </select>
        </label>
        <SearchField
          value={query}
          onChange={setQuery}
          label="Search live streams, hosts, and circles"
        />
        <span className="page-note">
          No playback is available in this console.
        </span>
      </div>
      {filtered.length ? (
        <>
          <div className="card-grid live-grid">
            {pageData.items.map(item => (
              <article className="content-card stream-card" key={item.id}>
                {item.image ? (
                  <div className="post-media">
                    <img src={item.image} alt="" />
                  </div>
                ) : (
                  <div className="post-placeholder">
                    <Radio aria-hidden="true" size={26} />
                  </div>
                )}
                <div className="content-card-body">
                  <div className="content-meta">
                    <Badge tone={toneForStatus(item.status)}>
                      {item.status === "live" ? (
                        <Radio aria-hidden="true" size={13} />
                      ) : null}
                      {titleCase(item.status)}
                    </Badge>
                    <span className="muted">
                      <UsersRound aria-hidden="true" size={14} />
                      {item.viewers.toLocaleString()} viewers
                    </span>
                  </div>
                  <h3>{item.title}</h3>
                  <p className="muted">
                    Hosted by {item.host} · {item.circle}
                  </p>
                  <p className="muted">
                    Started {formatDate(item.startedAt, true)}
                  </p>
                  <div className="card-actions">
                    {item.status === "live" ? (
                      <button
                        className="btn btn-danger"
                        type="button"
                        disabled={busy || !canEnd}
                        onClick={() => setConfirmId(item.id)}
                      >
                        <CircleOff aria-hidden="true" size={16} />
                        End broadcast
                      </button>
                    ) : (
                      <span className="page-note">
                        Broadcast ended. Playback is not provided.
                      </span>
                    )}
                  </div>
                </div>
              </article>
            ))}
          </div>
          <Pagination
            page={pageData.currentPage}
            totalPages={pageData.totalPages}
            count={filtered.length}
            onPageChange={setPage}
          />
        </>
      ) : (
        <EmptyState
          title="No live streams match"
          description="Try a different host, circle, or search phrase."
          action={
            <button className="btn btn-secondary" type="button" onClick={reset}>
              Clear filters
            </button>
          }
        />
      )}
      <ConfirmDialog
        open={Boolean(stream)}
        onOpenChange={open => !open && setConfirmId(null)}
        title="End broadcast"
        description={`End “${stream?.title ?? ""}” (ID ${stream?.id ?? ""}) for all viewers. Playback is not managed by this console.`}
        confirmLabel="End broadcast"
        danger
        onConfirm={async note => {
          if (stream)
            await runAction({ type: "stream.end", id: stream.id, note });
        }}
      />
    </section>
  );
}

type OperatorDraft = {
  name: string;
  email: string;
  openId: string;
  role: AdminOperator["role"];
  note: string;
};
const EMPTY_OPERATOR: OperatorDraft = {
  name: "",
  email: "",
  openId: "",
  role: "moderator",
  note: "",
};

function TeamPage({ data, search, can, runAction, busy, error }: PageProps) {
  const [query, setQuery] = React.useState("");
  const [role, setRole] = React.useState<"all" | AdminOperator["role"]>("all");
  const [draft, setDraft] = React.useState<OperatorDraft>(EMPTY_OPERATOR);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [formOpen, setFormOpen] = React.useState(false);
  const [formError, setFormError] = React.useState("");
  const [revokeId, setRevokeId] = React.useState<string | null>(null);
  const isLive = data.connection.mode === "live";
  const canReadLiveTeam =
    isLive && (data.actor.role === "owner" || data.actor.role === "admin");
  const controlQuery = React.useMemo(
    () => [search, query].filter(Boolean).join(" "),
    [query, search]
  );
  const teamControl = useControlPage<AdminOperator>({
    active: canReadLiveTeam,
    endpoint: "/api/admin/team",
    actor: data.actor,
    q: controlQuery,
    role,
    pageSize: PAGE_SIZE,
  });
  const reset = React.useCallback(() => {
    setQuery("");
    setRole("all");
    setDraft(EMPTY_OPERATOR);
    setEditingId(null);
    setFormOpen(false);
    setFormError("");
    setRevokeId(null);
  }, []);
  useIdentityReset(reset, data.actor.id, data.connection.mode);
  const filtered = React.useMemo(
    () =>
      data.team.filter(
        operator =>
          (role === "all" || operator.role === role) &&
          matches(
            controlQuery,
            operator.name,
            operator.email,
            operator.openId,
            operator.role,
            operator.status
          )
      ),
    [controlQuery, data.team, role]
  );
  const pageData = pageItems(filtered, teamControl.page);
  const rows = isLive
    ? canReadLiveTeam
      ? teamControl.items
      : []
    : pageData.items;
  const revokeOperator =
    rows.find(operator => operator.id === revokeId) ?? null;
  const canSave = can("operator.save");
  const canRevoke = can("operator.revoke");
  const loading = canReadLiveTeam && teamControl.state === "loading";
  const controlError = canReadLiveTeam ? teamControl.error : "";

  function openProvision(operator?: AdminOperator) {
    setEditingId(operator?.id ?? null);
    setDraft(
      operator
        ? {
            name: operator.name,
            email: operator.email,
            openId: operator.openId,
            role: operator.role,
            note: "",
          }
        : EMPTY_OPERATOR
    );
    setFormError("");
    setFormOpen(true);
  }
  function validateDraft() {
    if (draft.name.trim().length < 2 || draft.name.trim().length > 80)
      return "Enter a name between 2 and 80 characters.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.email.trim()))
      return "Enter a valid operator email address.";
    if (draft.openId.trim().length < 3 || draft.openId.trim().length > 64)
      return "Enter an OpenID between 3 and 64 characters.";
    if (draft.note.trim().length < 5 || draft.note.trim().length > 500)
      return "Enter an audit note between 5 and 500 characters.";
    return "";
  }
  async function submitOperator(event: React.FormEvent) {
    event.preventDefault();
    const validation = validateDraft();
    if (validation) {
      setFormError(validation);
      return;
    }
    try {
      await runAction({
        type: "operator.save",
        ...(editingId ? { id: editingId } : {}),
        value: {
          name: draft.name.trim(),
          email: draft.email.trim(),
          openId: draft.openId.trim(),
          role: draft.role,
        },
        note: draft.note.trim(),
      });
      if (isLive) teamControl.retry();
      setFormOpen(false);
    } catch {
      /* Error is surfaced in the shared page note. */
    }
  }

  return (
    <section className="panel operations-page">
      <PageHeader
        title="Admin team"
        description={
          isLive
            ? "Browse one server-paginated operator page at a time and manage platform-level permissions."
            : "Manage local demo operators and their platform-level permissions."
        }
        data={data}
        count={isLive ? undefined : filtered.length}
        actions={
          <>
            {canReadLiveTeam ? (
              <span className="summary-count">
                Page {teamControl.page} loaded
              </span>
            ) : null}
            <button
              className="btn btn-primary"
              type="button"
              disabled={busy || !canSave}
              onClick={() => openProvision()}
            >
              <UserPlus aria-hidden="true" size={16} />
              Provision operator
            </button>
          </>
        }
      />
      <WriteNotice data={data} canWrite={canSave || canRevoke} />
      <ActionError error={error} />
      <div className="permission-grid">
        {(Object.keys(ROLE_DESCRIPTIONS) as AdminOperator["role"][]).map(
          role => (
            <article className="permission-card" key={role}>
              <Badge
                tone={
                  role === "owner"
                    ? "coral"
                    : role === "admin"
                      ? "amber"
                      : role === "moderator"
                        ? "green"
                        : "neutral"
                }
              >
                {titleCase(role)}
              </Badge>
              <p>{ROLE_DESCRIPTIONS[role]}</p>
            </article>
          )
        )}
      </div>
      <div className="toolbar">
        <SearchField
          value={query}
          onChange={setQuery}
          label="Search operators by name, email, or OpenID"
        />
        <label className="filter-group">
          <span className="sr-only">Operator role</span>
          <select
            className="input"
            value={role}
            onChange={event =>
              setRole(event.target.value as "all" | AdminOperator["role"])
            }
          >
            <option value="all">All roles</option>
            {(Object.keys(ROLE_DESCRIPTIONS) as AdminOperator["role"][]).map(
              item => (
                <option key={item} value={item}>
                  {titleCase(item)}
                </option>
              )
            )}
          </select>
        </label>
      </div>
      {isLive && !canReadLiveTeam ? (
        <p className="page-note" role="status">
          The live operator directory is available only to owner and admin
          roles. No operator records were requested.
        </p>
      ) : null}
      {loading ? (
        <p className="page-note" role="status">
          Loading the requested operator page…
        </p>
      ) : null}
      {controlError ? (
        <div className="page-note page-note-error" role="alert">
          <p>{controlError}</p>
          <button
            className="btn btn-secondary"
            type="button"
            onClick={teamControl.retry}
          >
            Retry operator page
          </button>
        </div>
      ) : null}
      {rows.length ? (
        <>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Operator</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th>Last active</th>
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map(operator => {
                  const protectedOperator =
                    operator.role === "owner" ||
                    (Boolean(data.actor.openId) &&
                      operator.openId === data.actor.openId);
                  return (
                    <tr key={operator.id}>
                      <td>
                        <span className="person">
                          <Avatar name={operator.name} size="small" />
                          <span>
                            <strong>{operator.name}</strong>
                            <small>
                              {operator.email} · {operator.openId}
                            </small>
                          </span>
                        </span>
                      </td>
                      <td>
                        <Badge
                          tone={
                            operator.role === "owner"
                              ? "coral"
                              : operator.role === "admin"
                                ? "amber"
                                : operator.role === "moderator"
                                  ? "green"
                                  : "neutral"
                          }
                        >
                          {titleCase(operator.role)}
                        </Badge>
                      </td>
                      <td>
                        <Badge tone={toneForStatus(operator.status)}>
                          {titleCase(operator.status)}
                        </Badge>
                      </td>
                      <td>{formatDate(operator.lastActiveAt, true)}</td>
                      <td className="action-cell">
                        <button
                          className="btn btn-ghost"
                          type="button"
                          disabled={busy || !canSave || protectedOperator}
                          onClick={() => openProvision(operator)}
                        >
                          <UserRoundCog aria-hidden="true" size={16} />
                          Edit
                        </button>
                        <button
                          className="btn btn-danger"
                          type="button"
                          disabled={
                            busy ||
                            !canRevoke ||
                            protectedOperator ||
                            operator.status === "revoked"
                          }
                          onClick={() => setRevokeId(operator.id)}
                        >
                          <Trash2 aria-hidden="true" size={16} />
                          Revoke
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {isLive ? (
            <ServerPagination
              page={teamControl.page}
              hasNext={teamControl.hasNext}
              loading={loading}
              onPageChange={teamControl.setPage}
            />
          ) : (
            <Pagination
              page={pageData.currentPage}
              totalPages={pageData.totalPages}
              count={filtered.length}
              onPageChange={teamControl.setPage}
            />
          )}
        </>
      ) : !loading && !controlError && (!isLive || canReadLiveTeam) ? (
        <EmptyState
          title="No operators match"
          description={
            isLive
              ? "No operators were returned for this server-paginated search."
              : "Try another name, email address, OpenID, or role."
          }
        />
      ) : null}
      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="drawer drawer-content">
          <DialogHeader>
            <DialogTitle>
              {editingId ? "Update operator" : "Provision operator"}
            </DialogTitle>
            <DialogDescription>
              Assign a platform role to an authenticated operator. This does not
              send an invitation.
            </DialogDescription>
          </DialogHeader>
          <ActionError error={error} />
          <form className="form-grid" onSubmit={submitOperator}>
            <label className="field">
              <span className="field-label">Name</span>
              <input
                className="input"
                value={draft.name}
                maxLength={80}
                onChange={event =>
                  setDraft({ ...draft, name: event.target.value })
                }
                required
              />
            </label>
            <label className="field">
              <span className="field-label">Email</span>
              <input
                className="input"
                type="email"
                value={draft.email}
                maxLength={254}
                onChange={event =>
                  setDraft({ ...draft, email: event.target.value })
                }
                required
              />
            </label>
            <label className="field">
              <span className="field-label">OpenID</span>
              <input
                className="input"
                value={draft.openId}
                minLength={3}
                maxLength={64}
                onChange={event =>
                  setDraft({ ...draft, openId: event.target.value })
                }
                required
              />
            </label>
            <label className="field">
              <span className="field-label">Platform role</span>
              <select
                className="input"
                value={draft.role}
                onChange={event =>
                  setDraft({
                    ...draft,
                    role: event.target.value as AdminOperator["role"],
                  })
                }
              >
                {(Object.keys(ROLE_DESCRIPTIONS) as AdminOperator["role"][])
                  .filter(role => role !== "owner")
                  .map(role => (
                    <option value={role} key={role}>
                      {titleCase(role)}
                    </option>
                  ))}
              </select>
              <small className="muted">{ROLE_DESCRIPTIONS[draft.role]}</small>
            </label>
            <label className="field field-wide">
              <span className="field-label">Audit note</span>
              <textarea
                className="input"
                rows={3}
                value={draft.note}
                minLength={5}
                maxLength={500}
                onChange={event =>
                  setDraft({ ...draft, note: event.target.value })
                }
                required
                placeholder="Why this operator access is required."
              />
            </label>
            {formError ? (
              <p className="field-error" role="alert">
                {formError}
              </p>
            ) : null}
            <DialogFooter>
              <DialogClose asChild>
                <button
                  className="btn btn-secondary"
                  type="button"
                  disabled={busy}
                >
                  Cancel
                </button>
              </DialogClose>
              <button
                className="btn btn-primary"
                type="submit"
                disabled={busy || !canSave}
              >
                <Save aria-hidden="true" size={16} />
                {editingId ? "Save operator" : "Provision operator"}
              </button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <SessionControls
        key={`${data.connection.mode}:${data.actor.operatorId ?? data.actor.id}:${data.actor.role}`}
        data={data}
        team
      />
      <ConfirmDialog
        open={Boolean(revokeOperator)}
        onOpenChange={open => !open && setRevokeId(null)}
        title="Revoke operator access"
        description="The operator will lose administrative access. Owner accounts and your own account are protected."
        confirmLabel="Revoke access"
        danger
        onConfirm={async note => {
          if (revokeOperator) {
            await runAction({
              type: "operator.revoke",
              id: revokeOperator.id,
              note,
            });
            if (isLive) teamControl.retry();
          }
        }}
      />
    </section>
  );
}

function AuditPage({ data, search }: Pick<PageProps, "data" | "search">) {
  const [query, setQuery] = React.useState("");
  const [role, setRole] = React.useState<"all" | AdminOperator["role"]>("all");
  const isLive = data.connection.mode === "live";
  const rawAuditRestricted = isLive && data.actor.role === "analyst";
  const canReadLiveAudit = isLive && !rawAuditRestricted;
  const controlQuery = React.useMemo(
    () => [search, query].filter(Boolean).join(" "),
    [query, search]
  );
  const auditControl = useControlPage<{
    id: string;
    actor: string;
    actorRole: AdminOperator["role"];
    action: string;
    target: string;
    targetId: string;
    note: string;
    createdAt: string;
  }>({
    active: canReadLiveAudit,
    endpoint: "/api/admin/audit",
    actor: data.actor,
    q: controlQuery,
    role,
    pageSize: PAGE_SIZE,
  });
  const reset = React.useCallback(() => {
    setQuery("");
    setRole("all");
  }, []);
  useIdentityReset(reset, data.actor.id, data.connection.mode);
  const filtered = React.useMemo(
    () =>
      data.audit.filter(
        entry =>
          (role === "all" || entry.actorRole === role) &&
          matches(
            controlQuery,
            entry.actor,
            entry.action,
            entry.target,
            entry.targetId,
            entry.note,
            entry.actorRole
          )
      ),
    [controlQuery, data.audit, role]
  );
  const pageData = pageItems(filtered, auditControl.page);
  const rows = isLive
    ? canReadLiveAudit
      ? auditControl.items
      : []
    : pageData.items;
  const loading = canReadLiveAudit && auditControl.state === "loading";
  const controlError = canReadLiveAudit ? auditControl.error : "";
  const exportRows = rows.map(entry => ({
    timestamp: formatDate(entry.createdAt, true),
    actor: entry.actor,
    role: entry.actorRole,
    action: entry.action,
    target: entry.target,
    targetId: entry.targetId,
    note: entry.note,
  }));
  return (
    <section className="panel operations-page">
      <PageHeader
        title="Audit log"
        description={
          rawAuditRestricted
            ? "Aggregate operational counts remain available elsewhere; raw audit entries are restricted for analyst roles."
            : isLive
              ? "Read-only administrative records loaded one server-paginated page at a time; this is not a full-history export."
              : "Read-only administrative records from the local demo workspace."
        }
        data={data}
        count={isLive ? undefined : filtered.length}
        actions={
          rawAuditRestricted ? null : (
            <>
              {canReadLiveAudit ? (
                <span className="summary-count">
                  Page {auditControl.page} loaded
                </span>
              ) : null}
              <LoadedPageCsvButton
                filename={`circles-admin-audit-page-${isLive ? auditControl.page : pageData.currentPage}-loaded-only.csv`}
                rows={exportRows}
              />
            </>
          )
        }
      />
      <details className="audit-export-disclosure">
        <summary>Export audit review period</summary>
        <AuditExportPanel data={data} />
      </details>
      {!rawAuditRestricted ? (
        <div className="toolbar">
          <SearchField
            value={query}
            onChange={setQuery}
            label="Search audit actor, action, target, or note"
          />
          <label className="filter-group">
            <span className="sr-only">Actor role</span>
            <select
              className="input"
              value={role}
              onChange={event => setRole(event.target.value as typeof role)}
            >
              <option value="all">All roles</option>
              {(Object.keys(ROLE_DESCRIPTIONS) as AdminOperator["role"][]).map(
                item => (
                  <option key={item} value={item}>
                    {titleCase(item)}
                  </option>
                )
              )}
            </select>
          </label>
        </div>
      ) : null}
      {rawAuditRestricted ? (
        <p className="page-note" role="status">
          Raw audit entries can identify operators and targets, so they are not
          available to analyst roles. Use the analytics workspace for aggregate
          retained-record counts; no raw audit page was requested.
        </p>
      ) : null}
      {loading ? (
        <p className="page-note" role="status">
          Loading the requested audit page…
        </p>
      ) : null}
      {controlError ? (
        <div className="page-note page-note-error" role="alert">
          <p>{controlError}</p>
          <button
            className="btn btn-secondary"
            type="button"
            onClick={auditControl.retry}
          >
            Retry audit page
          </button>
        </div>
      ) : null}
      {rows.length ? (
        <>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Actor</th>
                  <th>Action</th>
                  <th>Target</th>
                  <th>Note</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(entry => (
                  <tr key={entry.id}>
                    <td>{formatDate(entry.createdAt, true)}</td>
                    <td>
                      <strong>{entry.actor}</strong>
                      <small>{titleCase(entry.actorRole)}</small>
                    </td>
                    <td>{entry.action}</td>
                    <td>
                      <strong>{entry.target}</strong>
                      <small>{entry.targetId}</small>
                    </td>
                    <td className="table-note">{entry.note || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {isLive ? (
            <ServerPagination
              page={auditControl.page}
              hasNext={auditControl.hasNext}
              loading={loading}
              onPageChange={auditControl.setPage}
            />
          ) : (
            <Pagination
              page={pageData.currentPage}
              totalPages={pageData.totalPages}
              count={filtered.length}
              onPageChange={auditControl.setPage}
            />
          )}
        </>
      ) : !loading && !controlError && (!isLive || canReadLiveAudit) ? (
        <EmptyState
          title="No audit entries match"
          description={
            isLive
              ? "No audit records were returned for this server-paginated search."
              : "Try another role or broaden the search terms."
          }
        />
      ) : null}
    </section>
  );
}

function SettingsPage({
  data,
  can,
  runAction,
  busy,
  error,
}: Omit<PageProps, "search">) {
  const settings = useSettingsDraft(data.settings);
  const { draft, baseline, dirty, conflict, formError, saved } = settings;
  const [submitting, setSubmitting] = React.useState(false);
  const lease = useOperationLease();
  const isLive = data.connection.mode === "live";
  const liveFeatureControlsLocked = isLive;
  const frozen = busy || submitting;
  React.useEffect(() => {
    if (!dirty) return;
    const unload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    const leave = (event: MouseEvent) => {
      const link =
        event.target instanceof Element
          ? event.target.closest("a[href]")
          : null;
      if (
        !link ||
        event.defaultPrevented ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const destination = new URL(
        link.getAttribute("href")!,
        window.location.href
      );
      if (destination.pathname === window.location.pathname) return;
      if (!window.confirm("Discard unsaved settings changes?")) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", unload);
    document.addEventListener("click", leave, true);
    return () => {
      window.removeEventListener("beforeunload", unload);
      document.removeEventListener("click", leave, true);
    };
  }, [dirty]);
  const canSave = can("settings.update");
  function update<K extends keyof PlatformSettings>(
    key: K,
    value: PlatformSettings[K]
  ) {
    if (
      !canSave ||
      frozen ||
      lease.isPending() ||
      !lease.isMounted() ||
      key === "reportThreshold" ||
      (liveFeatureControlsLocked &&
        [
          "registrationsOpen",
          "circleCreationEnabled",
          "liveStreamingEnabled",
          "maintenanceMode",
          "maxUploadMb",
        ].includes(key))
    )
      return;
    settings.update(key, value);
  }
  function validate() {
    if (!draft.appName.trim()) return "Enter an application name.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.supportEmail.trim()))
      return "Enter a valid support email address.";
    if (
      !Number.isInteger(draft.maxUploadMb) ||
      draft.maxUploadMb < 1 ||
      draft.maxUploadMb > 20
    )
      return "Maximum upload size must be between 1 and 20 MB.";
    return "";
  }
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (
      !lease.isMounted() ||
      lease.isPending() ||
      frozen ||
      !canSave ||
      !dirty ||
      conflict
    )
      return;
    const validation = validate();
    if (validation) {
      settings.setFormError(validation);
      return;
    }
    const operation = lease.begin();
    setSubmitting(true);
    try {
      const value: PlatformSettings = {
        ...draft,
        appName: draft.appName.trim(),
        supportEmail: draft.supportEmail.trim(),
        description: draft.description.trim(),
        reportThreshold: baseline.reportThreshold,
      };
      if (liveFeatureControlsLocked) {
        value.registrationsOpen = baseline.registrationsOpen;
        value.circleCreationEnabled = baseline.circleCreationEnabled;
        value.liveStreamingEnabled = baseline.liveStreamingEnabled;
        value.maintenanceMode = baseline.maintenanceMode;
        value.maxUploadMb = baseline.maxUploadMb;
      }
      const confirmed = await runAction({
        type: "settings.update",
        value,
        expectedSettings: { ...baseline },
        note: "Platform configuration updated.",
      });
      if (operation.current())
        settings.confirm(confirmed ? confirmed.settings : value);
    } catch {
      /* shared action error is visible above the form */
    } finally {
      if (operation.current()) {
        operation.finish();
        setSubmitting(false);
      }
    }
  }
  return (
    <section className="panel operations-page">
      <PageHeader
        title="Settings"
        description="Configure platform-wide operational preferences."
        data={data}
      />
      <WriteNotice data={data} canWrite={canSave} />
      <ActionError error={error} />
      {isLive ? (
        <p className="page-note">
          Branding fields remain available when this connection permits settings
          writes. Feature controls are locked in live mode until an approved app
          reader is deployed.
        </p>
      ) : (
        <p className="page-note">
          Demo changes are written to the demo workspace only.
        </p>
      )}
      {conflict ? (
        <p className="page-note page-note-error" role="alert">
          Settings changed on the server while you were editing. Your changes
          have been kept. Reset changes to discard them and adopt the latest
          settings before saving.
        </p>
      ) : null}
      <form className="settings-form" onSubmit={submit}>
        <div className="form-grid">
          <label className="field">
            <span className="field-label">Application name</span>
            <input
              className="input"
              readOnly={!canSave}
              disabled={frozen}
              value={draft.appName}
              maxLength={100}
              onChange={event => update("appName", event.target.value)}
              required
            />
          </label>
          <label className="field">
            <span className="field-label">Support email</span>
            <span className="input-with-icon">
              <Mail aria-hidden="true" size={16} />
              <input
                className="input"
                type="email"
                readOnly={!canSave}
                disabled={frozen}
                value={draft.supportEmail}
                maxLength={254}
                onChange={event => update("supportEmail", event.target.value)}
                required
              />
            </span>
          </label>
          <label className="field field-wide">
            <span className="field-label">Platform description</span>
            <textarea
              className="input"
              rows={3}
              readOnly={!canSave}
              disabled={frozen}
              value={draft.description}
              maxLength={500}
              onChange={event => update("description", event.target.value)}
            />
          </label>
          <label className="field">
            <span className="field-label">Maximum upload size</span>
            <span className="input-suffix">
              <input
                className="input"
                type="number"
                min={1}
                max={20}
                value={draft.maxUploadMb}
                disabled={frozen || liveFeatureControlsLocked || !canSave}
                onChange={event =>
                  update("maxUploadMb", Number(event.target.value))
                }
              />
              <span>MB</span>
            </span>
            <small className="muted">
              {liveFeatureControlsLocked
                ? "Locked in live mode until an approved app reader is deployed."
                : "Allowed range: 1–20 MB."}
            </small>
          </label>
          <label className="field">
            <span className="field-label">Report threshold</span>
            <input
              className="input"
              type="number"
              min={1}
              max={100}
              value={draft.reportThreshold}
              disabled
            />
            <small className="muted">
              Report threshold is not implemented in this console and cannot be
              changed.
            </small>
          </label>
        </div>
        <div className="divider" />
        <div className="toggle-list">
          <label className="switch-field">
            <span>
              <strong>Open registrations</strong>
              <small>Allow new members to create accounts.</small>
            </span>
            <input
              type="checkbox"
              checked={draft.registrationsOpen}
              disabled={frozen || liveFeatureControlsLocked || !canSave}
              onChange={event =>
                update("registrationsOpen", event.target.checked)
              }
            />
            <span aria-hidden="true" />
          </label>
          <label className="switch-field">
            <span>
              <strong>Circle creation</strong>
              <small>Allow members to create new circles.</small>
            </span>
            <input
              type="checkbox"
              checked={draft.circleCreationEnabled}
              disabled={frozen || liveFeatureControlsLocked || !canSave}
              onChange={event =>
                update("circleCreationEnabled", event.target.checked)
              }
            />
            <span aria-hidden="true" />
          </label>
          <label className="switch-field">
            <span>
              <strong>Live streaming</strong>
              <small>Allow eligible members to start broadcasts.</small>
            </span>
            <input
              type="checkbox"
              checked={draft.liveStreamingEnabled}
              disabled={frozen || liveFeatureControlsLocked || !canSave}
              onChange={event =>
                update("liveStreamingEnabled", event.target.checked)
              }
            />
            <span aria-hidden="true" />
          </label>
          <label className="switch-field">
            <span>
              <strong>Maintenance mode</strong>
              <small>Display maintenance handling in integrated clients.</small>
            </span>
            <input
              type="checkbox"
              checked={draft.maintenanceMode}
              disabled={frozen || liveFeatureControlsLocked || !canSave}
              onChange={event =>
                update("maintenanceMode", event.target.checked)
              }
            />
            <span aria-hidden="true" />
          </label>
        </div>
        {formError ? (
          <p className="field-error" role="alert">
            {formError}
          </p>
        ) : null}
        {saved ? (
          <p className="page-note" role="status">
            Settings saved. The current connection remains the source of truth.
          </p>
        ) : null}
        <div className="dialog-actions">
          {dirty && <span role="status">Unsaved changes</span>}
          <button
            type="button"
            className="btn btn-secondary"
            disabled={(!dirty && !conflict) || frozen}
            onClick={() => {
              if (lease.isMounted() && !lease.isPending() && !frozen)
                settings.reset();
            }}
          >
            Reset changes
          </button>
          <button
            className="btn btn-primary"
            type="submit"
            disabled={frozen || !canSave || !dirty || conflict}
          >
            <Save aria-hidden="true" size={16} />
            Save settings
          </button>
        </div>
      </form>
    </section>
  );
}

type PageProps = {
  data: AdminSnapshot;
  search: string;
  can: CanPerform;
  runAction: ActionRunner;
  busy: boolean;
  error: string;
};

/**
 * Operational admin workspaces. All mutation actions are delegated to the parent data provider;
 * this component only maintains ephemeral view filters, dialogs, and controlled form drafts.
 */
export default function Operations(props: OperationsProps) {
  return <OperationsWorkspace key={workspaceIdentity(props.data)} {...props} />;
}

function OperationsWorkspace({
  page,
  data,
  onAction,
  search,
}: OperationsProps) {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const lease = useOperationLease();
  const identity = workspaceIdentity(data);
  const can = React.useCallback<CanPerform>(
    type =>
      data.connection.writesReady &&
      canAct(data.actor.role, type) &&
      (data.connection.mode === "demo" ||
        ![
          "user.status",
          "user.verify",
          "circle.status",
          "post.status",
          "report.resolve",
          "stream.end",
        ].includes(type)),
    [data.actor.role, data.connection.writesReady, data.connection.mode]
  );
  const runAction = React.useCallback<ActionRunner>(
    async action => {
      if (!lease.isMounted())
        throw new Error(
          "This operation was canceled because the workspace changed."
        );
      if (lease.isPending())
        throw new Error("An administrator operation is already in progress.");
      if (!can(action.type)) {
        const message =
          "This action is no longer available for the current connection or administrator role.";
        setError(message);
        throw new Error(message);
      }
      const operation = lease.begin();
      setBusy(true);
      setError("");
      try {
        const confirmed = await onAction(action);
        if (
          !operation.current() ||
          (confirmed && workspaceIdentity(confirmed) !== identity)
        )
          throw new Error(
            "This operation was canceled because the workspace changed."
          );
        return confirmed;
      } catch (cause) {
        const message =
          cause instanceof Error
            ? cause.message
            : "The operation could not be completed. Please try again.";
        if (operation.current()) setError(message);
        throw cause;
      } finally {
        if (operation.current()) {
          operation.finish();
          setBusy(false);
        }
      }
    },
    [can, identity, lease, onAction]
  );
  const common = { data, search, can, runAction, busy, error };
  if (isPrivateLiveSourceSnapshot(data) && LIVE_SOURCE_SNAPSHOT_PAGES.has(page))
    return <SourceWorkspaceNotice data={data} page={page} />;
  switch (page) {
    case "users":
      return <UsersPage {...common} />;
    case "circles":
      return <CirclesPage {...common} />;
    case "content":
      return <ContentPage {...common} />;
    case "reports":
      return <ReportsPage {...common} />;
    case "live":
      return <LivePage {...common} />;
    case "team":
      return <TeamPage {...common} />;
    case "audit":
      return <AuditPage data={data} search={search} />;
    case "settings":
      return (
        <SettingsPage
          data={data}
          can={can}
          runAction={runAction}
          busy={busy}
          error={error}
        />
      );
    default:
      return (
        <section className="panel operations-page">
          <EmptyState
            title="This workspace is not managed here"
            description="Use the overview or analytics workspace from the administration navigation."
          />
        </section>
      );
  }
}
