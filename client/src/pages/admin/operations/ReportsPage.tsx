// Author: Grok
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
import { ReportGroupsPanel } from "@/admin/workflow/ReportGroupsPanel";
import { RecordWorkflow } from "@/admin/workflow/RecordWorkflow";
import { Link } from "wouter";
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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  ActionError,
  BulkOutcomeNote,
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
import {
  runDemoBulk,
  summarizeBulkOutcome,
  type BulkOutcomeSummary,
} from "@/admin/demo-bulk";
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
  const [secondaryFiltersOpen, setSecondaryFiltersOpen] = React.useState(false);
  const secondaryFiltersId = React.useId();
  const activeSecondaryFilters =
    Number(priority !== "all") +
    Number(assignment !== "all") +
    Number(sort !== "priority");
  const secondaryFilterSummary = [
    priority !== "all" ? `${titleCase(priority)} priority` : "",
    assignment !== "all" ? ASSIGNMENT_FILTER_LABELS[assignment] : "",
    sort !== "priority" ? REPORT_SORT_LABELS[sort] : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const [page, setPage] = React.useState(1);
  const [detailId, setDetailId] = React.useState<string | null>(recordParam);
  const [reviewNote, setReviewNote] = React.useState("");
  const [reviewNoteBaseline, setReviewNoteBaseline] = React.useState("");
  const [discardOpen, setDiscardOpen] = React.useState(false);
  const [reviewSubmitting, setReviewSubmitting] = React.useState(false);
  const contentRef = React.useRef<HTMLDivElement>(null);
  const mountedRef = React.useRef(true);
  // Bulk selection is limited to rows the operator can act on and to reversible
  // decisions; the bar names what was skipped so nobody believes all rows moved.
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = React.useState(false);
  const [focusedIndex, setFocusedIndex] = React.useState(-1);
  const [showHotkeys, setShowHotkeys] = React.useState(false);
  const [bulkOutcome, setBulkOutcome] =
    React.useState<BulkOutcomeSummary | null>(null);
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
      setBulkOutcome(summarizeBulkOutcome(outcome));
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
  const resetFilters = React.useCallback(() => {
    setQuery("");
    setStatus("all");
    setPriority("all");
    setAssignment("all");
    setSort("priority");
    setPage(1);
    setFocusedIndex(-1);
  }, []);
  const reset = React.useCallback(() => {
    resetFilters();
    setSecondaryFiltersOpen(false);
    setSelected(new Set());
    setBulkOutcome(null);
    setShowHotkeys(false);
    setDetailId(null);
    setReviewNote("");
    setReviewNoteBaseline("");
    setDiscardOpen(false);
    setReviewSubmitting(false);
    setDecision(null);
    setRestoreOpen(false);
    setBulkBusy(false);
  }, [resetFilters]);
  useIdentityReset(
    reset,
    `${data.actor.id}:${data.actor.operatorId}:${data.actor.role}`,
    data.connection.mode
  );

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
  // A generation, not just an ID comparison, prevents A → B → A from making
  // an old completion current again. Resource loss is an unconditional boundary.
  const draftContext = JSON.stringify([
    data.actor.id,
    data.actor.operatorId,
    data.actor.role,
    data.connection.mode,
    detailId,
    detail?.id ?? null,
  ]);
  const draftOwner = React.useRef({ context: draftContext, generation: 0 });
  if (draftOwner.current.context !== draftContext) {
    draftOwner.current = {
      context: draftContext,
      generation: draftOwner.current.generation + 1,
    };
  }
  const draftGeneration = draftOwner.current.generation;
  const isCurrentDraft = () =>
    mountedRef.current &&
    Boolean(detail) &&
    draftOwner.current.generation === draftGeneration;
  const pending = busy || reviewSubmitting;
  const dirty = reviewNote.trim() !== reviewNoteBaseline;
  const stage = discardOpen
    ? "discard"
    : decision
      ? "review"
      : restoreOpen
        ? "restore"
        : "edit";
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
  useResetPageOnChange(setPage, [
    query,
    search,
    status,
    priority,
    assignment,
    sort,
  ]);
  useCloseStaleDetail(detailId, detail, setDetailId);
  React.useEffect(() => {
    const note = detail?.note || "";
    setReviewNote(note);
    setReviewNoteBaseline(note.trim());
    setDiscardOpen(false);
    setReviewSubmitting(false);
  }, [draftContext]);
  React.useEffect(() => {
    if (!detail) {
      setDecision(null);
      setRestoreOpen(false);
      setReviewNote("");
      setReviewNoteBaseline("");
      setDiscardOpen(false);
      setReviewSubmitting(false);
    }
  }, [detail]);
  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  React.useLayoutEffect(() => {
    const selector =
      stage === "discard"
        ? "[data-keep-editing]"
        : stage === "edit"
          ? "#report-review-note:not(:disabled), [data-edit-cancel]"
          : "textarea:not(#report-review-note):not(:disabled)";
    const target =
      contentRef.current?.querySelector<HTMLElement>(selector) ??
      contentRef.current?.querySelector<HTMLElement>("[data-review-title]");
    target?.focus();
  }, [stage, draftContext]);

  function closeDetail() {
    setDetailId(null);
    setDecision(null);
    setRestoreOpen(false);
    setDiscardOpen(false);
    setReviewNote("");
    setReviewNoteBaseline("");
  }

  function dismissDetail() {
    if (pending) return;
    // Cancel only the current stage; a second dismissal from edit checks dirty.
    if (decision) setDecision(null);
    else if (restoreOpen) setRestoreOpen(false);
    else if (discardOpen) setDiscardOpen(false);
    else if (dirty) setDiscardOpen(true);
    else closeDetail();
  }

  const reviewTarget = detail
    ? `Report #${detail.id} · ${detail.subject} · Post #${detail.postId}${currentPost?.circleId ? ` · ${currentPost.circle || "Circle"} (#${currentPost.circleId})` : currentPost ? " · No circle on this post" : " · Circle unavailable in this workspace"}`
    : "";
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

  // This legacy view must never render invented native rows or decisions. Live
  // routing is owned by the separately scoped source workspace.
  if (data.connection.mode === "live") {
    return (
      <section className="panel operations-page">
        <PageHeader
          title="Reports"
          description="Review source moderation cases in an authorized circle scope."
          data={data}
        />
        <p className="page-note" role="status">
          Source reports are unavailable in this admin-local summary, not an
          empty queue.
        </p>
        <Link href="/data" className="btn btn-secondary">
          Open Mobile data workspace
        </Link>
      </section>
    );
  }

  return (
    <section className="panel operations-page reports-workspace">
      <PageHeader
        title="Reports"
        description="Review reports and record decisions."
        data={data}
        count={filtered.length}
      />
      {data.connection.mode === "demo" ? (
        <p className="page-note" role="status">
          Demo reports · Not source cases.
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
        <button
          className="btn btn-secondary report-filter-toggle"
          type="button"
          aria-expanded={secondaryFiltersOpen}
          aria-controls={secondaryFiltersId}
          onClick={() => setSecondaryFiltersOpen(open => !open)}
        >
          Secondary filters
          <span
            className="report-filter-count"
            aria-label={`${activeSecondaryFilters} active secondary filters`}
          >
            {activeSecondaryFilters}
          </span>
        </button>
        <div
          className="report-secondary-filters"
          id={secondaryFiltersId}
          data-open={secondaryFiltersOpen}
        >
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
        <button className="btn btn-ghost" type="button" onClick={resetFilters}>
          Reset filters
        </button>
      </div>
      {secondaryFilterSummary ? (
        <p className="page-note report-filter-summary" role="status">
          Active secondary filters: {secondaryFilterSummary}
        </p>
      ) : null}
      {filtered.length ? (
        <>
          <ReportGroupsPanel
            reports={filtered.map(report => ({
              id: report.id,
              targetType: "post",
              targetId: report.postId,
              createdAt: report.createdAt,
              reason: report.reason,
            }))}
          />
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
          <BulkOutcomeNote noun="report" outcome={bulkOutcome} />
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
            <button
              className="btn btn-secondary"
              type="button"
              onClick={resetFilters}
            >
              Clear filters
            </button>
          }
        />
      )}
      <Dialog
        open={Boolean(detail)}
        onOpenChange={open => !open && dismissDetail()}
      >
        <DialogContent
          ref={contentRef}
          className="drawer drawer-content drawer-wide"
          showCloseButton={!pending}
          onEscapeKeyDown={event => {
            if (pending) event.preventDefault();
          }}
          onInteractOutside={event => {
            if (pending) event.preventDefault();
          }}
        >
          {stage === "edit" ? (
            <DialogHeader>
              <DialogTitle>Report review</DialogTitle>
              <DialogDescription>
                Review the report, current post, and resolution notes before
                acting.
              </DialogDescription>
            </DialogHeader>
          ) : null}
          {detail ? (
            <div hidden={stage !== "edit"}>
              <div className="report-summary">
                <Badge tone={toneForPriority(detail.priority)}>
                  {titleCase(detail.priority)} priority
                </Badge>
                <Badge tone={toneForStatus(detail.status)}>
                  {titleCase(detail.status)}
                </Badge>
                {detailSla && detailSla.label ? (
                  <Badge
                    tone={
                      detailSla.state === "breached-sla" ? "coral" : "amber"
                    }
                  >
                    {detailSla.label}
                  </Badge>
                ) : null}
                <span className="muted">
                  {detail.count} report{detail.count === 1 ? "" : "s"}
                </span>
              </div>
              <div className="report-review-context">
                <strong>
                  Report #{detail.id} · {detail.subject}
                </strong>
                <p>Reason: {detail.reason}</p>
                <p className="muted">
                  Reviewer: {detail.reviewer || "Unassigned"} · Submitted{" "}
                  {formatDate(detail.createdAt, true)}
                </p>
              </div>
              <div className="field">
                <span className="field-label">Report details</span>
                <p>
                  {detail.details || "No additional details were provided."}
                </p>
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
                      : "s"}{" "}
                    on {detail.subject} ({detailContext.priorResolvedOnSubject}{" "}
                    resolved).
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
                        : currentPost.text ||
                          "No text provided with this post."}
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
                          disabled={pending || !canRemove}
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
              <section
                className="report-review-actions"
                aria-label="Report decision actions"
              >
                <div className="report-review-context">
                  <strong>{reviewTarget}</strong>
                  <p className="muted">
                    {decision
                      ? `Selected decision: ${decisionCopy.label}. ${decisionCopy.description}`
                      : detail.status === "resolved" ||
                          detail.status === "dismissed"
                        ? `Recorded decision: ${titleCase(detail.status)}. This report remains available for audit.`
                        : `Current decision: ${titleCase(detail.status)}. Resolve or dismiss changes this report only; remove and resolve also removes the displayed post.`}
                  </p>
                </div>
                {cannotReviewSelf ? (
                  <p className="page-note">
                    You cannot review a report concerning your own account.
                  </p>
                ) : null}
                {pending ? (
                  <p className="page-note" role="status">
                    A report action is pending. Wait before making another
                    decision.
                  </p>
                ) : !canResolve ? (
                  <p className="page-note">
                    Your role cannot make report decisions.
                  </p>
                ) : !canRemove ? (
                  <p className="page-note">
                    Your role can decide reports but cannot remove or restore
                    posts.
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
                      pending ||
                      !canResolve ||
                      cannotReviewSelf ||
                      detail.status === "resolved" ||
                      detail.status === "dismissed"
                    }
                    placeholder="Add context for the moderation record."
                  />
                </div>
                {detail.status !== "resolved" &&
                detail.status !== "dismissed" ? (
                  <div className="dialog-actions">
                    <button
                      className="btn btn-secondary"
                      type="button"
                      disabled={pending || !canResolve || cannotReviewSelf}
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
                      disabled={pending || !canResolve || cannotReviewSelf}
                      onClick={() => setDecision("dismissed")}
                    >
                      <X aria-hidden="true" size={16} />
                      Dismiss
                    </button>
                    <button
                      className="btn btn-primary"
                      type="button"
                      disabled={pending || !canResolve || cannotReviewSelf}
                      onClick={() => setDecision("resolved")}
                    >
                      <Check aria-hidden="true" size={16} />
                      Resolve
                    </button>
                    <button
                      className="btn btn-danger"
                      type="button"
                      disabled={
                        pending ||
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
                    This report is {detail.status}; its recorded decision
                    remains available for audit.
                  </p>
                )}
              </section>
              <div className="divider" />
              <RecordHistory
                targetKind="report"
                targetId={detail.id}
                live={false}
              />
              <RecordWorkflow kind="report" id={detail.id} />
              <DialogFooter>
                <button
                  className="btn btn-secondary"
                  type="button"
                  data-edit-cancel
                  disabled={pending}
                  onClick={dismissDetail}
                >
                  Cancel
                </button>
              </DialogFooter>
            </div>
          ) : null}
          <ConfirmDialog
            key={`decision:${draftGeneration}`}
            embedded
            open={Boolean(decision && detail)}
            onOpenChange={open => {
              if (!open && isCurrentDraft()) setDecision(null);
            }}
            reasonKind={
              decision === "remove"
                ? "removal"
                : decision === "dismissed"
                  ? "dismissal"
                  : undefined
            }
            title={decisionCopy.title}
            description={`${reviewTarget}. Selected decision: ${decisionCopy.label}. ${decisionCopy.description}`}
            confirmLabel={decisionCopy.label}
            reasonValue={reviewNote}
            onReasonChange={setReviewNote}
            pending={pending}
            onSubmittingChange={submitting => {
              if (isCurrentDraft()) setReviewSubmitting(submitting);
            }}
            danger={decisionCopy.danger}
            onConfirm={async note => {
              if (!detail || !decision || !isCurrentDraft()) return;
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
                if (!isCurrentDraft()) return;
              }
              await runAction({
                type: "report.resolve",
                id: detail.id,
                value: decision === "dismissed" ? "dismissed" : "resolved",
                note,
              });
              if (isCurrentDraft()) {
                setReviewNote(note);
                setReviewNoteBaseline(note.trim());
              }
            }}
          />
          <ConfirmDialog
            key={`restore:${draftGeneration}`}
            embedded
            open={restoreOpen && Boolean(currentHold?.canRestore)}
            onOpenChange={open => {
              if (!open && isCurrentDraft()) setRestoreOpen(false);
            }}
            reasonKind="restoration"
            title="Restore post"
            description={`Post ${currentPost?.id ?? ""}: restoring ends the hold and makes this post visible again exactly as before. The report decision is not changed.`}
            confirmLabel="Restore post"
            pending={pending}
            onSubmittingChange={submitting => {
              if (isCurrentDraft()) setReviewSubmitting(submitting);
            }}
            danger={false}
            onConfirm={async note => {
              if (!currentPost || !isCurrentDraft()) return;
              await runAction({
                type: "post.status",
                id: currentPost.id,
                value: "published",
                note,
              });
              if (isCurrentDraft()) setRestoreOpen(false);
            }}
          />
          {stage === "discard" ? (
            <>
              <DialogHeader>
                <DialogTitle>Discard unsaved reviewer note?</DialogTitle>
                <DialogDescription>
                  Your reviewer-note changes have not been recorded. Keep
                  editing to retain them, or discard this draft without applying
                  a report decision.
                </DialogDescription>
              </DialogHeader>
              <p className="note-box">{reviewTarget}</p>
              <DialogFooter>
                <button
                  className="btn btn-secondary"
                  type="button"
                  data-keep-editing
                  disabled={pending}
                  onClick={() => setDiscardOpen(false)}
                >
                  Keep editing
                </button>
                <button
                  className="btn btn-danger"
                  type="button"
                  disabled={pending}
                  onClick={closeDetail}
                >
                  Discard draft
                </button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </section>
  );
}
