// Author: Grok
import { describeDataAsOf } from "@/admin/data-as-of";
import {
  cancelNativeStepUp,
  completeNativeStepUp,
  useNativeStepUpPending,
} from "@/admin/native-step-up";
import SessionControls from "@/admin/SessionControls";
import * as React from "react";
import { Suspense, useEffect, useRef, useState } from "react";
import { Link, Route, Switch, useLocation } from "wouter";
import {
  LayoutDashboard,
  Users,
  UserRound,
  Circle,
  FileText,
  Flag,
  Radio,
  ChartNoAxesCombined,
  ShieldCheck,
  ScrollText,
  Settings,
  Bell,
  ChevronDown,
  ArrowUpRight,
  Menu,
  HelpCircle,
  ExternalLink,
  Database,
  RefreshCw,
  LogOut,
  FlaskConical,
  Loader2,
  LockKeyhole,
  Command,
  SlidersHorizontal,
} from "lucide-react";
import { Toaster, toast } from "sonner";
import { useIdleSignOut } from "@/admin/useIdleSignOut";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import ErrorBoundary from "./components/ErrorBoundary";
import NotFound from "@/pages/NotFound";
import { ChunkBoundary } from "./components/ChunkBoundary";
import { lazyWithReload } from "@/lib/lazy-with-reload";
const Dashboard = lazyWithReload(() => import("@/pages/admin/Dashboard"));
const Operations = lazyWithReload(() => import("@/pages/admin/Operations"));
const DataWorkspace = lazyWithReload(
  () => import("@/pages/admin/DataWorkspace")
);
import { useAdmin } from "@/admin/useAdmin";
import { useRetainedMetrics } from "@/admin/useRetainedMetrics";
import { AccessibleNavigation } from "@/admin/AccessibleNavigation";
import { GlobalSearch } from "@/admin/GlobalSearch";
import { ThemeToggle } from "@/admin/ThemeToggle";
import { WorkflowProvider } from "@/admin/workflow/WorkflowProvider";
import {
  OPEN_PALETTE_EVENT,
  OPEN_PREFERENCES_EVENT,
  WorkflowEffects,
} from "@/admin/workflow/WorkflowEffects";
import { WorkspaceDialogs } from "@/admin/WorkspaceDialogs";
import {
  NavigationGuard,
  useGuardedNavigation,
} from "@/admin/navigation-guard";
export { GlobalSearch } from "@/admin/GlobalSearch";
const SupabaseLogin = lazyWithReload(() => import("@/admin/SupabaseLogin"));
import { startLogin } from "./const";
import { PAGE_TITLES, type PageKey, type AdminRole } from "@shared/admin";
const navigation: [PageKey, typeof Users][] = [
  ["overview", LayoutDashboard],
  ["users", Users],
  ["circles", Circle],
  ["content", FileText],
  ["reports", Flag],
  ["live", Radio],
  ["analytics", ChartNoAxesCombined],
  ["team", ShieldCheck],
  ["audit", ScrollText],
  ["settings", Settings],
  ["data", Database],
];
function Brand() {
  return (
    <div className="brand">
      <div className="brand-mark" aria-hidden="true">
        <i />
        <i />
        <i />
      </div>
      <span>
        circles<span className="brand-period">.</span>
      </span>
    </div>
  );
}
export function Console() {
  // The initial URL is accepted on mount; subsequent filters change only at
  // the guard's commit boundary, never from a pending browser history URL.
  const [recordSearch, setRecordSearch] = useState(
    () => new URLSearchParams(window.location.search).get("record") ?? ""
  );
  return (
    <NavigationGuard
      onAccept={({ search }) =>
        setRecordSearch(new URLSearchParams(search).get("record") ?? "")
      }
    >
      <ConsoleWorkspace
        recordSearch={recordSearch}
        setRecordSearch={setRecordSearch}
      />
    </NavigationGuard>
  );
}
function ConsoleWorkspace({
  recordSearch,
  setRecordSearch,
}: {
  recordSearch: string;
  setRecordSearch: React.Dispatch<React.SetStateAction<string>>;
}) {
  const admin = useAdmin();
  const nativeStepUpPending = useNativeStepUpPending();
  const { data } = admin;
  const retainedMetricsAccountKey = admin.retainedMetricsAccountKey;
  const retainedMetricsLoader = useRetainedMetrics(
    retainedMetricsAccountKey,
    data.connection.mode === "live"
  );
  const [location] = useLocation();
  const navigate = useGuardedNavigation();
  const key = (location === "/" ? "overview" : location.slice(1)) as PageKey;
  const page = navigation.some(([p]) => p === key) ? key : "overview";
  const [query, setQuery] = useState("");
  const [mobile, setMobile] = useState(false);
  const [restoreNavFocus, setRestoreNavFocus] = useState(true);
  const [connection, setConnection] = useState(false);
  useIdleSignOut({
    enabled: data.connection.mode === "live",
    onWarn: seconds =>
      toast.warning(
        `Signing out in ${seconds} seconds because of inactivity. Press a key or move the pointer to stay signed in.`
      ),
    onIdle: () => void admin.logout().then(() => setConnection(false)),
  });
  const [help, setHelp] = useState(false);
  const [notifications, setNotifications] = useState(false);
  const [connectionError, setConnectionError] = useState("");
  // Snapshot-age indicator: operators should know when they are acting on
  // stale data. Recomputes every 30s while the workspace is mounted.
  const [snapshotFetchedAt, setSnapshotFetchedAt] = useState<number>(0);
  // A central 401 signal: the durable session is gone, so the trusted workspace
  // is cleared and sign-in reopens instead of leaving stale panels on screen.
  const { sessionExpired, clearSessionExpired } = admin;
  useEffect(() => {
    if (!sessionExpired) return;
    setConnection(true);
    setConnectionError("Your session expired. Sign in again to continue.");
  }, [sessionExpired]);
  const [snapshotAge, setSnapshotAge] = useState<string>("");
  useEffect(() => {
    if (data.connection.mode !== "demo") {
      // data identity changes on every successful snapshot application.
      setSnapshotFetchedAt(Date.now());
    }
  }, [data]);
  useEffect(() => {
    const tick = () => {
      const described = describeDataAsOf(
        snapshotFetchedAt,
        Date.now(),
        data.connection.mode === "demo" ? "demo" : "live"
      );
      setSnapshotAge(described ? described.sentence : "");
    };
    tick();
    const id = window.setInterval(tick, 30_000);
    return () => window.clearInterval(id);
  }, [data.connection.mode, snapshotFetchedAt]);
  const [resetConfirm, setResetConfirm] = useState(false);
  const mobileNavigationTrigger = useRef<HTMLButtonElement>(null);
  const pending = data.reports.filter(r =>
    ["open", "reviewing"].includes(r.status)
  );
  const searchContext = `${data.actor.operatorId ?? data.actor.id}-${data.actor.role}-${data.connection.mode}`;
  const previousSearchContext = useRef(searchContext);
  useEffect(() => {
    if (previousSearchContext.current === searchContext) return;
    previousSearchContext.current = searchContext;
    // Search terms and selected records belong to this account/mode/role,
    // not a later session. Initial scoped deep links remain intact.
    setQuery("");
    setRecordSearch("");
  }, [searchContext]);
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      const dialog = document.querySelector("[role='dialog']");
      const navigationOpen =
        dialog?.getAttribute("aria-label") === "Main navigation";
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        if (dialog) return;
        e.preventDefault();
        document
          .querySelector<HTMLInputElement>("[data-global-search-input]")
          ?.focus();
      } else if (e.key === "Escape" && navigationOpen) {
        setMobile(false);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);
  useEffect(() => {
    setMobile(false);
    setRestoreNavFocus(true);
    document.title = `${PAGE_TITLES[page]} · Circles Admin`;
  }, [page]);
  const openDrawerDialog = (dialog: "help" | "connection") => {
    setRestoreNavFocus(false);
    setMobile(false);
    if (dialog === "help") setHelp(true);
    else setConnection(true);
  };
  const closeWorkspaceDialog = (
    dialog: "help" | "connection",
    open: boolean
  ) => {
    if (dialog === "help") setHelp(open);
    else setConnection(open);
    if (!open) setRestoreNavFocus(true);
  };
  const results =
    data.connection.mode === "live"
      ? query.trim()
        ? navigation
            .filter(([key]) =>
              PAGE_TITLES[key]
                .toLowerCase()
                .includes(query.trim().toLowerCase())
            )
            .map(([key]) => ({
              label: PAGE_TITLES[key],
              sub: "Workspace section · use local search for records",
              route: key === "overview" ? "/" : `/${key}`,
              term: "",
            }))
        : []
      : query.trim()
        ? [
            ...data.users
              .filter(u =>
                `${u.name} ${u.handle}`
                  .toLowerCase()
                  .includes(query.toLowerCase())
              )
              .slice(0, 3)
              .map(u => ({
                label: u.name,
                sub: `@${u.handle}`,
                route: "/users",
                term: u.name,
              })),
            ...data.circles
              .filter(c => c.name.toLowerCase().includes(query.toLowerCase()))
              .slice(0, 2)
              .map(c => ({
                label: c.name,
                sub: "Circle",
                route: "/circles",
                term: c.name,
              })),
            ...data.reports
              .filter(r =>
                `${r.reason} ${r.id}`
                  .toLowerCase()
                  .includes(query.toLowerCase())
              )
              .slice(0, 2)
              .map(r => ({
                label: r.reason,
                sub: `Report #${r.id}`,
                route: "/reports",
                term: r.id,
              })),
          ]
        : [];
  const go = (target: string) =>
    navigate(target, () => {
      setQuery("");
      setRecordSearch("");
    });
  const follow = (
    event: React.MouseEvent<HTMLAnchorElement>,
    target: string
  ) => {
    if (
      event.button !== 0 ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    event.preventDefault();
    go(target);
  };
  const goToPage = (target: PageKey, search?: string) =>
    navigate(target === "overview" ? "/" : `/${target}`, () => {
      setQuery("");
      setRecordSearch(search ?? "");
    });
  const workspace = (
    <div className="admin-app">
      <AccessibleNavigation
        open={mobile}
        onOpenChange={setMobile}
        restoreFocus={restoreNavFocus}
        triggerRef={mobileNavigationTrigger}
      >
        <Link
          href="/"
          className="brand-link"
          aria-label="Circles Admin overview"
          data-guarded-link
          onClick={event => follow(event, "/")}
        >
          <Brand />
        </Link>
        <span className="workspace-label">ADMIN WORKSPACE</span>
        {snapshotAge ? (
          <span
            className="workspace-label snapshot-age"
            role="status"
            aria-label="Snapshot age"
            title="How long ago this workspace's data was fetched. Refresh to update."
          >
            {snapshotAge}
          </span>
        ) : null}
        <div className="nav-section-label">Workspace</div>
        <nav aria-label="Main navigation">
          {navigation.slice(0, 7).map(([p, Icon]) => (
            <Link
              data-guarded-link
              onClick={event => follow(event, p === "overview" ? "/" : `/${p}`)}
              key={p}
              href={p === "overview" ? "/" : `/${p}`}
              className={`nav-item ${page === p ? "active" : ""}`}
              aria-current={page === p ? "page" : undefined}
            >
              <Icon size={18} />
              <span>{PAGE_TITLES[p]}</span>
              {p === "reports" && pending.length > 0 && <b>{pending.length}</b>}
              {p === "live" && data.streams.some(s => s.status === "live") && (
                <i className="nav-live-dot" />
              )}
            </Link>
          ))}
        </nav>
        <div className="nav-section-label management-label">Management</div>
        <nav aria-label="Management navigation">
          {navigation.slice(7).map(([p, Icon]) => (
            <Link
              key={p}
              data-guarded-link
              onClick={event => follow(event, `/${p}`)}
              href={`/${p}`}
              className={`nav-item ${page === p ? "active" : ""}`}
              aria-current={page === p ? "page" : undefined}
            >
              <Icon size={18} />
              <span>{PAGE_TITLES[p]}</span>
            </Link>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="care-card">
            <div className="care-ring">
              <Circle size={18} />
              <ShieldCheck size={20} />
            </div>
            <h3>Moderation guide</h3>
            <p>Roles, decisions and escalation steps.</p>
            <button onClick={() => openDrawerDialog("help")}>
              Admin guide
              <ArrowUpRight size={14} />
            </button>
          </div>
          <button
            type="button"
            className="sidebar-help"
            onClick={() =>
              window.dispatchEvent(new CustomEvent(OPEN_PREFERENCES_EVENT))
            }
          >
            <SlidersHorizontal size={17} />
            My preferences
          </button>
          <button
            className="sidebar-help"
            onClick={() => openDrawerDialog("help")}
          >
            <HelpCircle size={17} />
            Help & resources
            <ArrowUpRight size={14} />
          </button>
          <button
            className="operator-profile"
            onClick={() => openDrawerDialog("connection")}
          >
            <span className="operator-avatar" aria-hidden="true">
              {data.actor.name
                .split(" ")
                .map(n => n[0])
                .slice(0, 2)
                .join("")}
            </span>
            <span>
              <strong>
                {data.connection.mode === "demo"
                  ? "Demo workspace"
                  : data.actor.name}
              </strong>
              <small>
                {data.actor.role === "owner"
                  ? "Platform owner"
                  : data.actor.role}{" "}
                {data.connection.mode === "demo" ? "· sample access" : ""}
              </small>
            </span>
            <ChevronDown size={15} />
          </button>
        </div>
      </AccessibleNavigation>
      <div className="main-shell">
        <header className="topbar">
          <div className="topbar-left">
            <button
              ref={mobileNavigationTrigger}
              className="icon-button mobile-menu"
              aria-label="Open navigation"
              aria-expanded={mobile}
              aria-controls="main-navigation"
              onClick={() => setMobile(true)}
            >
              <Menu size={20} />
            </button>
            <span className="breadcrumb">
              Workspace<span>/</span>
              <strong>{PAGE_TITLES[page]}</strong>
            </span>
          </div>
          <div className="topbar-right">
            <GlobalSearch
              key={searchContext}
              live={data.connection.mode === "live"}
              query={query}
              setQuery={setQuery}
              results={results}
              onSelect={result => {
                navigate(result.route, () => {
                  setRecordSearch(result.term);
                  setQuery("");
                });
              }}
            />
            <span className="topbar-divider" />
            <button
              className="environment-badge"
              aria-haspopup="dialog"
              aria-expanded={connection}
              onClick={() => {
                setMobile(false);
                setConnection(true);
              }}
            >
              <i className={data.connection.mode === "demo" ? "" : "live"} />
              {data.connection.mode === "demo"
                ? "Demo workspace"
                : "Live workspace"}
              <ChevronDown size={12} />
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label="Open command palette"
              aria-keyshortcuts="Control+/ Meta+/"
              title="Command palette (Ctrl or Cmd + /)"
              onClick={() =>
                window.dispatchEvent(new CustomEvent(OPEN_PALETTE_EVENT))
              }
            >
              <Command size={18} aria-hidden="true" />
            </button>
            <ThemeToggle />
            <button
              className="icon-button notification-button"
              aria-label={
                data.connection.mode === "live"
                  ? "Moderation queue status unavailable"
                  : `Notifications: ${pending.length} pending reports`
              }
              onClick={() => setNotifications(true)}
            >
              <Bell size={19} />
              {pending.length > 0 && <i />}
            </button>
            <button
              className="topbar-avatar"
              style={{
                width: "auto",
                paddingInline: 10,
                gap: 8,
                borderRadius: 8,
              }}
              onClick={() => {
                setMobile(false);
                setConnection(true);
              }}
              aria-label="Account and workspace settings"
              aria-haspopup="dialog"
              aria-expanded={connection}
            >
              <UserRound size={16} aria-hidden="true" />
              <span>Account</span>
            </button>
          </div>
        </header>
        <div
          className={`environment-strip ${data.connection.mode === "live" ? "live" : ""}`}
          aria-label={`Workspace mode: ${data.connection.mode === "demo" ? "Demo" : "Live"}`}
        >
          <span>
            {data.connection.mode === "demo" ? (
              <FlaskConical size={14} aria-hidden="true" />
            ) : (
              <Database size={14} aria-hidden="true" />
            )}
            <b className="environment-mode-label">
              {data.connection.mode === "demo"
                ? "Demo workspace"
                : "Live workspace"}
            </b>{" "}
            {data.connection.mode === "demo"
              ? "· Browser-only sample data."
              : "· Source permissions apply."}
          </span>
          <button
            type="button"
            aria-haspopup="dialog"
            aria-expanded={connection}
            onClick={() => {
              setConnectionError("");
              setConnection(true);
            }}
          >
            Connection details
            <ArrowUpRight size={13} />
          </button>
        </div>
        <main className="workspace-content" id="main-content" tabIndex={-1}>
          {recordSearch && (
            <div className="page-note" role="status">
              Record filter: {recordSearch}{" "}
              <button
                type="button"
                className="text-link"
                onClick={() => setRecordSearch("")}
              >
                Clear record filter
              </button>
            </div>
          )}
          <Suspense
            fallback={
              <div className="empty-state" role="status">
                <Loader2 size={24} className="spin" />
                Loading your workspace…
              </div>
            }
          >
            <Switch>
              <Route path="/">
                <Dashboard
                  data={data}
                  retainedMetricsLoader={retainedMetricsLoader}
                  retainedMetricsAccountKey={retainedMetricsAccountKey}
                />
              </Route>
              <Route path="/analytics">
                <Dashboard
                  data={data}
                  analyticsOnly
                  retainedMetricsLoader={retainedMetricsLoader}
                  retainedMetricsAccountKey={retainedMetricsAccountKey}
                />
              </Route>
              <Route path="/data">
                <DataWorkspace
                  key={`${data.actor.operatorId ?? data.actor.id}-${data.actor.role}-${data.connection.mode}`}
                  data={data}
                  search={recordSearch}
                />
              </Route>
              {navigation
                .filter(([p]) => !["overview", "analytics", "data"].includes(p))
                .map(([p]) => (
                  <Route key={p} path={`/${p}`}>
                    {data.connection.mode === "live" &&
                    ["users", "circles", "content", "reports", "live"].includes(
                      p
                    ) ? (
                      <DataWorkspace
                        key={`${data.actor.operatorId ?? data.actor.id}-${data.actor.role}-${data.connection.mode}-${p}`}
                        data={data}
                        search={recordSearch}
                        title={PAGE_TITLES[p]}
                        autoLoad
                        initialTable={
                          (
                            {
                              users: "users",
                              circles: "circles",
                              content: "posts",
                              reports: "moderationCases",
                              live: "streams",
                            } as const
                          )[
                            p as
                              | "users"
                              | "circles"
                              | "content"
                              | "reports"
                              | "live"
                          ]
                        }
                      />
                    ) : (
                      <Operations
                        key={`${data.actor.operatorId ?? data.actor.id}-${data.actor.role}-${data.connection.mode}-${p}`}
                        page={p}
                        data={data}
                        onAction={admin.onAction}
                        refresh={() => admin.refresh()}
                        search={recordSearch}
                      />
                    )}
                  </Route>
                ))}
              <Route component={NotFound} />
            </Switch>
          </Suspense>
        </main>
      </div>
      <Dialog
        open={connection}
        onOpenChange={open => closeWorkspaceDialog("connection", open)}
      >
        <DialogContent className="connection-dialog">
          <DialogHeader>
            <div className="dialog-symbol">
              <Database size={24} />
            </div>
            <DialogTitle>Your Circles workspace</DialogTitle>
            <DialogDescription>
              Explore safely in demo, or connect an authorized administrator
              account to the live platform.
            </DialogDescription>
          </DialogHeader>
          <div className="connection-option">
            <div>
              <FlaskConical size={20} />
              <strong>Demo workspace</strong>
              <span className="badge badge-amber">Sample data</span>
            </div>
            <p>
              Fully interactive. Saved in this browser only. No production
              users, content or settings are changed.
            </p>
            {data.connection.mode === "demo" ? (
              <label className="field">
                <span className="field-label">Explore role permissions</span>
                <select
                  className="input"
                  value={data.actor.role}
                  onChange={e => admin.setDemoRole(e.target.value as AdminRole)}
                >
                  <option value="owner">Owner — full administration</option>
                  <option value="admin">Admin — community & settings</option>
                  <option value="moderator">
                    Moderator — content & reports
                  </option>
                  <option value="analyst">Analyst — read only</option>
                </select>
              </label>
            ) : (
              <button
                className="btn btn-secondary"
                onClick={() => {
                  admin.switchDemo();
                  setConnection(false);
                }}
              >
                Return to demo
              </button>
            )}
          </div>
          <div className="connection-option">
            <div>
              <LockKeyhole size={20} />
              <strong>Live Circles</strong>
              <span
                className={`badge badge-${admin.status.configured ? "green" : "neutral"}`}
              >
                {admin.status.configured ? "Configured" : "Not connected"}
              </span>
            </div>
            <p>{admin.status.message}</p>
            {data.connection.mode === "live" && (
              <p className="page-note">{data.connection.message}</p>
            )}
            <p className="page-note">
              Live activation needs a dedicated database credential, the
              additive admin migration and an explicitly provisioned operator.
              Data & schema validates the selected 27-table mobile model. Native
              source controls have separate role and circle checks; prototype
              status controls still require mobile enforcement.
            </p>
            {connectionError && (
              <div role="alert" className="form-error">
                {connectionError}
              </div>
            )}
            <div className="button-row">
              <button
                disabled={admin.busy || !admin.status.configured}
                className="btn btn-primary"
                onClick={() =>
                  void admin
                    .connectLive()
                    .then(() => setConnection(false))
                    .catch(e => setConnectionError(e.message))
                }
              >
                {admin.busy ? (
                  <Loader2 className="spin" size={15} />
                ) : (
                  <Database size={15} />
                )}
                Open live workspace
              </button>
              <button
                className="btn btn-secondary"
                disabled={!admin.status.configured}
                onClick={() => {
                  try {
                    startLogin();
                  } catch (e) {
                    setConnectionError((e as Error).message);
                  }
                }}
              >
                Sign in with Circles Admin
                <ExternalLink size={14} />
              </button>
            </div>
            {connection && (
              <ChunkBoundary label="Secure sign-in">
                <Suspense
                  fallback={
                    <p className="page-note">Loading secure sign-in…</p>
                  }
                >
                  <SupabaseLogin
                    onSuccess={async () => {
                      clearSessionExpired();
                      setConnectionError("");
                      await admin.connectLive();
                      setConnection(false);
                    }}
                  />
                </Suspense>
              </ChunkBoundary>
            )}
          </div>
          {connection && data.connection.mode === "live" ? (
            <SessionControls
              key={`${data.connection.mode}:${data.actor.operatorId ?? data.actor.id}:${data.actor.role}`}
              data={data}
            />
          ) : null}
          <div className="dialog-footer-row">
            {data.connection.mode === "demo" ? (
              <button
                className="text-link"
                onClick={() => setResetConfirm(true)}
              >
                Reset sample data
              </button>
            ) : (
              <button
                className="text-link"
                onClick={() =>
                  void admin.logout().then(() => setConnection(false))
                }
              >
                <LogOut size={14} />
                Sign out
              </button>
            )}
            <button
              className="text-link"
              onClick={() =>
                void admin.refresh().catch(e => toast.error(e.message))
              }
            >
              <RefreshCw size={14} />
              Refresh workspace
            </button>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog
        open={admin.pendingStepUp !== null || nativeStepUpPending}
        onOpenChange={open => {
          if (open) return;
          // Closing either kind of pending retry sends nothing and changes nothing.
          if (nativeStepUpPending) cancelNativeStepUp();
          else admin.dismissStepUp();
        }}
      >
        <DialogContent className="connection-dialog">
          <DialogHeader>
            <DialogTitle>Re-verification required</DialogTitle>
            <DialogDescription>
              This administrative action needs a fresh identity check. Sign in
              again to confirm it; the action is retried right after.
            </DialogDescription>
          </DialogHeader>
          <ChunkBoundary label="Secure sign-in">
            <Suspense
              fallback={<p className="page-note">Loading secure sign-in…</p>}
            >
              <SupabaseLogin
                verifyOnly
                onSuccess={async () => {
                  await admin.connectLive();
                }}
                onVerified={token =>
                  nativeStepUpPending
                    ? completeNativeStepUp(token)
                    : admin.retryStepUp(token)
                }
              />
            </Suspense>
          </ChunkBoundary>
        </DialogContent>
      </Dialog>
      <WorkspaceDialogs
        help={help}
        onHelpOpenChange={open => closeWorkspaceDialog("help", open)}
        notifications={notifications}
        onNotificationsOpenChange={setNotifications}
        resetConfirm={resetConfirm}
        onResetConfirmOpenChange={setResetConfirm}
        mode={data.connection.mode}
        pending={pending}
        onOpenReports={() => go("/reports")}
        onSelectReport={reportId => {
          navigate("/reports", () => {
            setRecordSearch(reportId);
            setQuery("");
          });
        }}
        onResetDemo={() => admin.resetDemo()}
      />
    </div>
  );
  return (
    <WorkflowProvider data={data}>
      <WorkflowEffects
        page={page}
        atRoot={location === "/"}
        hasDeepLink={recordSearch !== "" || window.location.search !== ""}
        onGo={goToPage}
        onSignOut={() => void admin.logout().then(() => setConnection(false))}
      />
      {workspace}
    </WorkflowProvider>
  );
}
export default function App() {
  return (
    <ErrorBoundary>
      <a
        href="#main-content"
        className="skip-link"
        onClick={event => {
          event.preventDefault();
          const main = document.getElementById("main-content");
          main?.focus();
          window.location.hash = "main-content";
        }}
      >
        Skip to content
      </a>
      <Toaster position="bottom-right" richColors />
      <Console />
    </ErrorBoundary>
  );
}
