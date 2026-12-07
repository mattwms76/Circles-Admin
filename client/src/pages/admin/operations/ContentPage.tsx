// Author: Grok
import * as React from "react";
import { RecordWorkflow } from "@/admin/workflow/RecordWorkflow";
import {
  Eye,
  FileText,
  RefreshCcw,
  Trash2,
  Video,
  ImageIcon,
} from "lucide-react";
import { Avatar, Badge, ConfirmDialog, EmptyState } from "@/admin/ui";
import type { AdminPost } from "@shared/admin";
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
import {
  RemovalHoldNote,
  describeRemovalHold,
  removalHoldNotice,
  type RemovalHoldSummary,
} from "./removal-hold";

function holdTone(summary: RemovalHoldSummary) {
  if (summary.state === "purged") return "neutral" as const;
  if (summary.state === "appeal-pending") return "amber" as const;
  return "coral" as const;
}

const ContentPage = ({
  data,
  search,
  can,
  runAction,
  busy,
  error,
}: PageProps) => {
  const [query, setQuery] = React.useState("");
  const [status, setStatus] =
    React.useState<StatusFilter<AdminPost["status"]>>("all");
  const [kind, setKind] = React.useState<"all" | AdminPost["kind"]>("all");
  const [surface, setSurface] = React.useState<"all" | "post" | "story">("all");
  const [page, setPage] = React.useState(1);
  const [detailId, setDetailId] = React.useState<string | null>(recordParam);
  const [confirmId, setConfirmId] = React.useState<string | null>(null);
  const reset = React.useCallback(() => {
    setQuery("");
    setStatus("all");
    setKind("all");
    setSurface("all");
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
          (surface === "all" || (post.surface ?? "post") === surface) &&
          matches(
            `${search} ${query}`,
            post.author,
            post.text,
            post.circle,
            post.kind,
            post.status
          )
      ),
    [data.posts, kind, query, search, status, surface]
  );
  const pageData = pageItems(filtered, page);
  const detail = data.posts.find(post => post.id === detailId) ?? null;
  const confirmPost = data.posts.find(post => post.id === confirmId) ?? null;
  useResetPageOnChange(setPage, [query, search, status, kind, surface]);
  useCloseStaleDetail(detailId, detail, setDetailId);
  const canChange = can("post.status");
  const detailHold = detail ? describeRemovalHold(detail) : null;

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
        <label className="filter-group">
          <span className="sr-only">Content surface</span>
          <select
            className="input"
            value={surface}
            onChange={event => setSurface(event.target.value as typeof surface)}
          >
            <option value="all">Posts &amp; 24h stories</option>
            <option value="post">Posts</option>
            <option value="story">24h stories</option>
          </select>
        </label>
      </div>
      {filtered.length ? (
        <>
          <div className="card-grid content-grid">
            {pageData.items.map(post => {
              const hold = describeRemovalHold(post);
              return (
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
                      <Badge
                        tone={
                          hold ? holdTone(hold) : toneForStatus(post.status)
                        }
                      >
                        {hold ? hold.badge : titleCase(post.status)}
                      </Badge>
                    </div>
                    <p className="content-copy">
                      {hold?.state === "purged"
                        ? "Content permanently deleted. The moderation record remains."
                        : post.text || "No text provided with this post."}
                    </p>
                    {hold ? <RemovalHoldNote summary={hold} /> : null}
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
                      {post.status === "published" || hold?.canRestore ? (
                        <button
                          className={`btn ${post.status === "published" ? "btn-danger-quiet" : "btn-secondary"}`}
                          type="button"
                          disabled={busy || !canChange}
                          aria-label={`${post.status === "published" ? "Remove" : "Restore"} post ${post.id}`}
                          onClick={() => setConfirmId(post.id)}
                        >
                          {post.status === "published" ? (
                            <Trash2 aria-hidden="true" size={16} />
                          ) : (
                            <RefreshCcw aria-hidden="true" size={16} />
                          )}
                          {post.status === "published" ? "Remove" : "Restore"}
                        </button>
                      ) : null}
                    </div>
                  </div>
                </article>
              );
            })}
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
                <p>
                  {detailHold?.state === "purged"
                    ? "Content permanently deleted. The moderation record remains."
                    : detail.text || "No text provided with this post."}
                </p>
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
                  <Badge
                    tone={
                      detailHold
                        ? holdTone(detailHold)
                        : toneForStatus(detail.status)
                    }
                  >
                    {detailHold ? detailHold.badge : titleCase(detail.status)}
                  </Badge>
                </p>
              </div>
              {detailHold ? (
                <div>
                  <span className="field-label">Removal hold</span>
                  <RemovalHoldNote summary={detailHold} />
                </div>
              ) : null}
            </div>
            <div className="divider" />
            <RecordWorkflow
              kind="post"
              id={detail.id}
              text={detailHold?.state === "purged" ? "" : detail.text}
              appealReviewable={detail.status === "removed"}
            />
            <div className="divider" />
            {detail.status === "published" || detailHold?.canRestore ? (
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
            ) : (
              <p className="page-note">
                {detailHold?.state === "purged"
                  ? "This post was permanently deleted after its 90-day hold and cannot be restored."
                  : "A post its author deleted cannot be restored."}
              </p>
            )}
          </>
        ) : null}
      </DetailDialog>
      <ConfirmDialog
        reasonKind={
          confirmPost?.status === "published" ? "removal" : "restoration"
        }
        open={Boolean(confirmPost)}
        onOpenChange={open => !open && setConfirmId(null)}
        title={
          confirmPost?.status === "published"
            ? "Remove content"
            : "Restore content"
        }
        description={`Post ${confirmPost?.id ?? ""}: “${confirmPost?.text.slice(0, 140) ?? ""}” ${
          confirmPost?.status === "published"
            ? removalHoldNotice()
            : "Restoring ends the hold and makes this post visible again exactly as before."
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
};

export { ContentPage };
