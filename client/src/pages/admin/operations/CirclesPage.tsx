// Author: Grok
import * as React from "react";
import { RecordWorkflow } from "@/admin/workflow/RecordWorkflow";
import { Eye, Globe2, Lock, Pause, Play } from "lucide-react";
import { Avatar, Badge, ConfirmDialog, EmptyState } from "@/admin/ui";
import type { AdminCircle } from "@shared/admin";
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
  useResetPageOnChange,
  useCloseStaleDetail,
} from "./shared";
import { RecordHistory } from "@/admin/RecordHistory";

const CirclesPage = ({
  data,
  search,
  can,
  runAction,
  busy,
  error,
}: PageProps) => {
  const [query, setQuery] = React.useState("");
  const [standing, setStanding] = React.useState("all");
  const [privacy, setPrivacy] =
    React.useState<StatusFilter<AdminCircle["privacy"]>>("all");
  const [category, setCategory] = React.useState("all");
  const [page, setPage] = React.useState(1);
  const [detailId, setDetailId] = React.useState<string | null>(recordParam);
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
            circle.id,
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
  useResetPageOnChange(setPage, [query, search, privacy, category, standing]);
  useCloseStaleDetail(detailId, detail, setDetailId);

  const canChange = data.connection.mode === "demo" && can("circle.status");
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
      <p className="muted">
        {data.connection.mode === "demo"
          ? "Circle status controls here change demo data only."
          : "For an approved source pause, use Data Workspace → circles → Pause circle. It requires fresh step-up and source platform-admin authority. Pausing blocks new posts, comments and live activity while preserving authorized reads and membership. Ended streams are not resurrected on reactivation; provider room closure is post-commit best effort."}
      </p>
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
            <table className="data-table responsive-table">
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
                    <td className="primary-cell">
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
                    <td data-label="Access">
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
                    <td data-label="Owner">{circle.owner}</td>
                    <td data-label="Members">
                      {circle.members.toLocaleString()}
                    </td>
                    <td data-label="Created">{formatDate(circle.createdAt)}</td>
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
            <div className="divider" />
            <RecordHistory
              targetKind="circle"
              targetId={detail.id}
              live={data.connection.mode === "live"}
            />
            <RecordWorkflow kind="circle" id={detail.id} />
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
            ? "This changes demo data only, not source activity or provider rooms."
            : "This reactivates demo data only; no source stream is resurrected."
        }`}
        confirmLabel={
          confirmCircle?.status === "active"
            ? "Pause circle"
            : "Reactivate circle"
        }
        danger={confirmCircle?.status === "active"}
        onConfirm={async note => {
          if (confirmCircle && data.connection.mode === "demo" && canChange)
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
};

export { CirclesPage };
