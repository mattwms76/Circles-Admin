import AuditExportPanel from "@/admin/AuditExportPanel";
import * as React from "react";
import {
  CircleOff,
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
  ShieldAlert,
  Trash2,
  UsersRound,
  Video,
} from "lucide-react";
import {
  canAct,
  type AdminAction,
  type AdminCircle,
  type AdminOperator,
  type AdminPost,
  type AdminSnapshot,
  type PageKey,
  type PlatformSettings,
} from "@shared/admin";
import { Avatar, Badge, ConfirmDialog, EmptyState } from "@/admin/ui";
import { useControlPage } from "@/admin/useControlPage";

import {
  ActionError,
  ActionRunner,
  CanPerform,
  DetailDialog,
  LoadedPageCsvButton,
  PAGE_SIZE,
  PageHeader,
  PageProps,
  Pagination,
  SearchField,
  ServerPagination,
  StatusFilter,
  StatusTabs,
  WriteNotice,
  formatDate,
  matches,
  ROLE_DESCRIPTIONS,
  pageItems,
  titleCase,
  toneForStatus,
  useIdentityReset,
} from "./operations/shared";
import { UsersPage } from "./operations/UsersPage";
import { ReportsPage } from "./operations/ReportsPage";
import { TeamPage } from "./operations/TeamPage";

/* Operations view map. Per-view modules extracted so far live in operations/:
 *   operations/UsersPage.tsx   - Users workspace (was inline here)
 *   operations/ReportsPage.tsx - Reports moderation queue (was inline here)
 *   operations/TeamPage.tsx    - Admin team workspace (was inline here)
 *   operations/shared.tsx      - shared page furniture (headers, search, tabs,
 *                                dialogs, pagination, formatting helpers)
 * Still inline in this file: CirclesPage, ContentPage, LivePage, AuditPage,
 * SettingsPage, and the root Operations switch. They remain inline because
 * each further extraction is its own reviewable step; they already depend only
 * on the shared furniture above and can move out the same way.
 */

type OperationsProps = {
  page: PageKey;
  data: AdminSnapshot;
  onAction: (action: AdminAction) => Promise<void>;
  search: string;
};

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
  const [draft, setDraft] = React.useState<PlatformSettings>(data.settings);
  const [formError, setFormError] = React.useState("");
  const [saved, setSaved] = React.useState(false);
  const isLive = data.connection.mode === "live";
  const liveFeatureControlsLocked = isLive;
  const dirty = React.useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(data.settings),
    [data.settings, draft]
  );
  React.useEffect(() => {
    setDraft(data.settings);
    setFormError("");
    setSaved(false);
  }, [data.actor.id, data.connection.mode]);
  React.useEffect(() => {
    if (!dirty) setDraft(data.settings);
  }, [data.settings, dirty]);
  React.useEffect(() => {
    if (!dirty || saved) return;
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
  }, [dirty, saved]);
  const canSave = can("settings.update");
  function update<K extends keyof PlatformSettings>(
    key: K,
    value: PlatformSettings[K]
  ) {
    if (
      !canSave ||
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
    setSaved(false);
    setDraft(current => ({ ...current, [key]: value }));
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
    const validation = validate();
    if (validation) {
      setFormError(validation);
      return;
    }
    try {
      const value: PlatformSettings = {
        ...draft,
        appName: draft.appName.trim(),
        supportEmail: draft.supportEmail.trim(),
        description: draft.description.trim(),
        reportThreshold: data.settings.reportThreshold,
      };
      if (liveFeatureControlsLocked) {
        value.registrationsOpen = data.settings.registrationsOpen;
        value.circleCreationEnabled = data.settings.circleCreationEnabled;
        value.liveStreamingEnabled = data.settings.liveStreamingEnabled;
        value.maintenanceMode = data.settings.maintenanceMode;
        value.maxUploadMb = data.settings.maxUploadMb;
      }
      await runAction({
        type: "settings.update",
        value,
        note: "Platform configuration updated.",
      });
      setFormError("");
      setDraft(value);
      setSaved(true);
    } catch {
      /* shared action error is visible above the form */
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
      <form className="settings-form" onSubmit={submit}>
        <div className="form-grid">
          <label className="field">
            <span className="field-label">Application name</span>
            <input
              className="input"
              readOnly={!canSave}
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
                disabled={liveFeatureControlsLocked || !canSave}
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
              disabled={liveFeatureControlsLocked || !canSave}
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
              disabled={liveFeatureControlsLocked || !canSave}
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
              disabled={liveFeatureControlsLocked || !canSave}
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
              disabled={liveFeatureControlsLocked || !canSave}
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
            disabled={!dirty || busy}
            onClick={() => {
              setDraft(data.settings);
              setFormError("");
              setSaved(false);
            }}
          >
            Reset changes
          </button>
          <button
            className="btn btn-primary"
            type="submit"
            disabled={busy || !canSave || !dirty}
          >
            <Save aria-hidden="true" size={16} />
            Save settings
          </button>
        </div>
      </form>
    </section>
  );
}

export default function Operations({
  page,
  data,
  onAction,
  search,
}: OperationsProps) {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const identity = `${data.actor.id}:${data.connection.mode}`;
  React.useEffect(() => {
    setBusy(false);
    setError("");
  }, [identity]);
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
      if (!can(action.type)) {
        const message =
          "This action is no longer available for the current connection or administrator role.";
        setError(message);
        throw new Error(message);
      }
      setBusy(true);
      setError("");
      try {
        await onAction(action);
      } catch (cause) {
        const message =
          cause instanceof Error
            ? cause.message
            : "The operation could not be completed. Please try again.";
        setError(message);
        throw cause;
      } finally {
        setBusy(false);
      }
    },
    [can, onAction]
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
