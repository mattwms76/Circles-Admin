import * as React from "react";
import {
  canAct,
  type AdminAction,
  type AdminSnapshot,
  type PageKey,
} from "@shared/admin";
import { ShieldAlert } from "lucide-react";
import { EmptyState } from "@/admin/ui";

import { ActionRunner, CanPerform, PageHeader } from "./operations/shared";
import { UsersPage } from "./operations/UsersPage";
import { ReportsPage } from "./operations/ReportsPage";
import { TeamPage } from "./operations/TeamPage";
import { CirclesPage } from "./operations/CirclesPage";
import { ContentPage } from "./operations/ContentPage";
import { LivePage } from "./operations/LivePage";
import { AuditPage } from "./operations/AuditPage";
import { SettingsPage } from "./operations/SettingsPage";

/* Operations view map. Per-view modules live in operations/:
 *   operations/UsersPage.tsx   - Users workspace
 *   operations/ReportsPage.tsx - Reports moderation queue
 *   operations/TeamPage.tsx    - Admin team workspace
 *   operations/CirclesPage.tsx  - Circles workspace
 *   operations/ContentPage.tsx  - Content workspace
 *   operations/LivePage.tsx     - Live activity monitor
 *   operations/AuditPage.tsx    - Audit trail viewer
 *   operations/SettingsPage.tsx - Settings workspace
 *   operations/shared.tsx      - shared page furniture (headers, search, tabs,
 *                                dialogs, pagination, formatting helpers)
 * This file stays only the thin root switch: source notice + page dispatch.
 */

type OperationsProps = {
  page: PageKey;
  data: AdminSnapshot;
  onAction: (action: AdminAction) => Promise<void>;
  refresh: () => Promise<void>;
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

export default function Operations({
  page,
  data,
  onAction,
  refresh,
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
  const common = { data, search, can, runAction, busy, error, refresh };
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
          refresh={refresh}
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
