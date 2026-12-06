import * as React from "react";
import { CircleOff, Eye, RefreshCcw, ShieldCheck } from "lucide-react";
import type { AdminUser } from "@shared/admin";
import { Avatar, Badge, ConfirmDialog, EmptyState } from "@/admin/ui";
import { api } from "@/admin/useAdmin";
import { runDemoBulk } from "@/admin/demo-bulk";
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
  toneForStatus,
  useIdentityReset,
  recordParam,
  useCloseStaleDetail,
} from "./shared";
import { RecordHistory } from "@/admin/RecordHistory";

type SelectableUser = {
  id: string;
  role: string;
  status: string;
};

/** Why a row cannot be selected for bulk actions, or null when it can. */
function rowLockReason(
  user: SelectableUser,
  isSelf: boolean,
  canChange: boolean
): string | null {
  if (isSelf) return "You cannot change your own account in bulk";
  if (user.role === "admin") return "Admin accounts are changed one at a time";
  if (user.status !== "active") return "Only active accounts can be selected";
  if (!canChange) return "Your role cannot change users";
  return null;
}

export function UsersPage({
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
    React.useState<StatusFilter<AdminUser["status"]>>("all");
  const [page, setPage] = React.useState(1);
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const [detailId, setDetailId] = React.useState<string | null>(recordParam);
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
  useCloseStaleDetail(detailId, detail, setDetailId);

  function toggleSelection(id: string) {
    setSelectedIds(current =>
      current.includes(id)
        ? current.filter(currentId => currentId !== id)
        : [...current, id]
    );
  }

  const [bulkOutcome, setBulkOutcome] = React.useState<{
    applied: number;
    skipped: number;
    failed: number;
    detail: string;
  } | null>(null);

  /**
   * Demo delegates only to the local runner; live uses its independently
   * authorized batch endpoint. Both report per-item outcomes honestly.
   * Errors propagate to ConfirmDialog, which owns error and submitting state.
   */
  async function applyStatus(
    ids: string[],
    value: AdminUser["status"],
    note: string
  ) {
    if (ids.length === 0) return;
    setBulkOutcome(null);
    const outcome =
      data.connection.mode === "demo"
        ? await runDemoBulk(
            ids,
            id => {
              const user = data.users.find(row => row.id === id);
              if (!user) return "This sample account no longer exists.";
              if (!can("user.status")) return "Your role cannot change users.";
              if (user.id === data.actor.id || user.role === "admin")
                return "Administrator accounts cannot be changed here.";
              if (user.status === value)
                return "This sample account already has that standing.";
              return { type: "user.status", id, value, note };
            },
            runAction
          )
        : await api<{
            applied: number;
            skipped: number;
            failed: number;
            results: { id: string; status: string; reason?: string }[];
          }>("/api/admin/bulk/users", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-circles-admin": "1",
            },
            body: JSON.stringify({
              ids,
              value,
              note: note.trim() || undefined,
              batchId: `${Date.now().toString(36)}-${Math.random()
                .toString(36)
                .slice(2, 10)}`,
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
    const completed = outcome.results
      .filter(row => row.status !== "failed")
      .map(row => row.id);
    setSelectedIds(current => current.filter(id => !completed.includes(id)));
    // A committed write can still be followed by a failed reload; the
    // outcome line reports the write, which is already durable.
    if (data.connection.mode === "live") await refresh();
  }

  const selfDetail = detail?.id === data.actor.id;
  const canChangeUsers = can("user.status");

  return (
    <section className="panel operations-page">
      <PageHeader
        title="Users"
        description="Review member accounts, operator-approved badges, and account standing."
        data={data}
        count={filtered.length}
      />
      <WriteNotice
        data={data}
        canWrite={canChangeUsers || can("user.verify")}
      />
      <p className="page-note">
        Operator-approved badges are not identity (KYC), email, age, or
        authentication verification and grant no privileges. This legacy badge
        control is demo-only; source-backed badge changes belong in the approved
        data workspace and require fresh authorization.
      </p>
      <ActionError error={error} />
      {bulkOutcome ? (
        <p className="page-note" role="status">
          {bulkOutcome.applied} account
          {bulkOutcome.applied === 1 ? "" : "s"} updated
          {bulkOutcome.skipped ? `, ${bulkOutcome.skipped} skipped` : ""}
          {bulkOutcome.failed ? `, ${bulkOutcome.failed} failed` : ""}.
          {(bulkOutcome.skipped || bulkOutcome.failed) && bulkOutcome.detail
            ? ` First issue: ${bulkOutcome.detail}`
            : ""}
        </p>
      ) : null}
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
            <table className="data-table responsive-table">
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
                  const lockReason = rowLockReason(
                    user,
                    isSelf,
                    canChangeUsers
                  );
                  const selected = selectedIds.includes(user.id);
                  return (
                    <tr key={user.id}>
                      <td className="checkbox-cell">
                        <input
                          aria-label={`Select ${user.name}`}
                          type="checkbox"
                          checked={selected}
                          disabled={lockReason !== null}
                          title={lockReason ?? "Select for a bulk action"}
                          onChange={() => toggleSelection(user.id)}
                        />
                      </td>
                      <td className="primary-cell">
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
                      <td data-label="Status">
                        <Badge tone={toneForStatus(user.status)}>
                          {titleCase(user.status)}
                        </Badge>
                        {user.verified ? (
                          <span
                            className="verified"
                            title="Legacy operator-approved badge; not identity or authentication verification"
                            role="img"
                            aria-label="Legacy operator-approved badge"
                          >
                            <ShieldCheck aria-hidden="true" size={15} />
                            <span className="verified-label">
                              Operator-approved
                            </span>
                          </span>
                        ) : null}
                      </td>
                      <td data-label="Activity">
                        <span>{formatDate(user.lastActiveAt, true)}</span>
                        <small>Joined {formatDate(user.joinedAt)}</small>
                      </td>
                      <td data-label="Participation">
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
            <RecordHistory
              targetKind="user"
              targetId={detail.id}
              live={data.connection.mode === "live"}
            />
            {selfDetail ? (
              <p className="page-note">
                You cannot change your own account from the administrator
                console.
              </p>
            ) : null}
            <div className="dialog-actions">
              {data.connection.mode === "demo" ? (
                <button
                  className="btn btn-secondary"
                  type="button"
                  disabled={busy || !can("user.verify") || selfDetail}
                  onClick={() =>
                    data.connection.mode === "demo" &&
                    void runAction({
                      type: "user.verify",
                      id: detail.id,
                      value: !detail.verified,
                      note: detail.verified
                        ? "Demo operator-approved badge removed."
                        : "Demo operator-approved badge added.",
                    }).catch(() => undefined)
                  }
                >
                  <ShieldCheck aria-hidden="true" size={16} />
                  {detail.verified ? "Remove demo badge" : "Add demo badge"}
                </button>
              ) : null}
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
            <div className="divider" />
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
