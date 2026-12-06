import * as React from "react";
import type { AdminSnapshot } from "@shared/admin";
import type { MobileTable, NativeAction } from "@shared/parity";
import { ConfirmDialog } from "@/admin/ui";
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
  actionDescription,
  removalHolds,
  actionLabel,
  asciiCaseFold,
  codePointLength,
  positiveInteger,
  stringValue,
  type NativeActionType,
  type Row,
} from "./model";

/**
 * The editor for one write to source data. Each action gets its own fields and
 * validation, and every irreversible path goes through a second confirmation.
 * The request id is pinned to the payload so a retry replays one action rather
 * than applying it twice.
 */
export function NativeActionEditor({
  open,
  onOpenChange,
  action,
  row,
  table,
  scope,
  actor,
  onApply,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  action: NativeActionType | null;
  row: Row | null;
  table: MobileTable;
  scope: string;
  actor: AdminSnapshot["actor"];
  onApply: (action: NativeAction, requestId: string) => Promise<void>;
}) {
  const [name, setName] = React.useState("");
  const [handle, setHandle] = React.useState("");
  const [bio, setBio] = React.useState("");
  const [welcomeMessage, setWelcomeMessage] = React.useState("");
  const [rules, setRules] = React.useState<string[]>([]);
  const [pinnedPostId, setPinnedPostId] = React.useState("");
  const [role, setRole] = React.useState<"member" | "moderator">("member");
  const [resolution, setResolution] = React.useState<"keep" | "remove">("keep");
  const [moderationNote, setModerationNote] = React.useState("");
  const [productValue, setProductValue] = React.useState(false);
  const [formError, setFormError] = React.useState("");
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const confirmationIdentity = JSON.stringify([
    actor.operatorId ?? actor.id,
    actor.id,
    actor.role,
    table,
    scope,
    action,
    row,
  ]);
  const contextRef = React.useRef({ identity: confirmationIdentity, open });
  contextRef.current = { identity: confirmationIdentity, open };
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

  React.useEffect(() => {
    if (!open || !row || !action) return;
    setName(stringValue(row, "name"));
    setHandle(stringValue(row, "handle"));
    setBio(stringValue(row, "bio"));
    setWelcomeMessage(stringValue(row, "welcomeMessage"));
    const existingRules = row.rules;
    setRules(
      Array.isArray(existingRules)
        ? existingRules.map(item => String(item))
        : []
    );
    setPinnedPostId(positiveInteger(row.pinnedPostId));
    setRole(stringValue(row, "role") === "moderator" ? "moderator" : "member");
    setResolution("keep");
    setModerationNote("");
    setProductValue(
      action === "user.verification"
        ? row.operatorVerified === true
        : row.paused === true
    );
    setFormError("");
    setConfirmOpen(false);
    payloadRef.current = null;
  }, [action, open, row, table, scope, actor.id, actor.operatorId, actor.role]);

  if (!action || !row) return null;

  // The profile projection intentionally excludes its internal profile ID. The
  // active native contract names this exact returned userId as its "profile
  // user identifier", so it is the allowed profile.correct target.
  const rowId =
    positiveInteger(row.id) ||
    (table === "profiles" ? positiveInteger(row.userId) : "");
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
    if (
      (action === "user.suspend" ||
        action === "user.unsuspend" ||
        action === "user.verification") &&
      !targetUserId
    )
      return "This returned row has no valid account ID.";
    if (action === "user.verification") {
      if (typeof row?.operatorVerified !== "boolean")
        return "The operator-approved badge state is unavailable on this source.";
      if (targetUserId === actor.id)
        return "You cannot approve your own operator badge.";
    }
    if (
      action === "circle.pause" &&
      (table !== "circles" || typeof row?.paused !== "boolean")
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
    if (!error) setConfirmOpen(true);
  }

  function changeConfirmationOpen(nextOpen: boolean) {
    if (
      mountedRef.current &&
      contextRef.current.identity === confirmationIdentity
    )
      setConfirmOpen(nextOpen);
  }

  async function confirm(reason: string) {
    const confirmationContext = contextRef.current;
    const sourceAction = buildAction(reason);
    const signature = JSON.stringify(sourceAction);
    const requestId =
      payloadRef.current?.signature === signature
        ? payloadRef.current.requestId
        : crypto.randomUUID();
    payloadRef.current = { signature, requestId };
    await onApply(sourceAction, requestId);
    if (
      !mountedRef.current ||
      !contextRef.current.open ||
      contextRef.current.identity !== confirmationContext.identity
    )
      return;
    onOpenChange(false);
  }

  const confirmationDescription =
    action === "moderation.resolve" && resolution === "remove"
      ? removalHolds(row)
        ? "This places the source post on a 90-day hold. It is hidden from everyone at once; during the hold the author can appeal and an admin can restore it. After 90 days it is permanently deleted with its media, unless an appeal is still pending. Confirm only after reviewing the displayed source case."
        : "This removes the source post and cascades deletion. It is irreversible and there is no restore action. Confirm only after reviewing the displayed source case."
      : action === "stream.forceEnd"
        ? "This disruptive source operation immediately ends the displayed live stream for hosts and viewers."
        : action === "user.suspend"
          ? "This suspends the member. Their live streams end and their open reports are closed as actioned. You will be asked to re-verify first."
          : action === "post.takedown"
            ? "This hides the post everywhere while keeping the row as safety evidence, and closes open reports on it as actioned. You will be asked to re-verify first."
            : action === "user.verification"
              ? "This changes only the public operator-approved badge, not authentication, KYC, age or roles. The source independently checks current authority and refuses self-approval. You will be asked to re-verify first."
              : action === "circle.pause"
                ? productValue
                  ? "This blocks new posts, comments and live activity in this circle and ends its current source streams. Authorized reads and membership remain. Provider room cleanup is best effort after commit. You will be asked to re-verify first."
                  : "This allows new circle activity again, subject to existing permissions and platform controls. Ended streams and removed content do not return. You will be asked to re-verify first."
                : "This source-backed action is independently authorized by the backend for the exact row, scope, and current operator.";

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="drawer drawer-content parity-action-dialog">
          <DialogHeader>
            <DialogTitle>{actionLabel(action)}</DialogTitle>
            <DialogDescription>
              {actionDescription(action, row)}
            </DialogDescription>
          </DialogHeader>
          <div className="note-box parity-action-context">
            <strong>Source target</strong>: {table} #{rowId || "unavailable"}
            {circleId ? ` · circle ${circleId}` : ""}
            {scope ? ` · requested scope ${scope}` : ""}
            <br />
            <strong>Current operator</strong>: {actor.name} ({actor.role}).
            Backend scope checks may reject this action; console role alone does
            not grant native circle authority.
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
                    onChange={event =>
                      setResolution(event.target.value as "keep" | "remove")
                    }
                  >
                    <option value="keep">keep</option>
                    <option value="remove">
                      {removalHolds(row)
                        ? "remove — 90-day hold, then deleted"
                        : "remove — irreversible cascade, no restore"}
                    </option>
                  </select>
                  <span className="field-help">
                    Current source case status: {sourceStatus || "unavailable"}.
                    Valid source statuses are open, kept, and removed.
                  </span>
                </label>
                <label className="field">
                  <span className="field-label">
                    Resolution note (optional)
                  </span>
                  <textarea
                    className="input"
                    value={moderationNote}
                    onChange={event => setModerationNote(event.target.value)}
                    maxLength={1000}
                    aria-describedby="moderation-note-help"
                  />
                  <span id="moderation-note-help" className="field-help">
                    Optional source decision note. Whitespace becomes blank; use
                    at most 500 Unicode code points.
                  </span>
                </label>
              </>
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
                onClick={() => onOpenChange(false)}
              >
                Cancel
              </button>
              <button
                className={`btn ${action === "stream.forceEnd" || (action === "moderation.resolve" && resolution === "remove") ? "btn-danger" : "btn-primary"}`}
                type="submit"
              >
                Review source action
              </button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      {action === "moderation.resolve" ? (
        <ModerationConfirmationDialog
          key={confirmationIdentity}
          open={confirmOpen}
          onOpenChange={changeConfirmationOpen}
          description={confirmationDescription}
          note={moderationNote.trim()}
          remove={resolution === "remove"}
          holds={removalHolds(row)}
          onConfirm={() => confirm(moderationNote.trim())}
        />
      ) : (
        <ConfirmDialog
          key={confirmationIdentity}
          open={confirmOpen}
          onOpenChange={changeConfirmationOpen}
          title={`Confirm ${actionLabel(action).toLowerCase()}?`}
          description={confirmationDescription}
          confirmLabel="Apply source action"
          danger={
            action === "stream.forceEnd" || action === "membership.remove"
          }
          onConfirm={confirm}
        />
      )}
    </>
  );
}
