// Author: Grok
import React, { useMemo, useState } from "react";
import type {
  AppCapabilityMapping,
  AppParitySummary,
} from "@shared/app-parity";

export interface AppParityPanelProps {
  summary: AppParitySummary;
  mappings: readonly AppCapabilityMapping[];
}

const labels: Record<AppCapabilityMapping["disposition"], string> = {
  "native-operation": "Named source operation",
  "source-projection": "Authorized source view",
  "aggregate-only": "Private-data aggregate",
  "protected-consumer-boundary": "Consumer-only / protected",
  "separate-auth-lifecycle": "Separate identity authority",
  "operational-counterpart": "Operational counterpart",
};

export function AppParityPanel({ summary, mappings }: AppParityPanelProps) {
  const [query, setQuery] = useState("");
  const visible = useMemo(() => {
    const value = query.trim().toLowerCase();
    return mappings.filter(
      item =>
        !value ||
        `${item.id} ${item.domain} ${item.counterpart} ${item.reason}`
          .toLowerCase()
          .includes(value)
    );
  }, [mappings, query]);
  return (
    <section
      className="panel app-parity-panel"
      aria-labelledby="app-parity-heading"
    >
      <div className="panel-head">
        <div>
          <p className="eyebrow">PINNED APP CONTRACT</p>
          <h2 id="app-parity-heading">App / admin coverage</h2>
          <p>
            App revision {summary.appCommit.slice(0, 7)}. Coverage is distinct
            from deployment readiness.
          </p>
        </div>
        <span
          className={`badge badge-${summary.inventoryComplete ? "green" : "amber"}`}
        >
          {summary.inventoryComplete
            ? "Inventory classified"
            : "Coverage incomplete"}
        </span>
      </div>
      <dl className="app-parity-counts">
        <div>
          <dt>App capabilities</dt>
          <dd>
            {summary.mappedCapabilities} / {summary.totalCapabilities}
          </dd>
        </div>
        <div>
          <dt>Source tables</dt>
          <dd>
            {summary.mappedTables} / {summary.sourceTables}
          </dd>
        </div>
        <div>
          <dt>Approved native operations</dt>
          <dd>{summary.nativeOperations}</dd>
        </div>
      </dl>
      <p className="page-note">
        {summary.runtimeSourceReady
          ? "Current source-read checks are ready."
          : "Current source-read checks are not verified ready."}{" "}
        {summary.runtimeNativeReady
          ? "Current native capability checks are ready."
          : "Native source operations are not verified ready."}{" "}
        Deployed two-application parity and real-session/provider behavior have
        not been certified.
      </p>
      <p className="page-note">
        Consumer-only mutations, private messages, recipient preferences, social
        edges and signaling remain protected. Classification does not grant an
        operator those permissions or impersonate an app user.
      </p>
      <details className="app-parity-details">
        <summary>Inspect all capability mappings</summary>
        <label className="app-parity-filter">
          Filter capability mappings
          <input
            type="search"
            value={query}
            onChange={event => setQuery(event.target.value)}
            placeholder="Capability or domain"
          />
        </label>
        <p aria-live="polite">
          {visible.length} of {mappings.length} mappings shown.
        </p>
        <div className="table-scroll">
          <table>
            <caption className="sr-only">
              Pinned app capabilities and approved admin or protected-boundary
              counterparts
            </caption>
            <thead>
              <tr>
                <th scope="col">App capability</th>
                <th scope="col">Disposition</th>
                <th scope="col">Counterpart / boundary</th>
              </tr>
            </thead>
            <tbody>
              {visible.map(item => (
                <tr key={item.id}>
                  <th scope="row">
                    <code>{item.id.replace(/^trpc:/, "")}</code>
                    <small>{item.domain}</small>
                  </th>
                  <td>{labels[item.disposition]}</td>
                  <td>
                    <strong>{item.counterpart}</strong>
                    <p>{item.reason}</p>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {visible.length === 0 ? (
          <p role="status">
            No mappings match this filter. Clear the filter to see the complete
            inventory.
          </p>
        ) : null}
      </details>
    </section>
  );
}
