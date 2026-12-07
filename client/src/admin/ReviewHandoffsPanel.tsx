// Author: Grok
import * as React from "react";
import { LoaderCircle, RefreshCw } from "lucide-react";
import type { AdminSnapshot } from "@shared/admin";
import type {
  ReviewHandoffAction,
  ReviewHandoffItem,
  ReviewHandoffListResponse,
  ReviewHandoffUpdateResponse,
} from "@shared/enhancements/review-handoffs";
import { errorMessage } from "./request-errors";
import { Badge, EmptyState } from "./ui";
import { adminDataFetch } from "./useData";

export interface ReviewHandoffsPanelProps {
  data: AdminSnapshot;
  circleId: string;
  /** Lets the selected moderation-cases workspace refresh after an advisory handoff changes. */
  onResolved?: () => void | Promise<void>;
}

type PanelState = "idle" | "loading" | "ready" | "error";

function panelIdentity(data: AdminSnapshot, circleId: string): string {
  return `${data.connection.mode}:${data.actor.operatorId ?? data.actor.id}:${data.actor.role}:${circleId}`;
}

function listPath(circleId: string): string {
  const query = new URLSearchParams({ circleId, limit: "50" });
  return `/api/admin/review-handoffs?${query.toString()}`;
}

export function handoffOriginLabel(origin: unknown): string {
  if (origin === "legacy") return "Legacy handoff (origin not reconstructed)";
  if (origin === "assigned") return "Assigned work";
  if (origin === "self") return "Self-claimed work";
  return origin === null ? "Unassigned" : "Origin unavailable";
}

/**
 * Advisory claim/release workset for the selected moderation-cases circle.
 * The panel intentionally never renders source content, notes, identities,
 * or a decision control; source resolution remains the existing named action.
 */
export function ReviewHandoffsPanel({
  data,
  circleId,
  onResolved,
}: ReviewHandoffsPanelProps) {
  const identity = panelIdentity(data, circleId);
  const identityRef = React.useRef(identity);
  identityRef.current = identity;
  const [items, setItems] = React.useState<ReviewHandoffItem[]>([]);
  const [hasMore, setHasMore] = React.useState(false);
  const [state, setState] = React.useState<PanelState>("idle");
  const [error, setError] = React.useState("");
  const [busyCaseId, setBusyCaseId] = React.useState<string | null>(null);
  // Bulk claiming is the one bulk write that carries no blast radius: claims are
  // advisory and releasing one costs nothing.
  const [selectedCases, setSelectedCases] = React.useState<Set<string>>(
    new Set()
  );
  const [bulkBusy, setBulkBusy] = React.useState(false);
  const [bulkNote, setBulkNote] = React.useState("");
  // Empty means "claim for me"; a teammate id means "assign to them".
  const [assignee, setAssignee] = React.useState("");

  // Teammates who could be handed a case: active, non-analyst reviewers who are
  // not the current operator. The server re-checks each one, so this list only
  // narrows the choice; it does not grant anything.
  const teammates = React.useMemo(
    () =>
      (data.team ?? []).filter(
        member =>
          member.status === "active" &&
          (member.role === "owner" ||
            member.role === "admin" ||
            member.role === "moderator") &&
          member.id !== data.actor.operatorId
      ),
    [data.team, data.actor.operatorId]
  );

  const load = React.useCallback(
    async (requestIdentity = identity) => {
      if (data.connection.mode !== "live") {
        if (identityRef.current === requestIdentity) {
          setItems([]);
          setHasMore(false);
          setState("idle");
          setError("");
        }
        return;
      }
      setState("loading");
      setError("");
      try {
        const response = await adminDataFetch<ReviewHandoffListResponse>(
          listPath(circleId)
        );
        if (identityRef.current !== requestIdentity) return;
        setItems(response.items);
        setHasMore(response.hasMore);
        setState("ready");
      } catch (loadError) {
        if (identityRef.current !== requestIdentity) return;
        setItems([]);
        setHasMore(false);
        setError(
          errorMessage(
            loadError,
            "The review handoff request could not be completed."
          )
        );
        setState("error");
      }
    },
    [circleId, data.connection.mode, identity]
  );

  React.useEffect(() => {
    // Reset first so a prior account/circle response or workset is never shown
    // while the fresh exact-scope request is pending.
    setItems([]);
    setHasMore(false);
    setError("");
    setBusyCaseId(null);
    void load(identity);
  }, [identity, load]);

  const update = React.useCallback(
    async (caseId: string, action: ReviewHandoffAction) => {
      if (data.connection.mode !== "live") return;
      const requestIdentity = identity;
      setBusyCaseId(caseId);
      setError("");
      try {
        await adminDataFetch<ReviewHandoffUpdateResponse>(
          "/api/admin/review-handoffs",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-circles-admin": "1",
            },
            body: JSON.stringify({ circleId, caseId, action }),
          }
        );
        if (identityRef.current !== requestIdentity) return;
        await onResolved?.();
        if (identityRef.current !== requestIdentity) return;
        await load(requestIdentity);
      } catch (updateError) {
        if (identityRef.current !== requestIdentity) return;
        setError(
          errorMessage(
            updateError,
            "The review handoff request could not be completed."
          )
        );
        setState("error");
      } finally {
        if (identityRef.current === requestIdentity) setBusyCaseId(null);
      }
    },
    [circleId, data.connection.mode, identity, load, onResolved]
  );

  /**
   * Claims every selected unclaimed case, one request per case so the server's
   * per-case authorization and the claim cap both apply exactly as they do for
   * a single click. Returns what was skipped so nobody assumes a clean sweep.
   */
  const bulkClaim = React.useCallback(async () => {
    if (data.connection.mode !== "live" || selectedCases.size === 0) return;
    const requestIdentity = identity;
    setBulkBusy(true);
    setBulkNote("");
    try {
      const response = await adminDataFetch<{
        applied: number;
        skipped: number;
        failed: number;
        results: { id: string; status: string; reason?: string }[];
      }>("/api/admin/bulk/handoffs", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-circles-admin": "1" },
        body: JSON.stringify({
          circleId,
          caseIds: [...selectedCases],
          batchId: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
          ...(assignee ? { assigneeOperatorId: assignee } : {}),
        }),
      });
      if (identityRef.current !== requestIdentity) return;
      const firstSkip = response.results.find(
        row => row.status !== "applied" && row.reason
      );
      setBulkNote(
        `${assignee ? "Assigned" : "Claimed"} ${response.applied}` +
          (response.skipped ? `, skipped ${response.skipped}` : "") +
          (response.failed ? `, failed ${response.failed}` : "") +
          (firstSkip?.reason ? `. First skip: ${firstSkip.reason}` : ".")
      );
      setSelectedCases(new Set());
      setAssignee("");
      await onResolved?.();
      if (identityRef.current !== requestIdentity) return;
      await load(requestIdentity);
    } catch (cause) {
      if (identityRef.current !== requestIdentity) return;
      setError(errorMessage(cause, "The bulk claim could not be completed."));
    } finally {
      if (identityRef.current === requestIdentity) setBulkBusy(false);
    }
  }, [
    circleId,
    data.connection.mode,
    assignee,
    identity,
    load,
    onResolved,
    selectedCases,
  ]);

  if (data.connection.mode !== "live") {
    return (
      <section
        className="card review-handoffs-panel"
        aria-labelledby="review-handoffs-title"
      >
        <div className="section-heading">
          <div>
            <p className="eyebrow">Selected moderation circle</p>
            <h2 id="review-handoffs-title">Review handoffs</h2>
          </div>
          <Badge tone="amber">Synthetic demo</Badge>
        </div>
        <EmptyState
          title="Live workset required"
          description="Demo is explicit and synthetic. It does not load, claim, or release any source moderation case."
        />
      </section>
    );
  }

  return (
    <section
      className="card review-handoffs-panel"
      aria-labelledby="review-handoffs-title"
    >
      <div className="section-heading">
        <div>
          <p className="eyebrow">Selected moderation circle</p>
          <h2 id="review-handoffs-title">Review handoffs</h2>
          <p className="muted">
            Advisory claims for open cases in circle #{circleId}. Claims do not
            grant permission or resolve a case. Assigned work survives logout;
            abandoned self-claims are reclaimable. Existing legacy origins are
            not reconstructed.
          </p>
        </div>
        <button
          className="btn btn-secondary"
          type="button"
          onClick={() => void load()}
          disabled={state === "loading" || busyCaseId !== null}
        >
          {state === "loading" ? (
            <LoaderCircle className="spin" aria-hidden="true" size={16} />
          ) : (
            <RefreshCw aria-hidden="true" size={16} />
          )}
          Refresh workset
        </button>
      </div>

      <p className="page-note">
        Only current source-circle owners and moderators can use this list. The
        server rechecks the durable session, provisioned operator, exact native
        membership, open case, and self-review boundary for every request.
      </p>

      {error ? (
        <div className="form-error" role="alert">
          {error}
        </div>
      ) : null}

      {state === "loading" && items.length === 0 ? (
        <EmptyState
          title="Loading review handoffs"
          description="The prior scope and account workset were cleared before this request."
        />
      ) : state === "error" && items.length === 0 ? (
        <EmptyState
          title="Review handoffs unavailable"
          description="No advisory workset is shown. Retry only after the selected source circle and prepared storage are available."
          action={
            <button
              className="btn btn-secondary"
              type="button"
              onClick={() => void load()}
            >
              Retry workset
            </button>
          }
        />
      ) : items.length === 0 ? (
        <EmptyState
          title="No eligible open cases"
          description="This capped workset contains no currently eligible open cases for the selected circle."
        />
      ) : (
        <>
          {selectedCases.size > 0 ? (
            <div
              className="bulk-bar"
              role="region"
              aria-label="Bulk claim actions"
            >
              <strong>{selectedCases.size} selected</strong>
              <span className="muted">
                Claiming is advisory and reversible; release a claim any time.
              </span>
              {teammates.length === 0 ? (
                <span className="muted">
                  {data.actor.role === "owner" || data.actor.role === "admin"
                    ? "No other active reviewers in this console."
                    : "Assigning to a teammate needs an owner or admin. You can still claim these cases yourself."}
                </span>
              ) : null}
              {teammates.length > 0 ? (
                <label className="bulk-assign">
                  <span className="sr-only">Assign selected cases to</span>
                  <select
                    className="input"
                    value={assignee}
                    disabled={bulkBusy}
                    onChange={event => setAssignee(event.target.value)}
                  >
                    <option value="">Claim for me</option>
                    {teammates.map(member => (
                      <option key={member.id} value={member.id}>
                        Assign to {member.name}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              <button
                className="btn btn-primary"
                type="button"
                disabled={bulkBusy}
                onClick={() => void bulkClaim()}
              >
                {bulkBusy ? (
                  <LoaderCircle className="spin" aria-hidden="true" size={16} />
                ) : null}
                {assignee ? "Assign selected" : "Claim selected"}
              </button>
              <button
                className="btn btn-ghost"
                type="button"
                disabled={bulkBusy}
                onClick={() => setSelectedCases(new Set())}
              >
                Clear
              </button>
            </div>
          ) : null}
          {bulkNote ? (
            <p className="page-note" role="status">
              {bulkNote}
            </p>
          ) : null}
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">
                    <span className="sr-only">Select</span>
                  </th>
                  <th scope="col">Case</th>
                  <th scope="col">Advisory assignee</th>
                  <th scope="col">Origin</th>
                  <th scope="col">Workset action</th>
                </tr>
              </thead>
              <tbody>
                {items.map(item => {
                  const busy = busyCaseId === item.caseId;
                  return (
                    <tr key={item.caseId}>
                      <td className="select-cell">
                        <input
                          type="checkbox"
                          aria-label={`Select case ${item.caseId} for claiming`}
                          checked={selectedCases.has(item.caseId)}
                          disabled={Boolean(item.assigneeName)}
                          onChange={() =>
                            setSelectedCases(previous => {
                              const next = new Set(previous);
                              if (next.has(item.caseId))
                                next.delete(item.caseId);
                              else next.add(item.caseId);
                              return next;
                            })
                          }
                        />
                      </td>
                      <td>
                        <strong>Case #{item.caseId}</strong>
                      </td>
                      <td>
                        {item.claimedByCurrentActor ? (
                          <Badge tone="green">Claimed by you</Badge>
                        ) : item.assigneeName ? (
                          <span>{item.assigneeName}</span>
                        ) : (
                          <Badge tone="neutral">Unclaimed</Badge>
                        )}
                      </td>
                      <td>{handoffOriginLabel(item.claimOrigin)}</td>
                      <td>
                        {item.claimedByCurrentActor ? (
                          <button
                            className="btn btn-secondary"
                            type="button"
                            onClick={() => void update(item.caseId, "release")}
                            disabled={busy || busyCaseId !== null}
                          >
                            {busy ? (
                              <LoaderCircle
                                className="spin"
                                aria-hidden="true"
                                size={16}
                              />
                            ) : null}
                            Release claim
                          </button>
                        ) : item.assigneeName ? (
                          <span className="muted">Already claimed</span>
                        ) : (
                          <button
                            className="btn btn-primary"
                            type="button"
                            onClick={() => void update(item.caseId, "claim")}
                            disabled={busy || busyCaseId !== null}
                          >
                            {busy ? (
                              <LoaderCircle
                                className="spin"
                                aria-hidden="true"
                                size={16}
                              />
                            ) : null}
                            Claim case
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {hasMore ? (
        <p className="page-note" role="status">
          This exact-circle workset is capped at 50 open cases. Refine or
          resolve source work through the existing moderation workspace before
          loading more.
        </p>
      ) : null}
    </section>
  );
}
