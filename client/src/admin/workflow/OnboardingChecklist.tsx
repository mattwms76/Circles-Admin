// Author: Grok
import * as React from "react";
import { Check, Circle } from "lucide-react";
import { onboardingStepsFor } from "@shared/workflow/preferences";
import { useGuardedNavigation } from "../navigation-guard";
import { useOptionalWorkflow, useWorkflow } from "./WorkflowProvider";

/** Renders nothing outside the provider, so isolated page tests are unaffected. */
export function OnboardingChecklist() {
  return useOptionalWorkflow() ? <Checklist /> : null;
}

function Checklist() {
  const workflow = useWorkflow();
  const navigate = useGuardedNavigation();
  const headingId = React.useId();
  const { preferences } = workflow;
  if (!workflow.preferencesReady || preferences.onboardingDismissed)
    return null;
  const steps = onboardingStepsFor(workflow.role);
  const done = new Set(preferences.onboardingDone);
  const remaining = steps.filter(step => !done.has(step.key));
  if (remaining.length === 0) return null;
  return (
    <section className="panel wf-panel" aria-labelledby={headingId}>
      <div className="panel-head">
        <div>
          <h2 id={headingId}>Getting started</h2>
          <p>
            {steps.length - remaining.length} of {steps.length} done. This is
            tailored to your role and only you can see it.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() =>
            void workflow.savePreferences({ onboardingDismissed: true })
          }
        >
          Dismiss
        </button>
      </div>
      <ol className="wf-steps">
        {steps.map(step => (
          <li key={step.key} data-done={done.has(step.key)}>
            {done.has(step.key) ? (
              <Check size={16} aria-label="Done" />
            ) : (
              <Circle size={16} aria-label="Not done yet" />
            )}
            <div>
              <strong>{step.label}</strong>
              <p className="table-note">{step.detail}</p>
              {step.page && !done.has(step.key) ? (
                <button
                  type="button"
                  className="text-link"
                  onClick={() =>
                    navigate(step.page === "overview" ? "/" : `/${step.page}`)
                  }
                >
                  Open
                </button>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
