import {
  ASSIGNMENT_FILTERS,
  ASSIGNMENT_FILTER_LABELS,
  matchesAssignment,
  reportContextForDetail,
  reportSlaState,
  REPORT_SORTS,
  REPORT_SORT_LABELS,
  sortReports,
  type AssignmentFilter,
  type ReportSort,
} from "./report-sort";
import * as React from "react";
import {
  Check,
  Clock3,
  Eye,
  FileText,
  RefreshCcw,
  Trash2,
  X,
} from "lucide-react";
import type { AdminReport } from "@shared/admin";
import { Avatar, Badge, ConfirmDialog, EmptyState } from "@/admin/ui";
import {
  ActionError,
  DetailDialog,
  PageHeader,
  PageProps,
  Pagination,
  SearchField,
  StatusFilter,
  StatusTabs,
  WriteNotice,
  formatDate,
  matches,
  pageItems,
  titleCase,
  toneForPriority,
  toneForStatus,
  useIdentityReset,
  recordParam,
  useResetPageOnChange,
  useCloseStaleDetail,
} from "./shared";
import { api } from "@/admin/useAdmin";
import { toast } from "sonner";
import { RecordHistory } from "@/admin/RecordHistory";
import { runDemoBulk } from "@/admin/demo-bulk";
import {
  RemovalHoldNote,
  describeRemovalHold,
  removalHoldNotice,
} from "./removal-hold";
import {
  REPORT_HOTKEY_HELP,
  nextFocusedIndex,
  reportHotkeyFor,
} from "./reports-hotkeys";

export function ReportsPage({
  data,
  search,
  can,
  runAction,
  busy,
  error,
  refresh,
}: PageProps) {
  const [query, setQuery] = React.useState("");
  const [status, setStatus] =
    React.useState<StatusFilter<AdminReport["status"]>>("all");
  const [sort, setSort] = React.useState<ReportSort>("priority");
  const [assignment, setAssignment] = React.useState<AssignmentFilter>("all");
  const [priority, setPriority] = React.useState<
    "all" | AdminReport["priority"]
  >("all");
  const [page, setPage] = React.useState(1);
  const [detailId, setDetailId] = React.useState<string | null>(recordParam);
  const [reviewNote, setReviewNote] = React.useState("");
  // Bulk selection is limited to rows the operator can act on and to reversible
  // decisions; the bar names what was skipped so nobody believes all rows moved.
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = React.useState(false);
  const [focusedIndex, setFocusedIndex] = React.useState(-1);
  const [showHotkeys, setShowHotkeys] = React.useState(false);
  const [bulkOutcome, setBulkOutcome] = React.useState<{
    applied: number;
    skipped: number;
    failed: number;
    detail: string;
  } | null>(null);
  const bulkEligible = (report: AdminReport) =>
    can("report.resolve") &&
    report.subjectUserId !== data.actor.id &&
    (report.status === "open" || report.status === "reviewing");
  const toggleSelected = (id: string) =>
    setSelected(previous => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  async function runBulk(value: "dismissed" | "resolved" | "reviewing") {
    if (selected.size === 0 || bulkBusy || busy || !can("report.resolve"))
      return;
    setBulkBusy(true);
    setBulkOutcome(null);
    try {
      const outcome =
        data.connection.mode === "demo"
          ? await runDemoBulk(
              [...selected],
              id => {
                const report = data.reports.find(row => row.id === id);
                if (!report || !bulkEligible(report))
                  return "This sample report is no longer eligible for review.";
                if (report.status === value)
                  return "This sample report already has that status.";
                return {
                  type: "report.resolve",
                  id,
                  value,
                  note:
                    reviewNote.trim() ||
                    (value === "reviewing"
                      ? "Returned to review in the demo workspace."
                      : "Dismissed in the demo workspace."),
                };
              },
              runAction
            )
          : await api<{
              applied: number;
              skipped: number;
              failed: number;
              results: { id: string; status: string; reason?: string }[];
            }>("/api/admin/bulk/reports", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "x-circles-admin": "1",
              },
              body: JSON.stringify({
                ids: [...selected],
                value,
                note: reviewNote.trim() || undefined,
                batchId: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
              }),
            });
      const firstSkip = outcome.results.find(
        row => row.status !== "applied" && row.reason
      );
      setBulkOutcome({
        applied: outcome.applied,
        skipped: outcome.skipped,
        failed: outcome.failed,
        detail: firstSkip?.reason ?? "",
      });
      const completed = new Set(
        outcome.results
          .filter(row => row.status !== "failed")
          .map(row => row.id)
      );
      setSelected(
        previous => new Set([...previous].filter(id => !completed.has(id)))
      );
      // A committed write can still be followed by a failed reload; the
      // outcome line reports the write, which is already durable.
      if (data.connection.mode === "live") await refresh();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "The bulk action failed."
      );
    } finally {
      setBulkBusy(false);
    }
  }
  /**
   * One keystroke handler for the queue. Every branch delegates to the same
   * state the buttons drive, so a shortcut can never bypass a permission check
   * or open a path a click could not.
   */
  function onQueueKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    const intent = reportHotkeyFor(event);
    if (!intent) return;
    const rows = pageData.items;
    if (intent.kind === "help") {
      event.preventDefault();
      setShowHotkeys(current => !current);
      return;
    }
    if (intent.kind === "escape") {
      event.preventDefault();
      setFocusedIndex(-1);
      return;
    }
    if (intent.kind === "focus") {
      event.preventDefault();
      setFocusedIndex(current =>
        nextFocusedIndex(current, intent.delta, rows.length)
      );
      return;
    }
    const focused = focusedIndex >= 0 ? rows[focusedIndex] : undefined;
    if (!focused) return;
    if (intent.kind === "open") {
      event.preventDefault();
      setDetailId(focused.id);
      return;
    }
    if (intent.kind === "select") {
      event.preventDefault();
      if (bulkEligible(focused)) toggleSelected(focused.id);
      return;
    }
    // A decision still goes through the confirmation dialog: the shortcut opens
    // it, it does not apply the change.
    event.preventDefault();
    if (!canActOn(focused)) return;
    setDetailId(focused.id);
    setDecision(intent.decision);
  }

  const [restoreOpen, setRestoreOpen] = React.useState(false);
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
    setRestoreOpen(false);
    setSelected(new Set());
    setBulkBusy(false);
    setBulkOutcome(null);
  }, []);
  useIdentityReset(reset, data.actor.id, data.connection.mode);

  const filtered = React.useMemo(
    () =>
      data.reports.filter(
        report =>
          (status === "all" || report.status === status) &&
          (priority === "all" || report.priority === priority) &&
          matchesAssignment(report, assignment, data.actor.name) &&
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
    [assignment, data.actor.name, data.reports, priority, query, search, status]
  );
  const sorted = React.useMemo(
    () => sortReports(filtered, sort),
    [filtered, sort]
  );
  const pageData = pageItems(sorted, page);
  const detail = data.reports.find(report => report.id === detailId) ?? null;
  const detailSla = detail ? reportSlaState(detail, Date.now()) : null;
  const detailContext = React.useMemo(
    () => (detail ? reportContextForDetail(detail, data.reports) : null),
    [data.reports, detail]
  );
  const currentPost = detail
    ? (data.posts.find(post => post.id === detail.postId) ?? null)
    : null;
  const currentHold = currentPost ? describeRemovalHold(currentPost) : null;
  const cannotReviewSelf = detail?.subjectUserId === data.actor.id;
  const canResolve = can("report.resolve");
  const canRemove = can("post.status");
  /** Mirrors the enabled-state of the decision buttons for a given row. */
  const canActOn = (report: AdminReport) =>
    canResolve &&
    report.status !== "resolved" &&
    report.status !== "dismissed" &&
    report.subjectUserId !== data.actor.id;
  useResetPageOnChange(setPage, [query, search, status, priority]);
  useCloseStaleDetail(detailId, detail, setDetailId);
  React.useEffect(() => {
    if (detail) setReviewNote(detail.note || "");
  }, [detailId]);

  const decisionCopy =
    decision === "remove"
      ? {
          title: "Remove content and resolve report",
          description: `The current post will be removed first, then this report will be recorded as resolved. ${removalHoldNotice()}`,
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
        <label className="filter-group">
          <span className="sr-only">Assignment</span>
          <select
            className="input"
            value={assignment}
            onChange={event =>
              setAssignment(event.target.value as AssignmentFilter)
            }
          >
            {ASSIGNMENT_FILTERS.map(option => (
              <option key={option} value={option}>
                {ASSIGNMENT_FILTER_LABELS[option]}
              </option>
            ))}
          </select>
        </label>
        <label className="filter-group">
          <span className="sr-only">Sort reports</span>
          <select
            className="input"
            value={sort}
            onChange={event => setSort(event.target.value as ReportSort)}
          >
            {REPORT_SORTS.map(option => (
              <option key={option} value={option}>
                {REPORT_SORT_LABELS[option]}
              </option>
            ))}
          </select>
        </label>
      </div>
      {filtered.length ? (
        <>
          {selected.size > 0 ? (
            <div
              className="bulk-bar"
              role="region"
              aria-label="Bulk report actions"
            >
              <strong>{selected.size} selected</strong>
              <span className="muted">
                Only reversible decisions are offered here. Removing content
                stays one report at a time.
              </span>
              <button
                className="btn btn-secondary"
                type="button"
                disabled={bulkBusy || busy || !canResolve}
                onClick={() => void runBulk("dismissed")}
              >
                Dismiss selected
              </button>
              <button
                className="btn btn-secondary"
                type="button"
                disabled={bulkBusy || busy || !canResolve}
                onClick={() => void runBulk("reviewing")}
              >
                Return to review
              </button>
              <button
                className="btn btn-ghost"
                type="button"
                disabled={bulkBusy}
                onClick={() => setSelected(new Set())}
              >
                Clear
              </button>
            </div>
          ) : null}
          {bulkOutcome ? (
            <p className="page-note" role="status">
              {bulkOutcome.applied} report
              {bulkOutcome.applied === 1 ? "" : "s"} updated
              {bulkOutcome.skipped ? `, ${bulkOutcome.skipped} skipped` : ""}
              {bulkOutcome.failed ? `, ${bulkOutcome.failed} failed` : ""}.
              {(bulkOutcome.skipped || bulkOutcome.failed) && bulkOutcome.detail
                ? ` First issue: ${bulkOutcome.detail}`
                : ""}
            </p>
          ) : null}
          <div className="hotkey-hint-row">
            <button
              className="btn btn-ghost"
              type="button"
              aria-expanded={showHotkeys}
              onClick={() => setShowHotkeys(current => !current)}
            >
              <kbd>?</kbd> Keyboard shortcuts
            </button>
            {showHotkeys ? (
              <ul className="hotkey-hint-list">
                {REPORT_HOTKEY_HELP.map(item => (
                  <li key={item.keys}>
                    <kbd>{item.keys}</kbd> {item.action}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
          <div
            className="table-wrap"
            tabIndex={0}
            role="group"
            aria-label="Reports queue. Press ? for keyboard shortcuts."
            onKeyDown={onQueueKeyDown}
          >
            <table className="data-table responsive-table">
              <thead>
                <tr>
                  <th>
                    <span className="sr-only">Select</span>
                  </th>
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
                {pageData.items.map((report, index) => (
                  <tr
                    key={report.id}
                    className={
                      [
                        // The keyboard cursor must be visible: hotkey triage
                        // without a highlighted row is triage blind.
                        index === focusedIndex ? "row-focused" : undefined,
                        selected.has(report.id) ? "row-selected" : undefined,
                      ]
                        .filter(Boolean)
                        .join(" ") || undefined
                    }
                  >
                    <td className="select-cell">
                      <input
                        type="checkbox"
                        aria-label={`Select report ${report.id}`}
                        checked={selected.has(report.id)}
                        disabled={!bulkEligible(report)}
                        onChange={() => toggleSelected(report.id)}
                      />
                    </td>
                    <td className="primary-cell">
                      <button
                        className="report-link"
                        type="button"
                        onClick={() => setDetailId(report.id)}
                      >
                        <strong>{report.subject}</strong>
                        <small>{report.reason}</small>
                      </button>
                    </td>
                    <td data-label="Priority">
                      <Badge tone={toneForPriority(report.priority)}>
                        {titleCase(report.priority)}
                      </Badge>
                    </td>
                    <td data-label="Status">
                      <Badge tone={toneForStatus(report.status)}>
                        {titleCase(report.status)}
                      </Badge>
                    </td>
                    <td data-label="Reports">{report.count}</td>
                    <td data-label="Submitted">
                      {formatDate(report.createdAt, true)}
                    </td>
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
              {detailSla && detailSla.label ? (
                <Badge
                  tone={detailSla.state === "breached-sla" ? "coral" : "amber"}
                >
                  {detailSla.label}
                </Badge>
              ) : null}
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
            {detailContext &&
            (detailContext.samePostReports.length > 0 ||
              detailContext.sameSubjectReports.length > 0) ? (
              <div
                className="field"
                role="region"
                aria-label="Related case context"
              >
                <span className="field-label">Related case context</span>
                <p className="muted">
                  {detailContext.samePostReports.length} other report
                  {detailContext.samePostReports.length === 1 ? "" : "s"} on
                  this post ({detailContext.openOnPost} open) ·{" "}
                  {detailContext.sameSubjectReports.length} other report
                  {detailContext.sameSubjectReports.length === 1
                    ? ""
                    : "s"} on {detail.subject} (
                  {detailContext.priorResolvedOnSubject} resolved).
                </p>
              </div>
            ) : null}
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
                    {currentHold?.state === "purged"
                      ? "Content permanently deleted. The moderation record remains."
                      : currentPost.text || "No text provided with this post."}
                  </p>
                  <Badge
                    tone={
                      currentHold?.state === "appeal-pending"
                        ? "amber"
                        : currentHold?.state === "purged"
                          ? "neutral"
                          : toneForStatus(currentPost.status)
                    }
                  >
                    {currentHold
                      ? currentHold.badge
                      : titleCase(currentPost.status)}
                  </Badge>
                  {currentHold ? (
                    <RemovalHoldNote summary={currentHold} />
                  ) : null}
                  {currentHold?.canRestore ? (
                    <div className="card-actions">
                      <button
                        className="btn btn-secondary"
                        type="button"
                        disabled={busy || !canRemove}
                        onClick={() => setRestoreOpen(true)}
                      >
                        <RefreshCcw aria-hidden="true" size={16} />
                        Restore post
                      </button>
                    </div>
                  ) : null}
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
            <div className="divider" />
            <RecordHistory
              targetKind="report"
              targetId={detail.id}
              live={data.connection.mode === "live"}
            />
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
      <ConfirmDialog
        open={restoreOpen && Boolean(currentHold?.canRestore)}
        onOpenChange={open => !open && setRestoreOpen(false)}
        title="Restore post"
        description={`Post ${currentPost?.id ?? ""}: restoring ends the hold and makes this post visible again exactly as before. The report decision is not changed.`}
        confirmLabel="Restore post"
        danger={false}
        onConfirm={async note => {
          if (!currentPost) return;
          await runAction({
            type: "post.status",
            id: currentPost.id,
            value: "published",
            note,
          });
          setRestoreOpen(false);
        }}
      />
    </section>
  );
}
