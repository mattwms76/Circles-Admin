import {
  cancelNativeStepUp,
  completeNativeStepUp,
  useNativeStepUpPending,
} from "@/admin/native-step-up";
import SessionControls from "@/admin/SessionControls";
import * as React from "react";
import { lazy, Suspense, useEffect, useId, useRef, useState } from "react";
import { Link, Route, Switch, useLocation } from "wouter";
import {
  LayoutDashboard,
  Users,
  Circle,
  FileText,
  Flag,
  Radio,
  ChartNoAxesCombined,
  ShieldCheck,
  ScrollText,
  Settings,
  Search,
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
  Check,
  ArrowRight,
  Loader2,
  LockKeyhole,
} from "lucide-react";
import { Toaster, toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import ErrorBoundary from "./components/ErrorBoundary";
import NotFound from "@/pages/NotFound";
const Dashboard = lazy(() => import("@/pages/admin/Dashboard"));
const Operations = lazy(() => import("@/pages/admin/Operations"));
const DataWorkspace = lazy(() => import("@/pages/admin/DataWorkspace"));
import { useAdmin } from "@/admin/useAdmin";
import { AccessibleNavigation } from "@/admin/AccessibleNavigation";
const SupabaseLogin = lazy(() => import("@/admin/SupabaseLogin"));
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
type SearchResult = {
  label: string;
  sub: string;
  route: string;
  term: string;
};

export function GlobalSearch({
  query,
  setQuery,
  results,
  onSelect,
  live = false,
}: {
  live?: boolean;
  query: string;
  setQuery: (query: string) => void;
  results: SearchResult[];
  onSelect: (result: SearchResult) => void;
}) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const searchRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const id = useId();
  const resultsId = `${id}-results`;
  const showResults = open && Boolean(query.trim());

  useEffect(() => setActiveIndex(-1), [query]);

  const select = (result: SearchResult) => {
    onSelect(result);
    setOpen(false);
    setActiveIndex(-1);
  };

  return (
    <div
      className="global-search"
      ref={searchRef}
      onBlur={event => {
        const next = event.relatedTarget as Node | null;
        if (!next || !searchRef.current?.contains(next)) {
          setOpen(false);
          setActiveIndex(-1);
        }
      }}
    >
      <Search size={16} aria-hidden="true" />
      <input
        ref={inputRef}
        data-global-search-input
        value={query}
        onChange={event => setQuery(event.target.value)}
        onFocus={() => setOpen(true)}
        onKeyDown={event => {
          if (event.key === "Escape") {
            event.preventDefault();
            setOpen(false);
            setActiveIndex(-1);
            return;
          }
          if (!results.length) return;
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setOpen(true);
            setActiveIndex(index => (index + 1) % results.length);
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            setOpen(true);
            setActiveIndex(index =>
              index <= 0 ? results.length - 1 : index - 1
            );
          } else if (event.key === "Enter" && activeIndex >= 0) {
            event.preventDefault();
            select(results[activeIndex]);
          }
        }}
        placeholder={
          live ? "Find a workspace section…" : "Find users, circles or reports…"
        }
        role="combobox"
        aria-label="Search your workspace"
        aria-autocomplete="list"
        aria-controls={resultsId}
        aria-expanded={showResults}
        aria-activedescendant={
          activeIndex >= 0 ? `${id}-option-${activeIndex}` : undefined
        }
      />
      <kbd>
        {/Mac|iPhone|iPad/.test(
          typeof navigator === "undefined" ? "" : navigator.platform
        )
          ? "⌘ K"
          : "Ctrl K"}
      </kbd>
      {showResults && (
        <div className="search-results" id={resultsId} role="listbox">
          <div className="eyebrow">WORKSPACE RESULTS</div>
          {results.length ? (
            results.map((result, index) => (
              <button
                type="button"
                id={`${id}-option-${index}`}
                role="option"
                aria-selected={activeIndex === index}
                key={`${result.route}-${index}`}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => select(result)}
              >
                <Search size={15} aria-hidden="true" />
                <span>
                  <strong>{result.label}</strong>
                  <small>{result.sub}</small>
                </span>
                <ArrowUpRight size={14} aria-hidden="true" />
              </button>
            ))
          ) : (
            <p role="status">
              {live
                ? "No section matches. Use the search inside a section for authorized source records."
                : "No matches in users, circles or reports. Try a name or report number."}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export function Console() {
  const admin = useAdmin();
  const nativeStepUpPending = useNativeStepUpPending();
  const { data } = admin;
  const [location, navigate] = useLocation();
  const key = (location === "/" ? "overview" : location.slice(1)) as PageKey;
  const page = navigation.some(([p]) => p === key) ? key : "overview";
  const [query, setQuery] = useState("");
  // Deep links such as /reports?record=123 (from audit and decision history)
  // must filter the live workspace too, not only the demo pages.
  const [recordSearch, setRecordSearch] = useState(
    () => new URLSearchParams(window.location.search).get("record") ?? ""
  );
  const [mobile, setMobile] = useState(false);
  const [restoreNavFocus, setRestoreNavFocus] = useState(true);
  const [connection, setConnection] = useState(false);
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
    if (data.connection.mode === "demo") {
      setSnapshotAge("");
      return;
    }
    const tick = () => {
      if (!snapshotFetchedAt) {
        setSnapshotAge("");
        return;
      }
      const seconds = Math.max(
        0,
        Math.round((Date.now() - snapshotFetchedAt) / 1000)
      );
      setSnapshotAge(
        seconds < 60
          ? "snapshot: just now"
          : seconds < 3600
            ? `snapshot: ${Math.floor(seconds / 60)} min ago`
            : `snapshot: ${Math.floor(seconds / 3600)} h ago`
      );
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
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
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
      ? navigation
          .filter(([key]) =>
            PAGE_TITLES[key].toLowerCase().includes(query.trim().toLowerCase())
          )
          .map(([key]) => ({
            label: PAGE_TITLES[key],
            sub: "Workspace section · use local search for records",
            route: key === "overview" ? "/" : `/${key}`,
            term: "",
          }))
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
  const go = (target: string) => {
    setQuery("");
    setRecordSearch("");
    navigate(target);
  };
  return (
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
              onClick={() => {
                setQuery("");
                setRecordSearch("");
              }}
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
              onClick={() => {
                setQuery("");
                setRecordSearch("");
              }}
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
            <h3>A safe space for everyone.</h3>
            <p>Your care makes the difference.</p>
            <button onClick={() => openDrawerDialog("help")}>
              Admin guide
              <ArrowUpRight size={14} />
            </button>
          </div>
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
            <span className="operator-avatar">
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
              live={data.connection.mode === "live"}
              query={query}
              setQuery={setQuery}
              results={results}
              onSelect={result => {
                navigate(result.route);
                setRecordSearch(result.term);
                setQuery("");
              }}
            />
            <span className="topbar-divider" />
            <button
              className="environment-badge"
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
              onClick={() => {
                setMobile(false);
                setConnection(true);
              }}
              aria-label="Account and workspace settings"
            >
              {data.actor.name
                .split(" ")
                .map(n => n[0])
                .slice(0, 2)
                .join("")}
            </button>
          </div>
        </header>
        <div
          className={`environment-strip ${data.connection.mode === "live" ? "live" : ""}`}
        >
          <span>
            {data.connection.mode === "demo" ? (
              <FlaskConical size={14} />
            ) : (
              <Database size={14} />
            )}
            <strong>
              {data.connection.mode === "demo"
                ? "A space to explore."
                : "Connected to Circles."}
            </strong>
            {data.connection.mode === "demo"
              ? "Sample data. Your changes stay here, not in the mobile app."
              : data.connection.message}
          </span>
          <button
            onClick={() => {
              setConnectionError("");
              setConnection(true);
            }}
          >
            {data.connection.mode === "demo"
              ? "Connect Circles"
              : "Connection details"}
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
                <Dashboard data={data} />
              </Route>
              <Route path="/analytics">
                <Dashboard data={data} analyticsOnly />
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
              <Suspense
                fallback={<p className="page-note">Loading secure sign-in…</p>}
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
        </DialogContent>
      </Dialog>
      <Dialog
        open={help}
        onOpenChange={open => closeWorkspaceDialog("help", open)}
      >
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
                {data.connection.mode === "demo"
                  ? "Review context, add a reason, and record a decision. Demo content can be restored within this sample workspace."
                  : "Review source context and authority before recording a decision. Live content removal is irreversible and may delete related records; it cannot be restored in this console."}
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
              setHelp(false);
              go("/reports");
            }}
          >
            Open reports
            <ArrowRight size={15} />
          </button>
        </DialogContent>
      </Dialog>
      <Dialog open={notifications} onOpenChange={setNotifications}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Needs your attention</DialogTitle>
            <DialogDescription>
              {data.connection.mode === "live"
                ? "This control-plane snapshot does not assess the source moderation queue."
                : `${pending.length} reports await review in this demo workspace. These are queue items, not push notifications.`}
            </DialogDescription>
          </DialogHeader>
          {pending.slice(0, 5).map(r => (
            <button
              key={r.id}
              className="notification-row"
              onClick={() => {
                setNotifications(false);
                setRecordSearch(r.id);
                setQuery("");
                navigate("/reports");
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
          {data.connection.mode === "live" ? (
            <div className="page-note" role="status">
              <p>
                Queue status unavailable. Open Reports to check authorized
                source cases for your scope.
              </p>
              <button
                className="btn btn-secondary"
                onClick={() => {
                  setNotifications(false);
                  go("/reports");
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
      <Dialog open={resetConfirm} onOpenChange={setResetConfirm}>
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
              onClick={() => setResetConfirm(false)}
            >
              Cancel
            </button>
            <button
              className="btn btn-danger"
              onClick={() => {
                admin.resetDemo();
                setResetConfirm(false);
              }}
            >
              Reset sample data
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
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
