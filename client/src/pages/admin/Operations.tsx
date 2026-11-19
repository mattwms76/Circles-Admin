import * as React from "react";
import {
  canAct,
  type AdminAction,
  type AdminSnapshot,
  type PageKey,
} from "@shared/admin";
import { EmptyState } from "@/admin/ui";
import {
  type CanPerform,
  type ActionRunner,
  LIVE_SOURCE_SNAPSHOT_PAGES,
  isPrivateLiveSourceSnapshot,
} from "./operations/common";
import { SourceWorkspaceNotice } from "./operations/parts";
import { UsersPage } from "./operations/UsersPage";
import { CirclesPage } from "./operations/CirclesPage";
import { ContentPage } from "./operations/ContentPage";
import { ReportsPage } from "./operations/ReportsPage";
import { LivePage } from "./operations/LivePage";
import { TeamPage } from "./operations/TeamPage";
import { AuditPage } from "./operations/AuditPage";
import { SettingsPage } from "./operations/SettingsPage";

type OperationsProps = {
  page: PageKey;
  data: AdminSnapshot;
  onAction: (action: AdminAction) => Promise<void>;
  search: string;
};

/**
 * Operational admin workspaces. All mutation actions are delegated to the parent data provider;
 * this component only maintains ephemeral view filters, dialogs, and controlled form drafts.
 */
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
