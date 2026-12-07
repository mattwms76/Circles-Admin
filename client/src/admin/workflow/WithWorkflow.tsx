// Author: Grok
import * as React from "react";
import { useOptionalWorkflow } from "./WorkflowProvider";
import { ReasonTemplateManager } from "./ReasonTemplateManager";
import { WatchlistManager } from "./WatchlistManager";
import { AnnouncementsManager } from "./AnnouncementsManager";
import { DigestControl } from "./DigestControl";
import { WorkloadPanel } from "./WorkloadPanel";

/** Renders its children only inside the workflow provider. */
export function WithWorkflow({ children }: { children: React.ReactNode }) {
  return useOptionalWorkflow() ? <>{children}</> : null;
}

/** The configuration panels that live on the Settings page. */
export function WorkflowSettingsPanels() {
  return (
    <WithWorkflow>
      <div className="wf-stack">
        <ReasonTemplateManager />
        <WatchlistManager />
        <AnnouncementsManager />
        <DigestControl />
      </div>
    </WithWorkflow>
  );
}

export function WorkflowTeamPanels() {
  return (
    <WithWorkflow>
      <WorkloadPanel />
    </WithWorkflow>
  );
}
