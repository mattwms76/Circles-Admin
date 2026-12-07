// Author: Grok
import * as React from "react";
import type { NoteSubjectKind } from "@shared/workflow/notes";
import { NUMERIC_ID } from "@shared/workflow/text";
import { useOptionalWorkflow } from "./WorkflowProvider";
import { NotesPanel } from "./NotesPanel";
import { StrikeSummaryBlock } from "./StrikeSummaryBlock";
import { AppealOversight } from "./AppealOversight";
import { WatchlistFlags } from "./WatchlistFlags";

export interface RecordWorkflowProps {
  kind: NoteSubjectKind;
  /** Canonical numeric id of the record. Anything else renders nothing. */
  id: string;
  /** Text to scan against the watchlist, such as a post body. */
  text?: string;
  /** Show second-reviewer oversight, for removed posts. */
  appealReviewable?: boolean;
}

/**
 * The context that travels with a record: watchlist flags, recent history for a
 * person, appeal oversight for a removed post, and operator notes. Rendered only
 * inside the workflow provider and only for a well-formed id, so a malformed or
 * missing id can never address another record's notes.
 */
export function RecordWorkflow({
  kind,
  id,
  text,
  appealReviewable = false,
}: RecordWorkflowProps) {
  const workflow = useOptionalWorkflow();
  if (!workflow || !NUMERIC_ID.test(id)) return null;
  return (
    <div className="wf-record" data-testid="record-workflow">
      {text ? <WatchlistFlags text={text} /> : null}
      {kind === "user" ? <StrikeSummaryBlock userId={id} /> : null}
      {kind === "post" && appealReviewable ? (
        <AppealOversight postId={id} />
      ) : null}
      <NotesPanel key={`${kind}:${id}`} kind={kind} id={id} />
    </div>
  );
}
