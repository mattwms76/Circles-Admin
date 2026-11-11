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
import { AdminDataError, adminDataFetch } from "./useData";

export interface ReviewHandoffsPanelProps {
  data: AdminSnapshot;
  circleId: string;
  /** Lets the selected moderation-cases workspace refresh after an advisory handoff changes. */
  onResolved?: () => void | Promise<void>;
}

type PanelState = "idle" | "loading" | "ready" | "updating" | "error";

function panelIdentity(data: AdminSnapshot, circleId: string): string {
  return `${data.connection.mode}:${data.actor.operatorId ?? data.actor.id}:${data.actor.role}:${circleId}`;
}

function listPath(circleId: string): string {
  const query = new URLSearchParams({ circleId, limit: "50" });
  return `/api/admin/review-handoffs?${query.toString()}`;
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
  const mountedRef = React.useRef(false);
  const generationRef = React.useRef(0);
  const readSequenceRef = React.useRef(0);
  const operationSequenceRef = React.useRef(0);
  const readControllerRef = React.useRef<AbortController | null>(null);
  const operationControllerRef = React.useRef<AbortController | null>(null);
  const busyRef = React.useRef(false);
  const [items, setItems] = React.useState<ReviewHandoffItem[]>([]);
  const [itemsIdentity, setItemsIdentity] = React.useState<string | null>(null);
  const [hasMore, setHasMore] = React.useState(false);
  const [state, setState] = React.useState<PanelState>("idle");
  const [error, setError] = React.useState("");
  const [busyCaseId, setBusyCaseId] = React.useState<string | null>(null);
  const current = React.useCallback(
    (requestIdentity: string, generation: number) =>
      mountedRef.current &&
      identityRef.current === requestIdentity &&
      generationRef.current === generation,
    []
  );

  const load = React.useCallback(
    async (requestIdentity = identity, generation = generationRef.current) => {
      // Guard before cancelling or starting work, not just after transport settles.
      if (!current(requestIdentity, generation)) return;
      const sequence = ++readSequenceRef.current;
      readControllerRef.current?.abort();
      setItems([]);
      setItemsIdentity(null);
      setHasMore(false);
      setError("");
      if (data.connection.mode !== "live") {
        setState("idle");
        return;
      }
      const controller = new AbortController();
      readControllerRef.current = controller;
      setState("loading");
      try {
        const response = await adminDataFetch<ReviewHandoffListResponse>(
          listPath(circleId),
          { signal: controller.signal }
        );
        if (
          !current(requestIdentity, generation) ||
          readSequenceRef.current !== sequence
        )
          return;
        if (
          response.circleId !== circleId ||
          response.items.some(item => item.circleId !== circleId)
        ) {
          throw new AdminDataError(
            "The review workset did not match the selected circle."
          );
        }
        setItems(response.items);
        setItemsIdentity(requestIdentity);
        setHasMore(response.hasMore);
        setState("ready");
      } catch (loadError) {
        if (
          !current(requestIdentity, generation) ||
          readSequenceRef.current !== sequence
        )
          return;
        setItems([]);
        setItemsIdentity(null);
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
    [circleId, current, data.connection.mode, identity]
  );

  React.useEffect(() => {
    mountedRef.current = true;
    const generation = ++generationRef.current;
    busyRef.current = false;
    setBusyCaseId(null);
    void load(identity, generation);
    return () => {
      mountedRef.current = false;
      generationRef.current++;
      readSequenceRef.current++;
      operationSequenceRef.current++;
      readControllerRef.current?.abort();
      operationControllerRef.current?.abort();
    };
  }, [identity, load]);

  const update = React.useCallback(
    async (caseId: string, action: ReviewHandoffAction) => {
      const requestIdentity = identity;
      const generation = generationRef.current;
      if (
        data.connection.mode !== "live" ||
        !current(requestIdentity, generation) ||
        state !== "ready" ||
        itemsIdentity !== requestIdentity ||
        busyRef.current
      )
        return;
      const operation = ++operationSequenceRef.current;
      const isCurrentOperation = () =>
        current(requestIdentity, generation) &&
        operationSequenceRef.current === operation;
      busyRef.current = true;
      setBusyCaseId(caseId);
      setItems([]);
      setItemsIdentity(null);
      setHasMore(false);
      setState("updating");
      setError("");
      // A change makes the previous read uncertain. Never restore it on failure.
      readSequenceRef.current++;
      readControllerRef.current?.abort();
      const controller = new AbortController();
      operationControllerRef.current = controller;
      try {
        await adminDataFetch<ReviewHandoffUpdateResponse>(
          "/api/admin/review-handoffs",
          {
            method: "POST",
            signal: controller.signal,
            headers: {
              "Content-Type": "application/json",
              "x-circles-admin": "1",
            },
            body: JSON.stringify({ circleId, caseId, action }),
          }
        );
        if (!isCurrentOperation()) return;
        await onResolved?.();
        if (!isCurrentOperation()) return;
        await load(requestIdentity, generation);
      } catch (updateError) {
        if (!isCurrentOperation()) return;
        setItems([]);
        setItemsIdentity(null);
        setHasMore(false);
        setError(
          errorMessage(
            updateError,
            "The review handoff change was not confirmed."
          )
        );
        setState("error");
      } finally {
        if (isCurrentOperation()) {
          busyRef.current = false;
          setBusyCaseId(null);
        }
      }
    },
    [
      circleId,
      current,
      data.connection.mode,
      identity,
      itemsIdentity,
      load,
      onResolved,
      state,
    ]
  );

  const currentItems =
    state === "ready" && itemsIdentity === identity ? items : [];
  const pending = state === "loading" || state === "updating";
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
            grant permission or resolve a case.
          </p>
        </div>
        <button
          className="btn btn-secondary"
          type="button"
          onClick={() => void load()}
          disabled={pending || busyCaseId !== null}
        >
          {pending ? (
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

      {pending ? (
        <EmptyState
          title={
            state === "updating"
              ? "Updating review handoff"
              : "Loading review handoffs"
          }
          description="The previous workset is unavailable until a fresh exact-scope read settles."
        />
      ) : state === "error" ? (
        <EmptyState
          title="Review handoffs unavailable"
          description="No advisory workset is shown. A failed change may still have completed. Refresh to recheck current authority and claims; changes are never retried automatically."
          action={
            <button
              className="btn btn-secondary"
              type="button"
              onClick={() => void load()}
              disabled={busyCaseId !== null}
            >
              Retry workset
            </button>
          }
        />
      ) : currentItems.length === 0 ? (
        <EmptyState
          title="No eligible open cases"
          description="This capped workset contains no currently eligible open cases for the selected circle."
        />
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">Case</th>
                <th scope="col">Advisory assignee</th>
                <th scope="col">Workset action</th>
              </tr>
            </thead>
            <tbody>
              {currentItems.map(item => {
                const busy = busyCaseId === item.caseId;
                return (
                  <tr key={item.caseId}>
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
                    <td>
                      {item.claimedByCurrentActor ? (
                        <button
                          className="btn btn-secondary"
                          type="button"
                          onClick={() => void update(item.caseId, "release")}
                          disabled={
                            state !== "ready" ||
                            itemsIdentity !== identity ||
                            busy ||
                            busyCaseId !== null
                          }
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
                          disabled={
                            state !== "ready" ||
                            itemsIdentity !== identity ||
                            busy ||
                            busyCaseId !== null
                          }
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
      )}

      {state === "ready" && itemsIdentity === identity && hasMore ? (
        <p className="page-note" role="status">
          This exact-circle workset is capped at 50 open cases. Refine or
          resolve source work through the existing moderation workspace before
          loading more.
        </p>
      ) : null}
    </section>
  );
}
