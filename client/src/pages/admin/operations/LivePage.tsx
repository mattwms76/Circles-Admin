import * as React from "react";
import { CircleOff, Radio, UsersRound } from "lucide-react";
import { Badge, ConfirmDialog, EmptyState } from "@/admin/ui";
import {
  ActionError,
  PageHeader,
  PageProps,
  Pagination,
  SearchField,
  WriteNotice,
  formatDate,
  matches,
  pageItems,
  titleCase,
  toneForStatus,
  useIdentityReset,
  recordParam,
  useResetPageOnChange,
} from "./shared";

const LivePage = ({ data, search, can, runAction, busy, error }: PageProps) => {
  // A deep link from the audit log names one record; filter to it rather than
  // opening the destructive end-stream confirmation on arrival.
  const [query, setQuery] = React.useState(() => recordParam() ?? "");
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
            stream.status,
            String(stream.id)
          )
      ),
    [data.streams, query, search, standing]
  );
  const pageData = pageItems(filtered, page);
  const stream = data.streams.find(item => item.id === confirmId) ?? null;
  const canEnd = can("stream.end");
  useResetPageOnChange(setPage, [query, search, standing]);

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
            {["live", "scheduled", "ended"].map(status => (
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
                  {(item.cohosts ?? []).map(cohost => (
                    <p
                      className="muted"
                      key={`${item.id}-${cohost.name}-${cohost.status}`}
                    >
                      {cohost.status === "active"
                        ? "Co-host"
                        : cohost.status === "invited"
                          ? "Invited"
                          : "Earlier co-host"}
                      : {cohost.name}
                      {cohost.invitedBy
                        ? ` · invited by ${cohost.invitedBy}`
                        : ""}
                      {cohost.joinedAt
                        ? ` · joined ${formatDate(cohost.joinedAt, true)}`
                        : ""}
                    </p>
                  ))}
                  {(item.chatMutes ?? []).map(mute => (
                    <p className="muted" key={`${item.id}-mute-${mute.name}`}>
                      Muted: {mute.name} by {mute.mutedBy}
                    </p>
                  ))}
                  <p className="muted">
                    Started {formatDate(item.startedAt, true)}
                  </p>
                  <div className="card-actions">
                    {item.status === "live" ? (
                      <button
                        className="btn btn-danger-quiet"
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
};

export { LivePage };
