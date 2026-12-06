import * as React from "react";
import SavedViewsPanel, {
  type SavedViewSourceAvailability,
} from "@/admin/SavedViewsPanel";
import SchemaDriftPanel from "@/admin/SchemaDriftPanel";
import { AppParityPanel } from "@/admin/AppParityPanel";
import {
  appParitySummary,
  type AppCapabilityMapping,
} from "@shared/app-parity";
import mappings from "@shared/app-parity-mappings.json";
import type { SavedView } from "@shared/enhancements/saved-views";
import type { AdminSnapshot } from "@shared/admin";
import type { MobileTable, SourceParityStatus } from "@shared/parity";

type DiagnosticTab = "all" | "parity" | "drift" | "saved";

export function WorkspaceDiagnosticsTabs({
  data,
  schema,
  sourceAvailability,
  selectedTable,
  query,
  scope,
  limit,
  onLoadSavedView,
}: {
  data: AdminSnapshot;
  schema: SourceParityStatus & { diagnostics?: any };
  sourceAvailability: SavedViewSourceAvailability;
  selectedTable: MobileTable;
  query: string;
  scope: string;
  limit: number;
  onLoadSavedView: (view: SavedView) => Promise<void>;
}) {
  const [activeTab, setActiveTab] = React.useState<DiagnosticTab>("all");

  return (
    <details className="source-diagnostics">
      <summary>Source diagnostics and saved views</summary>{" "}
      <div
        className="diagnostics-tab-bar"
        role="tablist"
        aria-label="Diagnostic sections"
      >
        {(
          [
            ["all", "All panels"],
            ["parity", "App parity"],
            ["drift", "Schema drift"],
            ["saved", "Saved views"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={activeTab === key}
            className={`btn ${activeTab === key ? "btn-primary" : "btn-secondary"}`}
            onClick={() => setActiveTab(key)}
          >
            {label}
          </button>
        ))}
      </div>
      {(activeTab === "all" || activeTab === "parity") && (
        <AppParityPanel
          summary={appParitySummary(mappings as AppCapabilityMapping[], schema)}
          mappings={mappings as AppCapabilityMapping[]}
        />
      )}
      {(activeTab === "all" || activeTab === "drift") && (
        <SchemaDriftPanel status={schema} diagnostics={schema.diagnostics} />
      )}
      {(activeTab === "all" || activeTab === "saved") && (
        <SavedViewsPanel
          key={`${data.connection.mode}:${data.actor.operatorId ?? data.actor.id}:${data.actor.role}`}
          identity={{
            mode: data.connection.mode,
            operatorId: data.actor.operatorId ?? data.actor.id,
            role: data.actor.role,
          }}
          current={{
            table: selectedTable,
            q: query,
            scope: scope.trim(),
            limit,
          }}
          policies={schema.policies}
          sourceAvailability={sourceAvailability}
          onLoad={onLoadSavedView}
        />
      )}
    </details>
  );
}
