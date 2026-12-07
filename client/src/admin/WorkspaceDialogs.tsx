// Author: Grok
import * as React from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  Database,
  Flag,
  ScrollText,
  ShieldCheck,
  Users,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { AdminReport } from "@shared/admin";

export function WorkspaceDialogs({
  help,
  onHelpOpenChange,
  notifications,
  onNotificationsOpenChange,
  resetConfirm,
  onResetConfirmOpenChange,
  mode,
  pending,
  onOpenReports,
  onSelectReport,
  onResetDemo,
}: {
  help: boolean;
  onHelpOpenChange: (open: boolean) => void;
  notifications: boolean;
  onNotificationsOpenChange: (open: boolean) => void;
  resetConfirm: boolean;
  onResetConfirmOpenChange: (open: boolean) => void;
  mode: "demo" | "live";
  pending: AdminReport[];
  onOpenReports: () => void;
  onSelectReport: (reportId: string) => void;
  onResetDemo: () => void;
}) {
  return (
    <>
      <Dialog open={help} onOpenChange={onHelpOpenChange}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Thoughtful care, clear controls.</DialogTitle>
            <DialogDescription>
              A quick guide to the Circles admin workspace.
            </DialogDescription>
          </DialogHeader>
          <div className="guide-item">
            <ShieldCheck />
            <div>
              <h3>Start with the reports queue</h3>
              <p>
                {mode === "demo"
                  ? "Review context, add a reason, and record a decision. Removed demo posts are held for 90 days and can be restored until then."
                  : "Review source context and authority before recording a decision. Once the removal-hold routines are installed, removed posts are held for 90 days before permanent deletion; until then live removal is irreversible."}
              </p>
            </div>
          </div>
          <div className="guide-item">
            <Users />
            <div>
              <h3>The right access for your team</h3>
              <p>
                Owners manage operators. Admins manage users, circles and
                settings. Moderators review content and reports. Analysts have
                read-only access.
              </p>
            </div>
          </div>
          <div className="guide-item">
            <ScrollText />
            <div>
              <h3>Every action has a history</h3>
              <p>
                Administrative changes include an actor, target, reason and
                timestamp. Private direct-message bodies are never exposed here.
              </p>
            </div>
          </div>
          <div className="guide-item">
            <Database />
            <div>
              <h3>Demo is not production</h3>
              <p>
                Sample changes stay in your browser. Configure the live
                integration separately; no live account is created automatically
                by signing in.
              </p>
            </div>
          </div>
          <button
            className="btn btn-primary"
            onClick={() => {
              onHelpOpenChange(false);
              onOpenReports();
            }}
          >
            Open reports
            <ArrowRight size={15} />
          </button>
        </DialogContent>
      </Dialog>

      <Dialog open={notifications} onOpenChange={onNotificationsOpenChange}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Needs your attention</DialogTitle>
            <DialogDescription>
              {mode === "live"
                ? "This control-plane snapshot does not assess the source moderation queue."
                : `${pending.length} reports await review in this demo workspace. These are queue items, not push notifications.`}
            </DialogDescription>
          </DialogHeader>
          {pending.slice(0, 5).map(r => (
            <button
              key={r.id}
              className="notification-row"
              onClick={() => {
                onNotificationsOpenChange(false);
                onSelectReport(r.id);
              }}
            >
              <span className={`report-icon ${r.priority}`}>
                <Flag size={17} />
              </span>
              <span>
                <strong>{r.reason}</strong>
                <small>
                  {r.subject} · Report #{r.id}
                </small>
              </span>
              <ArrowUpRight size={16} />
            </button>
          ))}
          {mode === "live" ? (
            <div className="page-note" role="status">
              <p>
                Queue status unavailable. Open Reports to check authorized
                source cases for your scope.
              </p>
              <button
                className="btn btn-secondary"
                onClick={() => {
                  onNotificationsOpenChange(false);
                  onOpenReports();
                }}
              >
                Open scoped reports
              </button>
            </div>
          ) : (
            !pending.length && (
              <div className="empty-state">
                <Check />
                All caught up.
              </div>
            )
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={resetConfirm} onOpenChange={onResetConfirmOpenChange}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reset this demo workspace?</DialogTitle>
            <DialogDescription>
              This removes only this browser’s sample edits and restores the
              original sample records. The mobile app is unaffected.
            </DialogDescription>
          </DialogHeader>
          <div className="button-row">
            <button
              className="btn btn-secondary"
              onClick={() => onResetConfirmOpenChange(false)}
            >
              Cancel
            </button>
            <button
              className="btn btn-danger"
              onClick={() => {
                onResetDemo();
                onResetConfirmOpenChange(false);
              }}
            >
              Reset sample data
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
