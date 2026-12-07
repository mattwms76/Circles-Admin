// Author: Grok
import * as React from "react";
import { Save, Trash2, UserPlus, UserRoundCog } from "lucide-react";
import type { AdminOperator } from "@shared/admin";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Avatar, Badge, ConfirmDialog, EmptyState } from "@/admin/ui";
import SessionControls from "@/admin/SessionControls";
import { WorkflowTeamPanels } from "@/admin/workflow/WithWorkflow";
import { useControlPage } from "@/admin/useControlPage";
import { teamActionUnavailable } from "./team-action-availability";
import {
  PAGE_SIZE,
  ROLE_DESCRIPTIONS,
  ActionError,
  PageHeader,
  PageProps,
  Pagination,
  SearchField,
  ServerPagination,
  WriteNotice,
  formatDate,
  matches,
  pageItems,
  titleCase,
  toneForStatus,
  useIdentityReset,
  recordParam,
} from "./shared";

type OperatorDraft = {
  name: string;
  email: string;
  openId: string;
  role: AdminOperator["role"];
  note: string;
};
const EMPTY_OPERATOR: OperatorDraft = {
  name: "",
  email: "",
  openId: "",
  role: "moderator",
  note: "",
};

export function TeamPage({
  data,
  search,
  can,
  runAction,
  busy,
  error,
}: PageProps) {
  // A deep link from the audit log names one operator; filter to it rather
  // than opening an editor on arrival.
  const [query, setQuery] = React.useState(() => recordParam() ?? "");
  const [role, setRole] = React.useState<"all" | AdminOperator["role"]>("all");
  const [draft, setDraft] = React.useState<OperatorDraft>(EMPTY_OPERATOR);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [formOpen, setFormOpen] = React.useState(false);
  const [formError, setFormError] = React.useState("");
  const [discardOpen, setDiscardOpen] = React.useState(false);
  const initialDraft = React.useRef<OperatorDraft>(EMPTY_OPERATOR);
  const formContentRef = React.useRef<HTMLDivElement>(null);
  const [revokeId, setRevokeId] = React.useState<string | null>(null);
  const identity = `${data.connection.mode}:${data.actor.id}:${data.actor.operatorId ?? ""}:${data.actor.role}`;
  const identityRef = React.useRef(identity);
  identityRef.current = identity;
  const mountedRef = React.useRef(true);
  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const isLive = data.connection.mode === "live";
  const canReadLiveTeam =
    isLive && (data.actor.role === "owner" || data.actor.role === "admin");
  const controlQuery = React.useMemo(
    () => [search, query].filter(Boolean).join(" "),
    [query, search]
  );
  const teamControl = useControlPage<AdminOperator>({
    active: canReadLiveTeam,
    endpoint: "/api/admin/team",
    actor: data.actor,
    q: controlQuery,
    role,
    pageSize: PAGE_SIZE,
  });
  const reset = React.useCallback(() => {
    setQuery("");
    setRole("all");
    setDraft(EMPTY_OPERATOR);
    setEditingId(null);
    setFormOpen(false);
    setFormError("");
    setDiscardOpen(false);
    setRevokeId(null);
  }, []);
  useIdentityReset(
    reset,
    `${data.actor.id}:${data.actor.operatorId ?? ""}:${data.actor.role}`,
    data.connection.mode
  );
  const filtered = React.useMemo(
    () =>
      data.team.filter(
        operator =>
          (role === "all" || operator.role === role) &&
          matches(
            controlQuery,
            operator.name,
            operator.email,
            operator.openId,
            operator.role,
            operator.status,
            operator.id
          )
      ),
    [controlQuery, data.team, role]
  );
  const pageData = pageItems(filtered, teamControl.page);
  const rows = isLive
    ? canReadLiveTeam
      ? teamControl.items
      : []
    : pageData.items;
  const revokeOperator =
    rows.find(operator => operator.id === revokeId) ?? null;
  const canSave = can("operator.save");
  const canRevoke = can("operator.revoke");
  const loading = canReadLiveTeam && teamControl.state === "loading";
  const controlError = canReadLiveTeam ? teamControl.error : "";
  const provisionReason = teamActionUnavailable({
    action: "provision",
    actor: data.actor,
    connection: data.connection,
    busy,
    allowed: canSave,
  });
  function meaningfulDraft(value: OperatorDraft) {
    return JSON.stringify({
      name: value.name.trim(),
      email: value.email.trim(),
      openId: value.openId.trim(),
      role: value.role,
      note: value.note.trim(),
    });
  }
  const formDirty =
    meaningfulDraft(draft) !== meaningfulDraft(initialDraft.current);
  React.useEffect(() => {
    if (!canSave) {
      setDraft(EMPTY_OPERATOR);
      setFormOpen(false);
      setDiscardOpen(false);
      setEditingId(null);
      setFormError("");
    }
  }, [canSave]);
  React.useEffect(() => {
    if (!canRevoke) setRevokeId(null);
  }, [canRevoke]);
  React.useLayoutEffect(() => {
    if (formOpen && canSave) {
      formContentRef.current
        ?.querySelector<HTMLElement>(
          discardOpen ? "[data-keep-editing]" : "input"
        )
        ?.focus();
    }
  }, [formOpen, discardOpen, canSave]);

  function dismissForm() {
    if (busy) return;
    if (discardOpen) setDiscardOpen(false);
    else if (formDirty) setDiscardOpen(true);
    else {
      setFormOpen(false);
      setDraft(EMPTY_OPERATOR);
    }
  }

  function openProvision(operator?: AdminOperator) {
    setEditingId(operator?.id ?? null);
    setDraft(
      operator
        ? {
            name: operator.name,
            email: operator.email,
            openId: operator.openId,
            role: operator.role,
            note: "",
          }
        : EMPTY_OPERATOR
    );
    initialDraft.current = operator
      ? {
          name: operator.name,
          email: operator.email,
          openId: operator.openId,
          role: operator.role,
          note: "",
        }
      : EMPTY_OPERATOR;
    setFormError("");
    setDiscardOpen(false);
    setFormOpen(true);
  }
  function validateDraft() {
    if (draft.name.trim().length < 2 || draft.name.trim().length > 80)
      return "Enter a name between 2 and 80 characters.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.email.trim()))
      return "Enter a valid operator email address.";
    if (draft.openId.trim().length < 3 || draft.openId.trim().length > 64)
      return "Enter an OpenID between 3 and 64 characters.";
    if (draft.note.trim().length < 5 || draft.note.trim().length > 500)
      return "Enter an audit note between 5 and 500 characters.";
    return "";
  }
  async function submitOperator(event: React.FormEvent) {
    event.preventDefault();
    if (provisionReason) return;
    const validation = validateDraft();
    if (validation) {
      setFormError(validation);
      return;
    }
    const actionIdentity = identity;
    try {
      await runAction({
        type: "operator.save",
        ...(editingId ? { id: editingId } : {}),
        value: {
          name: draft.name.trim(),
          email: draft.email.trim(),
          openId: draft.openId.trim(),
          role: draft.role,
        },
        note: draft.note.trim(),
      });
      if (!mountedRef.current || identityRef.current !== actionIdentity) return;
      if (isLive) teamControl.retry();
      setFormOpen(false);
      setDraft(EMPTY_OPERATOR);
    } catch {
      /* Error is surfaced in the shared page note. */
    }
  }

  return (
    <section className="panel operations-page">
      <PageHeader
        title="Admin team"
        description={
          isLive
            ? "Browse one server-paginated operator page at a time and manage platform-level permissions."
            : "Manage local demo operators and their platform-level permissions."
        }
        data={data}
        count={isLive ? undefined : filtered.length}
        actions={
          <>
            {canReadLiveTeam ? (
              <span className="summary-count">
                Page {teamControl.page} loaded
              </span>
            ) : null}
            <button
              className="btn btn-primary"
              type="button"
              disabled={Boolean(provisionReason)}
              aria-describedby={
                provisionReason ? "team-provision-unavailable" : undefined
              }
              onClick={() => openProvision()}
            >
              <UserPlus aria-hidden="true" size={16} />
              Provision operator
            </button>
            {provisionReason ? (
              <p id="team-provision-unavailable" className="field-help">
                {provisionReason}
              </p>
            ) : null}
          </>
        }
      />
      <WriteNotice data={data} canWrite={canSave || canRevoke} />
      <ActionError error={error} />
      <div className="permission-grid">
        {(Object.keys(ROLE_DESCRIPTIONS) as AdminOperator["role"][]).map(
          role => (
            <article className="permission-card" key={role}>
              <Badge
                tone={
                  role === "owner"
                    ? "coral"
                    : role === "admin"
                      ? "amber"
                      : role === "moderator"
                        ? "green"
                        : "neutral"
                }
              >
                {titleCase(role)}
              </Badge>
              <p>{ROLE_DESCRIPTIONS[role]}</p>
            </article>
          )
        )}
      </div>
      <div className="toolbar">
        <SearchField
          value={query}
          onChange={setQuery}
          label="Search operators by name, email, or OpenID"
        />
        <label className="filter-group">
          <span className="sr-only">Operator role</span>
          <select
            className="input"
            value={role}
            onChange={event =>
              setRole(event.target.value as "all" | AdminOperator["role"])
            }
          >
            <option value="all">All roles</option>
            {(Object.keys(ROLE_DESCRIPTIONS) as AdminOperator["role"][]).map(
              item => (
                <option key={item} value={item}>
                  {titleCase(item)}
                </option>
              )
            )}
          </select>
        </label>
      </div>
      {isLive && !canReadLiveTeam ? (
        <p className="page-note" role="status">
          The live operator directory is available only to owner and admin
          roles. No operator records were requested.
        </p>
      ) : null}
      {loading ? (
        <p className="page-note" role="status">
          Loading the requested operator page…
        </p>
      ) : null}
      {controlError ? (
        <div className="page-note page-note-error" role="alert">
          <p>{controlError}</p>
          <button
            className="btn btn-secondary"
            type="button"
            onClick={teamControl.retry}
          >
            Retry operator page
          </button>
        </div>
      ) : null}
      {rows.length ? (
        <>
          <div className="table-wrap">
            <table className="data-table responsive-table">
              <thead>
                <tr>
                  <th>Operator</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th>Last active</th>
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map(operator => {
                  const editReason = teamActionUnavailable({
                    action: "edit",
                    operator,
                    actor: data.actor,
                    connection: data.connection,
                    busy,
                    allowed: canSave,
                  });
                  const revokeReason = teamActionUnavailable({
                    action: "revoke",
                    operator,
                    actor: data.actor,
                    connection: data.connection,
                    busy,
                    allowed: canRevoke,
                  });
                  const reasonId = `team-action-${operator.id}`;
                  return (
                    <tr key={operator.id}>
                      <td className="primary-cell">
                        <span className="person">
                          <Avatar name={operator.name} size="small" />
                          <span>
                            <strong>{operator.name}</strong>
                            <small>
                              {operator.email} · {operator.openId}
                            </small>
                          </span>
                        </span>
                      </td>
                      <td data-label="Role">
                        <Badge
                          tone={
                            operator.role === "owner"
                              ? "coral"
                              : operator.role === "admin"
                                ? "amber"
                                : operator.role === "moderator"
                                  ? "green"
                                  : "neutral"
                          }
                        >
                          {titleCase(operator.role)}
                        </Badge>
                      </td>
                      <td data-label="Status">
                        <Badge tone={toneForStatus(operator.status)}>
                          {titleCase(operator.status)}
                        </Badge>
                      </td>
                      <td data-label="Last active">
                        {formatDate(operator.lastActiveAt, true)}
                      </td>
                      <td className="action-cell">
                        <button
                          className="btn btn-ghost"
                          type="button"
                          disabled={Boolean(editReason)}
                          aria-describedby={
                            editReason ? `${reasonId}-edit` : undefined
                          }
                          onClick={() => openProvision(operator)}
                        >
                          <UserRoundCog aria-hidden="true" size={16} />
                          Edit
                        </button>
                        <button
                          className="btn btn-danger-quiet"
                          type="button"
                          disabled={Boolean(revokeReason)}
                          aria-describedby={
                            revokeReason ? `${reasonId}-revoke` : undefined
                          }
                          onClick={() => setRevokeId(operator.id)}
                        >
                          <Trash2 aria-hidden="true" size={16} />
                          Revoke
                        </button>
                        {editReason ? (
                          <p id={`${reasonId}-edit`} className="field-help">
                            {editReason}
                          </p>
                        ) : null}
                        {revokeReason ? (
                          <p id={`${reasonId}-revoke`} className="field-help">
                            {revokeReason}
                          </p>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {isLive ? (
            <ServerPagination
              page={teamControl.page}
              hasNext={teamControl.hasNext}
              loading={loading}
              onPageChange={teamControl.setPage}
            />
          ) : (
            <Pagination
              page={pageData.currentPage}
              totalPages={pageData.totalPages}
              count={filtered.length}
              onPageChange={teamControl.setPage}
            />
          )}
        </>
      ) : !loading && !controlError && (!isLive || canReadLiveTeam) ? (
        <EmptyState
          title="No operators match"
          description={
            isLive
              ? "No operators were returned for this server-paginated search."
              : "Try another name, email address, OpenID, or role."
          }
        />
      ) : null}
      <Dialog
        open={formOpen && canSave}
        onOpenChange={next => {
          if (!next) dismissForm();
        }}
      >
        <DialogContent
          ref={formContentRef}
          className="drawer drawer-content"
          showCloseButton={!busy}
          onEscapeKeyDown={event => {
            if (busy) event.preventDefault();
          }}
          onInteractOutside={event => {
            if (busy) event.preventDefault();
          }}
        >
          {discardOpen ? (
            <>
              <DialogHeader>
                <DialogTitle>Discard unsaved operator?</DialogTitle>
                <DialogDescription>
                  The operator changes and audit note have not been saved.
                  Discarding clears this draft.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <button
                  className="btn btn-secondary"
                  type="button"
                  autoFocus
                  data-keep-editing
                  onClick={() => setDiscardOpen(false)}
                >
                  Keep editing
                </button>
                <button
                  className="btn btn-danger"
                  type="button"
                  onClick={() => {
                    setDraft(EMPTY_OPERATOR);
                    setDiscardOpen(false);
                    setFormOpen(false);
                  }}
                >
                  Discard draft
                </button>
              </DialogFooter>
            </>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle>
                  {editingId ? "Update operator" : "Provision operator"}
                </DialogTitle>
                <DialogDescription>
                  Assign a platform role to an authenticated operator. This does
                  not send an invitation.
                </DialogDescription>
              </DialogHeader>
              <ActionError error={error} />
              <form className="form-grid" onSubmit={submitOperator}>
                <label className="field">
                  <span className="field-label">Name</span>
                  <input
                    className="input"
                    value={draft.name}
                    maxLength={80}
                    onChange={event =>
                      setDraft({ ...draft, name: event.target.value })
                    }
                    required
                  />
                </label>
                <label className="field">
                  <span className="field-label">Email</span>
                  <input
                    className="input"
                    type="email"
                    value={draft.email}
                    maxLength={254}
                    onChange={event =>
                      setDraft({ ...draft, email: event.target.value })
                    }
                    required
                  />
                </label>
                <label className="field">
                  <span className="field-label">OpenID</span>
                  <input
                    className="input"
                    value={draft.openId}
                    minLength={3}
                    maxLength={64}
                    onChange={event =>
                      setDraft({ ...draft, openId: event.target.value })
                    }
                    required
                  />
                </label>
                <label className="field">
                  <span className="field-label">Platform role</span>
                  <select
                    className="input"
                    value={draft.role}
                    aria-label="Platform role"
                    onChange={event =>
                      setDraft({
                        ...draft,
                        role: event.target.value as AdminOperator["role"],
                      })
                    }
                  >
                    {(Object.keys(ROLE_DESCRIPTIONS) as AdminOperator["role"][])
                      .filter(role => role !== "owner")
                      .map(role => (
                        <option value={role} key={role}>
                          {titleCase(role)}
                        </option>
                      ))}
                  </select>
                  <small className="muted">
                    {ROLE_DESCRIPTIONS[draft.role]}
                  </small>
                </label>
                <label className="field field-wide">
                  <span className="field-label">Audit note</span>
                  <textarea
                    className="input"
                    rows={3}
                    value={draft.note}
                    minLength={5}
                    maxLength={500}
                    onChange={event =>
                      setDraft({ ...draft, note: event.target.value })
                    }
                    required
                    placeholder="Why this operator access is required."
                  />
                </label>
                {formError ? (
                  <p className="field-error" role="alert">
                    {formError}
                  </p>
                ) : null}
                <DialogFooter>
                  <DialogClose asChild>
                    <button
                      className="btn btn-secondary"
                      type="button"
                      disabled={busy}
                    >
                      Cancel
                    </button>
                  </DialogClose>
                  <button
                    className="btn btn-primary"
                    type="submit"
                    disabled={Boolean(provisionReason)}
                  >
                    <Save aria-hidden="true" size={16} />
                    {editingId ? "Save operator" : "Provision operator"}
                  </button>
                </DialogFooter>
              </form>
            </>
          )}
        </DialogContent>
      </Dialog>
      <SessionControls
        key={`${data.connection.mode}:${data.actor.operatorId ?? data.actor.id}:${data.actor.role}`}
        data={data}
        team
      />
      <WorkflowTeamPanels />
      <ConfirmDialog
        key={`${data.connection.mode}:${data.actor.operatorId ?? data.actor.id}:${data.actor.role}:${revokeId ?? "none"}`}
        open={Boolean(revokeOperator) && canRevoke}
        onOpenChange={open => {
          if (!open && mountedRef.current && identityRef.current === identity)
            setRevokeId(null);
        }}
        title="Revoke operator access"
        description="The operator will lose administrative access. Owner accounts and your own account are protected."
        confirmLabel="Revoke access"
        summary={
          revokeOperator
            ? {
                operation: "Revoke operator access",
                targets: [
                  { label: "Operator ID", value: revokeOperator.id },
                  {
                    label: "Operator identity",
                    value: `${revokeOperator.name} · ${revokeOperator.email} · ${revokeOperator.openId}`,
                  },
                  {
                    label: "Current operator",
                    value: `${data.actor.name} · ${data.actor.role} · ID ${data.actor.operatorId ?? data.actor.id}`,
                  },
                ],
                changes: [
                  {
                    label: "Administrative access",
                    before: revokeOperator.status,
                    after: "revoked",
                  },
                ],
                consequence:
                  "This operator loses administrative access; their mobile account and circle membership are not provisioned or changed by this control-plane action.",
              }
            : undefined
        }
        danger
        pending={busy}
        onConfirm={async note => {
          if (
            revokeOperator &&
            !teamActionUnavailable({
              action: "revoke",
              operator: revokeOperator,
              actor: data.actor,
              connection: data.connection,
              busy,
              allowed: canRevoke,
            })
          ) {
            await runAction({
              type: "operator.revoke",
              id: revokeOperator.id,
              note,
            });
            if (
              isLive &&
              mountedRef.current &&
              identityRef.current === identity
            )
              teamControl.retry();
          } else {
            throw new Error(
              "Revoke is no longer available for this operator and current authority."
            );
          }
        }}
      />
    </section>
  );
}
