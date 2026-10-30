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
              {items.map(item => {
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
