// Author: Grok
import * as React from "react";
import {
  REASON_KINDS,
  templatesFor,
  type ReasonKind,
} from "@shared/workflow/reasons";
import { useOptionalWorkflow, useResource } from "./WorkflowProvider";

const KIND_LABEL: Record<ReasonKind, string> = {
  removal: "removal",
  dismissal: "dismissal",
  suspension: "suspension",
  restoration: "restoration",
};

/**
 * A "use a saved reason" menu that fills the reason box. It only inserts text:
 * the operator can still edit it, and what they confirm is what is recorded. When
 * the reasons cannot be loaded the box simply works as before.
 */
export function ReasonPicker({
  kind,
  onPick,
}: {
  kind: ReasonKind;
  onPick: (body: string) => void;
}) {
  const workflow = useOptionalWorkflow();
  const reasons = useResource(
    workflow ? () => workflow.client.listReasons() : null,
    `${workflow?.mode}:${workflow?.role}`
  );
  const selectId = React.useId();
  if (!workflow || !(REASON_KINDS as readonly string[]).includes(kind))
    return null;
  const choices = templatesFor(reasons.data ?? [], kind);
  if (choices.length === 0) return null;
  return (
    <div className="field">
      <label className="field-label" htmlFor={selectId}>
        Use a saved {KIND_LABEL[kind]} reason
      </label>
      <select
        id={selectId}
        className="input"
        value=""
        onChange={event => {
          const chosen = choices.find(item => item.id === event.target.value);
          if (chosen) onPick(chosen.body);
        }}
      >
        <option value="">Choose a reason to fill the box…</option>
        {choices.map(item => (
          <option key={item.id} value={item.id}>
            {item.title}
          </option>
        ))}
      </select>
    </div>
  );
}
