// Author: Grok
import * as React from "react";
import { toast } from "sonner";
import { PAGE_TITLES } from "@shared/admin";
import { canSeePage } from "@shared/workflow/commands";
import {
  DENSITIES,
  LANDING_PAGES,
  QUEUE_STATUSES,
  type OperatorPreferences,
} from "@shared/workflow/preferences";
import { useWorkflow } from "./WorkflowProvider";
import { messageOf } from "./format";

const QUEUE_LABEL: Record<(typeof QUEUE_STATUSES)[number], string> = {
  open: "Open",
  actioned: "Acted on",
  dismissed: "Dismissed",
};

/**
 * Private to the operator. These settings change how the console looks and where
 * it starts; they never change what the operator is allowed to do.
 */
export function PreferencesPanel() {
  const workflow = useWorkflow();
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState("");
  const ids = {
    density: React.useId(),
    queue: React.useId(),
    landing: React.useId(),
  };
  const { preferences } = workflow;

  async function save(patch: Partial<OperatorPreferences>) {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      await workflow.savePreferences(patch);
      toast.success("Preference saved");
    } catch (cause) {
      setError(messageOf(cause, "That preference could not be saved."));
    } finally {
      setPending(false);
    }
  }

  const landing = LANDING_PAGES.filter(page => canSeePage(workflow.role, page));
  return (
    <div className="wf-form" data-testid="preferences-panel">
      <label className="field-label" htmlFor={ids.density}>
        Density
      </label>
      <select
        id={ids.density}
        className="input"
        value={preferences.density}
        disabled={pending}
        onChange={event =>
          void save({
            density: event.target.value as OperatorPreferences["density"],
          })
        }
      >
        {DENSITIES.map(value => (
          <option key={value} value={value}>
            {value === "compact" ? "Compact" : "Comfortable"}
          </option>
        ))}
      </select>
      <label className="field-label" htmlFor={ids.queue}>
        Safety queue starts on
      </label>
      <select
        id={ids.queue}
        className="input"
        value={preferences.defaultQueue}
        disabled={pending}
        onChange={event =>
          void save({
            defaultQueue: event.target
              .value as OperatorPreferences["defaultQueue"],
          })
        }
      >
        {QUEUE_STATUSES.map(value => (
          <option key={value} value={value}>
            {QUEUE_LABEL[value]}
          </option>
        ))}
      </select>
      <label className="field-label" htmlFor={ids.landing}>
        Open the console on
      </label>
      <select
        id={ids.landing}
        className="input"
        value={
          landing.includes(preferences.landingPage)
            ? preferences.landingPage
            : "overview"
        }
        disabled={pending}
        onChange={event =>
          void save({
            landingPage: event.target
              .value as OperatorPreferences["landingPage"],
          })
        }
      >
        {landing.map(page => (
          <option key={page} value={page}>
            {PAGE_TITLES[page]}
          </option>
        ))}
      </select>
      {preferences.onboardingDismissed ? (
        <button
          type="button"
          className="btn btn-ghost"
          disabled={pending}
          onClick={() => void save({ onboardingDismissed: false })}
        >
          Show the getting-started checklist again
        </button>
      ) : null}
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
      <p className="table-note">
        Preferences are saved for you only
        {workflow.mode === "demo" ? " in this browser" : ""} and never change
        your permissions.
      </p>
    </div>
  );
}
