import * as React from "react";
import type { AdminSnapshot } from "@shared/admin";
import {
  canNativeAct,
  type MobileTable,
  type NativeAction,
} from "@shared/parity";
import { ConfirmDialog } from "@/admin/ui";
import { ReasonPicker } from "@/admin/workflow/ReasonPicker";
import type { ReasonKind } from "@shared/workflow/reasons";
import { useNativeStepUpPending } from "@/admin/native-step-up";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ModerationConfirmationDialog } from "./moderation-confirmation-dialog";
import {
  moderationConsequence,
  nativeActionReview,
  nativeFinalLabel,
  sourceRemovalMode,
} from "./native-action-review";
import {
  actionDescription,
  actionLabel,
  asciiCaseFold,
  codePointLength,
  positiveInteger,
  stringValue,
  type NativeActionType,
  type Row,
} from "./model";

const REASON_FOR_ACTION: Partial<Record<string, ReasonKind>> = {
  "post.takedown": "removal",
  "post.restore": "restoration",
  "user.suspend": "suspension",
  "user.unsuspend": "restoration",
};

export interface NativeActionEditorProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  action: NativeActionType | null;
  row: Row | null;
  table: MobileTable;
  scope: string;
  actor: AdminSnapshot["actor"];
  onApply: (action: NativeAction, requestId: string) => Promise<void>;
}

/**
 * Context changes unmount sensitive drafts immediately, without a dismissal
 * guard. Parent mount keys additionally own connection/authority boundaries.
 */
export function NativeActionEditor(props: NativeActionEditorProps) {
  if (!props.open || !props.action || !props.row) return null;
  if (!canNativeAct(props.actor.role, props.action)) return null;
  const recordId = props.table === "profiles" ? props.row.userId : props.row.id;
  const key = JSON.stringify([
    props.actor.operatorId ?? props.actor.id,
    props.actor.id,
    props.actor.role,
    props.table,
    props.scope,
    props.action,
    recordId,
    props.row.circleId,
    props.row.userId,
  ]);
  return (
    <NativeActionDraft
      key={key}
      {...props}
      action={props.action}
      row={props.row}
    />
  );
}

/** One modal with edit/review/discard stages; payload-bound IDs survive retry. */
function NativeActionDraft({
  open,
  onOpenChange,
  action,
  row,
  table,
  scope,
  actor,
  onApply,
}: NativeActionEditorProps & { action: NativeActionType; row: Row }) {
  const [name, setName] = React.useState(() => stringValue(row, "name"));
  const [handle, setHandle] = React.useState(() => stringValue(row, "handle"));
  const [bio, setBio] = React.useState(() => stringValue(row, "bio"));
  const [welcomeMessage, setWelcomeMessage] = React.useState(() =>
    stringValue(row, "welcomeMessage")
  );
  const [rules, setRules] = React.useState<string[]>(() =>
    Array.isArray(row.rules) ? row.rules.map(String) : []
  );
  const [pinnedPostId, setPinnedPostId] = React.useState(() =>
    positiveInteger(row.pinnedPostId)
  );
  const [role, setRole] = React.useState<"member" | "moderator">(() =>
    stringValue(row, "role") === "moderator" ? "moderator" : "member"
  );
  const [resolution, setResolution] = React.useState<"keep" | "remove">("keep");
  const [moderationNote, setModerationNote] = React.useState("");
  const [productValue, setProductValue] = React.useState(() =>
    action === "user.verification"
      ? row.operatorVerified === true
      : row.paused === true
  );
  const [formError, setFormError] = React.useState("");
  const [confirmationError, setConfirmationError] = React.useState("");
  const [stage, setStage] = React.useState<"edit" | "review" | "discard">(
    "edit"
  );
  const [auditReason, setAuditReason] = React.useState("");
  const [cohostUserId, setCohostUserId] = React.useState("");
  const [pending, setPending] = React.useState(false);
  const stepUpPending = useNativeStepUpPending();
  const contentRef = React.useRef<HTMLDivElement>(null);
  const mountedRef = React.useRef(true);
  const payloadRef = React.useRef<{
    signature: string;
    requestId: string;
  } | null>(null);

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  React.useLayoutEffect(() => {
    const content = contentRef.current;
    const target =
      content?.querySelector<HTMLElement>(
        stage === "discard"
          ? "[data-keep-editing]"
          : "textarea:not(:disabled), input:not(:disabled), select:not(:disabled), [data-stage-focus]"
      ) ?? content?.querySelector<HTMLElement>("[data-review-title]");
    target?.focus();
  }, [stage, stepUpPending]);

  // The profile projection intentionally excludes its internal profile ID. The
  // active native contract names this exact returned userId as its "profile
  // user identifier", so it is the allowed profile.correct target.
  const rowId =
    table === "profiles"
      ? positiveInteger(row.userId)
      : positiveInteger(row.id);
  // Users directory rows expose the account as id; membership rows expose
  // their own id separately from the member's userId. Never interchange them.
  const targetUserId =
    action === "user.suspend" ||
    action === "user.unsuspend" ||
    action === "user.verification"
      ? table === "users"
        ? positiveInteger(row.id)
        : ""
      : positiveInteger(row.userId);
  const circleId =
    positiveInteger(row.circleId) || (table === "circles" ? rowId : "");
  const sourceStatus = stringValue(row, "status");
  const sourceRole = stringValue(row, "role");
  const mode = sourceRemovalMode(row);
  const proposedAction = buildAction(
    action === "moderation.resolve" ? moderationNote.trim() : auditReason.trim()
  );
  const initialSignature = React.useRef(JSON.stringify(proposedAction));
  const dirty = JSON.stringify(proposedAction) !== initialSignature.current;
  const review = nativeActionReview({
    action: proposedAction,
    row,
    table,
    scope,
    actor,
  });

  function dismiss() {
    if (pending) return;
    if (stage !== "edit") setStage("edit");
    else if (dirty) setStage("discard");
    else onOpenChange(false);
  }

  function validate() {
    if (!rowId) return "This returned row has no valid source ID.";
    if (action?.startsWith("membership.") && !targetUserId)
      return "This membership has no valid mobile user ID.";
    if (
      [
        "circle.home",
        "circle.pin",
        "circle.pause",
        "membership.approve",
        "membership.role",
        "membership.remove",
        "moderation.resolve",
      ].includes(action ?? "") &&
      !circleId
    ) {
      return "This returned row has no valid circle scope.";
    }
    if (
      ["circles", "memberships", "moderationCases"].includes(table) &&
      scope &&
      scope !== circleId
    ) {
      return "The requested circle scope does not match this returned source row.";
    }
    if (table === "streams" && scope && scope !== rowId) {
      return "The requested stream scope does not match this returned source row.";
    }
    if (action === "profile.correct") {
      if (!name.trim() || !handle.trim())
        return "Name and handle are required.";
      if (
        name.trim().length > 120 ||
        handle.trim().length > 48 ||
        bio.trim().length > 2000
      )
        return "Profile values exceed the source character limits.";
      if (
        handle.trim().length < 2 ||
        !/^@?[a-zA-Z0-9_.-]+$/.test(handle.trim())
      ) {
        return "Handle must contain 2–48 ASCII letters, digits, underscores, periods, or hyphens, with at most one leading @.";
      }
    }
    if (action === "circle.home") {
      if (codePointLength(welcomeMessage.trim()) > 2000)
        return "Welcome text must be 2,000 code points or fewer.";
      if (rules.length > 10) return "A circle can have at most 10 rules.";
      const normalized = new Set<string>();
      for (const rule of rules) {
        const trimmed = rule.trim();
        if (!trimmed || codePointLength(trimmed) > 300)
          return "Every rule must contain 1–300 code points.";
        if (/[\r\n]/.test(rule))
          return "Rules must remain on one line; line breaks are not permitted.";
        const key = asciiCaseFold(trimmed);
        if (normalized.has(key)) return "Rules must be unique, ignoring case.";
        normalized.add(key);
      }
    }
    if (
      action === "circle.pin" &&
      pinnedPostId &&
      !positiveInteger(pinnedPostId)
    )
      return "Pinned post ID must be a positive integer or blank to clear it.";
    if (action === "membership.approve" && sourceRole !== "pending")
      return "Only a source membership with role pending can be approved.";
    if (
      action === "membership.role" &&
      !["member", "moderator"].includes(sourceRole)
    )
      return "Only a source member or moderator can receive this role change.";
    if (action === "moderation.resolve" && sourceStatus !== "open")
      return "Only a source moderation case with status open can be resolved.";
    if (
      action === "moderation.resolve" &&
      codePointLength(moderationNote.trim()) > 500
    ) {
      return "Resolution note must contain at most 500 code points.";
    }
    if (action === "stream.forceEnd" && sourceStatus !== "live")
      return "Only a source stream with status live can be force-ended.";
    if (action === "stream.removeCohost" && sourceStatus !== "live")
      return "Only a source stream with status live can lose a co-host.";
    if (action === "stream.removeCohost" && !positiveInteger(cohostUserId))
      return "Co-host user ID must be a positive integer.";
    if (
      (action === "user.suspend" ||
        action === "user.unsuspend" ||
        action === "user.verification") &&
      !targetUserId
    )
      return "This returned row has no valid account ID.";
    if (action === "user.verification") {
      if (typeof row.operatorVerified !== "boolean")
        return "The operator-approved badge state is unavailable on this source.";
      if (targetUserId === actor.id)
        return "You cannot approve your own operator badge.";
    }
    if (
      action === "circle.pause" &&
      (table !== "circles" || typeof row.paused !== "boolean")
    )
      return "The circle activity state is unavailable on this source.";
    return "";
  }

  function buildAction(note: string): NativeAction {
    switch (action) {
      case "profile.correct":
        return {
          type: action,
          id: rowId,
          value: { name: name.trim(), handle: handle.trim(), bio: bio.trim() },
          note,
        };
      case "circle.home":
        return {
          type: action,
          circleId,
          value: { welcomeMessage, rules: rules.map(rule => rule.trim()) },
          note,
        };
      case "circle.pin":
        return { type: action, circleId, value: pinnedPostId || null, note };
      case "membership.approve":
        return { type: action, circleId, userId: targetUserId, note };
      case "membership.role":
        return {
          type: action,
          circleId,
          userId: targetUserId,
          value: role,
          note,
        };
      case "membership.remove":
        return { type: action, circleId, userId: targetUserId, note };
      case "moderation.resolve":
        return { type: action, circleId, id: rowId, value: resolution, note };
      case "stream.forceEnd":
      case "post.takedown":
      case "post.restore":
        return { type: action, id: rowId, note };
      case "stream.removeCohost":
        return { type: action, id: rowId, userId: cohostUserId, note };
      case "user.suspend":
      case "user.unsuspend":
        return { type: action, userId: targetUserId, note };
      case "user.verification":
        return {
          type: action,
          userId: targetUserId,
          value: productValue,
          note,
        };
      case "circle.pause":
        return { type: action, circleId, value: productValue, note };
      default:
        throw new Error("No native source action is selected.");
    }
  }

  function beginConfirmation(event: React.FormEvent) {
    event.preventDefault();
    const error = validate();
    setFormError(error);
    setConfirmationError("");
    if (!error) setStage("review");
  }

  async function confirm(reason: string) {
    const error = validate();
    if (error) throw new Error(error);
    const sourceAction = buildAction(reason);
    const signature = JSON.stringify(sourceAction);
    const requestId =
      payloadRef.current?.signature === signature
        ? payloadRef.current.requestId
        : crypto.randomUUID();
    payloadRef.current = { signature, requestId };
    await onApply(sourceAction, requestId);
    if (mountedRef.current) onOpenChange(false);
  }

  return (
    <Dialog
      open={open && !stepUpPending}
      onOpenChange={next => {
        if (!next) dismiss();
      }}
    >
      <DialogContent
        ref={contentRef}
        className="drawer drawer-content parity-action-dialog"
        showCloseButton={!pending}
        onCloseAutoFocus={event => {
          if (stepUpPending) event.preventDefault();
        }}
        onEscapeKeyDown={event => {
          if (pending) event.preventDefault();
        }}
        onInteractOutside={event => {
          if (pending) event.preventDefault();
        }}
      >
        {stage === "edit" ? (
          <>
            <DialogHeader>
              <DialogTitle>{actionLabel(action)}</DialogTitle>
              <DialogDescription>
                {action === "moderation.resolve"
                  ? "Resolve this exact open source case with keep or remove. The final review repeats the source-reported removal consequence."
                  : actionDescription(action, row)}
              </DialogDescription>
            </DialogHeader>
            <div className="note-box parity-action-context">
              <strong>Source target</strong>: {table} #{rowId || "unavailable"}
              {circleId ? ` · circle ${circleId}` : ""}
              {scope ? ` · requested scope ${scope}` : ""}
              <br />
              <strong>Current operator</strong>: {actor.name} ({actor.role}, ID{" "}
              {actor.operatorId ?? actor.id}). Backend scope checks may reject
              this action; console role alone does not grant native circle
              authority.
            </div>
            <form onSubmit={beginConfirmation}>
              {action === "user.verification" || action === "circle.pause" ? (
                <label className="field">
                  <span className="field-label">
                    {action === "user.verification"
                      ? "Operator-approved badge"
                      : "Circle activity"}
                  </span>
                  <select
                    className="input"
                    aria-label={
                      action === "user.verification"
                        ? "Operator-approved badge"
                        : "Circle activity"
                    }
                    value={String(productValue)}
                    onChange={event =>
                      setProductValue(event.target.value === "true")
                    }
                  >
                    <option value="false">
                      {action === "user.verification" ? "No badge" : "Active"}
                    </option>
                    <option value="true">
                      {action === "user.verification"
                        ? "Operator-approved badge"
                        : "Paused"}
                    </option>
                  </select>
                </label>
              ) : null}
              {action === "profile.correct" ? (
                <>
                  <label className="field">
                    <span className="field-label">Public name</span>
                    <input
                      className="input"
                      value={name}
                      onChange={event => setName(event.target.value)}
                      maxLength={120}
                      required
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">Public handle</span>
                    <input
                      className="input"
                      value={handle}
                      onChange={event => setHandle(event.target.value)}
                      maxLength={48}
                      required
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">Public bio</span>
                    <textarea
                      className="input"
                      value={bio}
                      onChange={event => setBio(event.target.value)}
                      maxLength={2000}
                    />
                  </label>
                </>
              ) : null}
              {action === "circle.home" ? (
                <>
                  <label className="field">
                    <span className="field-label">Welcome text</span>
                    <textarea
                      className="input"
                      value={welcomeMessage}
                      onChange={event => setWelcomeMessage(event.target.value)}
                      maxLength={4000}
                      aria-label="Welcome text"
                    />
                    <span className="field-help">
                      {codePointLength(welcomeMessage)}/2000 code points
                    </span>
                  </label>
                  <fieldset className="field parity-rules-field">
                    <legend className="field-label">Rules</legend>
                    <span className="field-help">
                      Up to 10 Unicode rules, one line each, maximum 300 code
                      points. Duplicate checks fold ASCII A–Z only and preserve
                      Unicode exactly.
                    </span>
                    {rules.map((rule, index) => (
                      <div className="parity-rule-row" key={index}>
                        <input
                          className="input"
                          value={rule}
                          maxLength={600}
                          aria-label={`Rule ${index + 1}`}
                          onChange={event =>
                            setRules(current =>
                              current.map((item, itemIndex) =>
                                itemIndex === index ? event.target.value : item
                              )
                            )
                          }
                        />
                        <button
                          className="btn btn-ghost"
                          type="button"
                          onClick={() =>
                            setRules(current =>
                              current.filter(
                                (_, itemIndex) => itemIndex !== index
                              )
                            )
                          }
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                    <button
                      className="btn btn-secondary"
                      type="button"
                      disabled={rules.length >= 10}
                      onClick={() => setRules(current => [...current, ""])}
                    >
                      Add rule
                    </button>
                  </fieldset>
                </>
              ) : null}
              {action === "circle.pin" ? (
                <label className="field">
                  <span className="field-label">Pinned post ID</span>
                  <input
                    className="input"
                    inputMode="numeric"
                    value={pinnedPostId}
                    aria-label="Pinned post ID"
                    onChange={event =>
                      setPinnedPostId(event.target.value.replace(/\D/g, ""))
                    }
                    placeholder="Leave blank to clear"
                  />
                  <span className="field-help">
                    The backend verifies the selected post belongs to this exact
                    circle.
                  </span>
                </label>
              ) : null}
              {action === "membership.role" ? (
                <label className="field">
                  <span className="field-label">Source membership role</span>
                  <select
                    className="input"
                    value={role}
                    onChange={event =>
                      setRole(event.target.value as "member" | "moderator")
                    }
                  >
                    <option value="member">member</option>
                    <option value="moderator">moderator</option>
                  </select>
                </label>
              ) : null}
              {action === "moderation.resolve" ? (
                <>
                  <label className="field">
                    <span className="field-label">Source resolution</span>
                    <select
                      className="input"
                      value={resolution}
                      aria-label="Source resolution"
                      onChange={event =>
                        setResolution(event.target.value as "keep" | "remove")
                      }
                    >
                      <option value="keep">keep</option>
                      <option value="remove">
                        {mode === "hold"
                          ? "remove — 90-day hold, then deleted"
                          : mode === "delete"
                            ? "remove — irreversible cascade, no restore"
                            : "remove — source mode unspecified"}
                      </option>
                    </select>
                    <span className="field-help">
                      Current source case status:{" "}
                      {sourceStatus || "unavailable"}. Valid source statuses are
                      open, kept, and removed.
                    </span>
                  </label>
                  <ReasonPicker
                    kind={resolution === "remove" ? "removal" : "dismissal"}
                    onPick={setModerationNote}
                  />
                  <label className="field">
                    <span className="field-label">
                      Resolution note (optional)
                    </span>
                    <textarea
                      className="input"
                      value={moderationNote}
                      onChange={event => setModerationNote(event.target.value)}
                      maxLength={1000}
                      aria-label="Resolution note (optional)"
                      aria-describedby="moderation-note-help"
                    />
                    <span id="moderation-note-help" className="field-help">
                      Optional source decision note. Whitespace becomes blank;
                      use at most 500 Unicode code points.
                    </span>
                  </label>
                </>
              ) : null}
              {action === "stream.removeCohost" ? (
                <label className="field">
                  <span className="field-label">Co-host user ID</span>
                  <input
                    className="input"
                    inputMode="numeric"
                    value={cohostUserId}
                    onChange={event => setCohostUserId(event.target.value)}
                    aria-label="Co-host user ID"
                  />
                  <span className="field-help">
                    Removes this co-host only. The broadcast and the primary
                    host stay up.
                  </span>
                </label>
              ) : null}
              {action === "membership.approve" ||
              action === "membership.remove" ||
              action === "stream.forceEnd" ? (
                <p className="page-note">
                  No mutable values are accepted for this source operation.
                </p>
              ) : null}
              {formError ? (
                <p className="field-error" role="alert">
                  {formError}
                </p>
              ) : null}
              <DialogFooter>
                <button
                  className="btn btn-secondary"
                  type="button"
                  onClick={dismiss}
                >
                  Cancel
                </button>
                <button
                  className={`btn ${action === "stream.forceEnd" || (action === "moderation.resolve" && resolution === "remove") ? "btn-danger" : "btn-primary"}`}
                  type="submit"
                  data-stage-focus
                >
                  Review source action
                </button>
              </DialogFooter>
            </form>
          </>
        ) : null}
        {stage === "review" && action === "moderation.resolve" ? (
          <ModerationConfirmationDialog
            embedded
            open
            onOpenChange={next => {
              if (!next && mountedRef.current) setStage("edit");
            }}
            description={moderationConsequence(resolution === "remove", mode)}
            summary={review}
            note={moderationNote.trim()}
            remove={resolution === "remove"}
            removalMode={mode}
            pending={pending}
            errorValue={confirmationError}
            onErrorChange={message => {
              if (mountedRef.current) setConfirmationError(message);
            }}
            onSubmittingChange={next => {
              if (mountedRef.current) setPending(next);
            }}
            onConfirm={() => confirm(moderationNote.trim())}
          />
        ) : stage === "review" ? (
          <ConfirmDialog
            embedded
            open
            onOpenChange={next => {
              if (!next && mountedRef.current) setStage("edit");
            }}
            title={`Confirm ${actionLabel(action).toLowerCase()}?`}
            description="Review the exact source target and proposed change below before recording the required audit reason."
            summary={review}
            reasonKind={REASON_FOR_ACTION[action]}
            confirmLabel={nativeFinalLabel(proposedAction)}
            cancelLabel="Return to edit"
            reasonValue={auditReason}
            onReasonChange={setAuditReason}
            pending={pending}
            errorValue={confirmationError}
            onErrorChange={message => {
              if (mountedRef.current) setConfirmationError(message);
            }}
            onSubmittingChange={next => {
              if (mountedRef.current) setPending(next);
            }}
            danger={[
              "stream.forceEnd",
              "stream.removeCohost",
              "membership.remove",
              "user.suspend",
              "post.takedown",
            ].includes(action)}
            onConfirm={confirm}
          />
        ) : null}
        {stage === "discard" ? (
          <>
            <DialogHeader>
              <DialogTitle>Discard unsaved action?</DialogTitle>
              <DialogDescription>
                Your changes and audit-note draft have not been applied.
                Discarding clears this draft without sending a source action.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <button
                className="btn btn-secondary"
                type="button"
                data-keep-editing
                onClick={() => setStage("edit")}
              >
                Keep editing
              </button>
              <button
                className="btn btn-danger"
                type="button"
                onClick={() => onOpenChange(false)}
              >
                Discard draft
              </button>
            </DialogFooter>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
