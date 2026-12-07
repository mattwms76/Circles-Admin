// Author: Grok
import * as React from "react";
import { LoaderCircle, RefreshCw, ShieldCheck, ShieldOff } from "lucide-react";
import type { AdminSnapshot } from "@shared/admin";
import type {
  RevokeOtherSessionsResult,
  SessionPosture,
} from "@shared/enhancements/sessions";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Badge } from "@/admin/ui";
import { adminDataFetch } from "@/admin/useData";

type SessionControlsData = Pick<AdminSnapshot, "actor" | "connection">;

export interface SessionControlsProps {
  /** Current console connection/actor snapshot; authority is rechecked by the API. */
  data: SessionControlsData;
  /** Adds owner/admin-only aggregate posture when mounted in the Team workspace. */
  team?: boolean;
}

function formatDate(value: string | null): string {
  if (!value) return "No active session";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Unavailable";
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function pluralize(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function readableError(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "Session controls could not be completed. Please try again.";
}

/**
 * Reusable live-session control. It never receives or renders a fingerprint,
 * browser/device property, provider subject, IP address, token, or operator ID.
 */
export function SessionControls({ data, team = false }: SessionControlsProps) {
  const isLive = data.connection.mode === "live";
  const teamPermitted =
    team && (data.actor.role === "owner" || data.actor.role === "admin");
  const identity = `${data.connection.mode}:${data.actor.operatorId ?? data.actor.id}:${data.actor.role}:${teamPermitted}`;
  const [posture, setPosture] = React.useState<SessionPosture | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState("");
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [revoking, setRevoking] = React.useState(false);
  const [notice, setNotice] = React.useState("");

  const identityRef = React.useRef(identity);
  identityRef.current = identity;
  const mountedRef = React.useRef(false);
  const readRef = React.useRef(0);
  const abortRef = React.useRef<AbortController | null>(null);
  const [stateIdentity, setStateIdentity] = React.useState(identity);
  const headingId = React.useId();
  if (stateIdentity !== identity) {
    setStateIdentity(identity);
    setPosture(null);
    setError("");
    setNotice("");
    setConfirmOpen(false);
    setRevoking(false);
    setLoading(false);
  }
  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      readRef.current++;
      abortRef.current?.abort();
    };
  }, []);

  const load = React.useCallback(
    async (cursor?: string) => {
      if (!isLive) return;
      const operationIdentity = identity;
      const read = ++readRef.current;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const isCurrent = () =>
        mountedRef.current &&
        identityRef.current === operationIdentity &&
        readRef.current === read;
      setLoading(true);
      setPosture(null);
      setError("");
      try {
        const query = teamPermitted
          ? `?team=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`
          : "";
        const next = await adminDataFetch<SessionPosture>(
          `/api/admin/sessions${query}`,
          { signal: controller.signal }
        );
        if (isCurrent()) setPosture(next);
      } catch (cause) {
        if (isCurrent()) {
          setPosture(null);
          setError(readableError(cause));
        }
      } finally {
        if (isCurrent()) setLoading(false);
      }
    },
    [isLive, teamPermitted, identity]
  );

  React.useEffect(() => {
    void load();
  }, [load]);

  async function revoke() {
    if (!isLive || revoking || loading) return;
    const operationIdentity = identity;
    const isCurrent = () =>
      mountedRef.current && identityRef.current === operationIdentity;
    setRevoking(true);
    setError("");
    try {
      const result = await adminDataFetch<RevokeOtherSessionsResult>(
        "/api/admin/sessions/revoke-others",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-circles-admin": "1",
          },
          body: "{}",
        }
      );
      if (!isCurrent()) return;
      setConfirmOpen(false);
      setNotice(
        `Revoked ${pluralize(result.revokedSessionCount, "other session")}. Your current session remains active.`
      );
      await load();
    } catch (cause) {
      if (isCurrent()) setError(readableError(cause));
    } finally {
      if (isCurrent()) setRevoking(false);
    }
  }

  if (!isLive) {
    return (
      <section className="panel operations-page" aria-labelledby={headingId}>
        <header className="panel-head">
          <div>
            <p className="eyebrow">Demo workspace</p>
            <h2 id={headingId}>Session security</h2>
            <p className="muted">
              Controls are available after an authorized live connection.
            </p>
          </div>
          <Badge tone="neutral">Synthetic</Badge>
        </header>
        <p className="page-note" role="status">
          Demo posture is synthetic. It does not load, prove, or revoke
          provider, browser, or live administrator sessions.
        </p>
      </section>
    );
  }

  return (
    <section className="panel operations-page" aria-labelledby={headingId}>
      <header className="panel-head">
        <div>
          <p className="eyebrow">Live connection</p>
          <h2 id={headingId}>Session security</h2>
          <p className="muted">
            Review your durable admin session and revoke only your other active
            sessions.
          </p>
        </div>
        <button
          className="btn btn-secondary"
          type="button"
          onClick={() => void load()}
          disabled={loading || revoking}
        >
          {loading ? (
            <LoaderCircle className="spin" aria-hidden="true" size={16} />
          ) : (
            <RefreshCw aria-hidden="true" size={16} />
          )}
          Refresh posture
        </button>
      </header>

      {error ? (
        <p className="page-note page-note-error" role="alert">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="page-note" role="status" aria-live="polite">
          {notice}
        </p>
      ) : null}

      {loading && !posture ? (
        <p className="page-note" role="status">
          Loading current session posture…
        </p>
      ) : null}

      {posture ? (
        <>
          <div className="detail-grid">
            <div>
              <span className="field-label">Current session expires</span>
              <p>{formatDate(posture.self.currentSessionExpiresAt)}</p>
            </div>
            <div>
              <span className="field-label">Other active sessions</span>
              <p>
                {pluralize(posture.self.otherActiveSessionCount, "session")}
              </p>
            </div>
            <div>
              <span className="field-label">Current session</span>
              <p>
                <Badge tone="green">
                  <ShieldCheck aria-hidden="true" size={14} /> Preserved
                </Badge>
              </p>
            </div>
          </div>
          <p className="page-note">
            Revoking other sessions never signs out this current session.
          </p>
          <button
            className="btn btn-danger"
            type="button"
            disabled={
              loading || revoking || posture.self.otherActiveSessionCount === 0
            }
            onClick={() => setConfirmOpen(true)}
          >
            <ShieldOff aria-hidden="true" size={16} />
            Revoke other sessions
          </button>
        </>
      ) : null}

      {team && (
        <button
          type="button"
          className="btn btn-secondary"
          disabled={loading || revoking}
          onClick={() => void load()}
        >
          Return to first team security page
        </button>
      )}
      {team && posture?.team?.nextCursor ? (
        <button
          className="btn btn-secondary"
          disabled={loading || revoking}
          onClick={() => void load(posture.team?.nextCursor)}
        >
          Next team security page
        </button>
      ) : null}
      {team ? (
        <div className="section-stack">
          <div className="divider" />
          <h3>Team session posture</h3>
          {teamPermitted ? (
            posture?.team ? (
              posture.team.operators.length ? (
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Operator</th>
                        <th>Role</th>
                        <th>Active sessions</th>
                        <th>Next expiry</th>
                      </tr>
                    </thead>
                    <tbody>
                      {posture.team.operators.map((operator, index) => (
                        <tr
                          key={`${operator.operatorName}-${operator.role}-${index}`}
                        >
                          <td>{operator.operatorName}</td>
                          <td>
                            <Badge tone="neutral">{operator.role}</Badge>
                          </td>
                          <td>{operator.activeSessionCount}</td>
                          <td>{formatDate(operator.nextSessionExpiryAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="page-note" role="status">
                  No provisioned active operators are on this page.
                </p>
              )
            ) : null
          ) : (
            <p className="page-note" role="status">
              Team session posture is available only to currently authorized
              owner and admin roles.
            </p>
          )}
        </div>
      ) : null}

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent className="drawer drawer-content">
          <DialogHeader>
            <DialogTitle>Revoke other sessions?</DialogTitle>
            <DialogDescription>
              Other active durable admin sessions for you will be revoked. Your
              current session will remain active.
            </DialogDescription>
          </DialogHeader>
          <p className="page-note">
            This action does not revoke a provider account or another operator’s
            sessions.
          </p>
          {error && (
            <p className="field-error" role="alert">
              {error}
            </p>
          )}
          <DialogFooter>
            <button
              className="btn btn-secondary"
              type="button"
              disabled={revoking}
              onClick={() => setConfirmOpen(false)}
            >
              Cancel
            </button>
            <button
              className="btn btn-danger"
              type="button"
              disabled={revoking}
              onClick={() => void revoke()}
            >
              {revoking ? (
                <LoaderCircle className="spin" aria-hidden="true" size={16} />
              ) : null}
              Revoke other sessions
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

export default SessionControls;
