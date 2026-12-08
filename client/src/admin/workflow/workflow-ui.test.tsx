// Author: Grok
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminRole, AdminSnapshot } from "@shared/admin";
import { REVIEW_HANDOFF_MAX_OPEN_CLAIMS } from "@shared/enhancements/review-handoffs";
import { toast } from "sonner";
import { createDemo } from "../demo";
import { ConfirmDialog } from "../ui";
import { NavigationGuard } from "../navigation-guard";
import { CommandPalette } from "./CommandPalette";
import { OnboardingChecklist } from "./OnboardingChecklist";
import { PreferencesPanel } from "./PreferencesPanel";
import { RecordWorkflow } from "./RecordWorkflow";
import { ReportGroupsPanel } from "./ReportGroupsPanel";
import { WatchlistManager } from "./WatchlistManager";
import { WithWorkflow, WorkflowTeamPanels } from "./WithWorkflow";
import { WorkflowProvider } from "./WorkflowProvider";
import { DEMO_PREFERENCES_KEY } from "./demo-client";
import { WatchlistFlags } from "./WatchlistFlags";
import { WorkflowEffects } from "./WorkflowEffects";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

function snapshotFor(role: AdminRole): AdminSnapshot {
  const data = createDemo();
  data.actor = { ...data.actor, role };
  return data;
}

function Harness({
  role = "owner",
  children,
}: {
  role?: AdminRole;
  children: React.ReactNode;
}) {
  const data = React.useMemo(() => snapshotFor(role), [role]);
  return (
    <NavigationGuard>
      <WorkflowProvider data={data}>{children}</WorkflowProvider>
    </NavigationGuard>
  );
}

beforeEach(() => {
  window.localStorage.clear();
  window.history.replaceState({}, "", "/");
});
afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute("data-density");
});

describe("operator notes", () => {
  it("adds a note and shows it on the record", async () => {
    const user = userEvent.setup();
    render(
      <Harness>
        <RecordWorkflow kind="user" id="12" />
      </Harness>
    );
    await screen.findByText("No notes on this record yet.");
    await user.type(
      screen.getByRole("textbox", { name: /note/i }),
      "Spoke to them about the warning"
    );
    await user.click(screen.getByRole("button", { name: /add note/i }));
    expect(
      await screen.findByText("Spoke to them about the warning")
    ).toBeTruthy();
  });

  it("gives analysts read access without a way to write", async () => {
    render(
      <Harness role="analyst">
        <RecordWorkflow kind="circle" id="3" />
      </Harness>
    );
    await screen.findByText("No notes on this record yet.");
    expect(screen.queryByRole("button", { name: /add note/i })).toBeNull();
  });

  it("renders nothing for a record without a numeric id", () => {
    render(
      <Harness>
        <RecordWorkflow kind="user" id="abc" />
      </Harness>
    );
    expect(screen.queryByTestId("record-workflow")).toBeNull();
  });

  it("renders nothing outside the provider", () => {
    render(<RecordWorkflow kind="user" id="12" />);
    expect(screen.queryByTestId("record-workflow")).toBeNull();
  });
});

describe("watchlist", () => {
  it("flags watchlist terms for review without changing the text", async () => {
    render(
      <Harness>
        <WatchlistFlags text="Get FREE money now" />
      </Harness>
    );
    const note = await screen.findByRole("note");
    expect(note.textContent).toContain("free money");
    expect(note.textContent).toContain("Nothing is removed automatically");
  });

  it("shows nothing when no term matches", async () => {
    render(
      <Harness>
        <WatchlistFlags text="A perfectly ordinary post" />
      </Harness>
    );
    await waitFor(() => expect(screen.queryByRole("note")).toBeNull());
  });

  it("lets a manager add a term and rejects a duplicate", async () => {
    const user = userEvent.setup();
    render(
      <Harness role="admin">
        <WatchlistManager />
      </Harness>
    );
    await screen.findByText("buy followers");
    const box = screen.getByRole("textbox");
    await user.type(box, "crypto giveaway");
    await user.click(screen.getByRole("button", { name: /add term/i }));
    expect(await screen.findByText("crypto giveaway")).toBeTruthy();
    await user.type(box, "Crypto Giveaway");
    await user.click(screen.getByRole("button", { name: /add term/i }));
    expect(await screen.findByRole("alert")).toBeTruthy();
  });

  it("hides the manager from a moderator", async () => {
    render(
      <Harness role="moderator">
        <WithWorkflow>
          <WatchlistManager />
        </WithWorkflow>
      </Harness>
    );
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /add term/i })).toBeNull()
    );
  });
});

describe("saved decision reasons", () => {
  it("fills the reason box from a saved reason and stays editable", async () => {
    const user = userEvent.setup();
    render(
      <Harness>
        <ConfirmDialog
          open
          onOpenChange={() => {}}
          title="Remove post"
          description="Remove this post."
          confirmLabel="Remove"
          reasonKind="removal"
          onConfirm={() => {}}
        />
      </Harness>
    );
    const picker = await screen.findByLabelText(/saved removal reason/i);
    await user.selectOptions(picker, "Spam or promotion");
    const box = screen.getByRole("textbox", {
      name: /reason for this action/i,
    }) as HTMLTextAreaElement;
    expect(box.value).toContain("promotes a product or link");
    await user.type(box, " Extra detail.");
    expect(box.value.endsWith("Extra detail.")).toBe(true);
  });

  it("works exactly as before without the provider", () => {
    render(
      <ConfirmDialog
        open
        onOpenChange={() => {}}
        title="Remove post"
        description="Remove this post."
        confirmLabel="Remove"
        reasonKind="removal"
        onConfirm={() => {}}
      />
    );
    expect(screen.queryByLabelText(/saved removal reason/i)).toBeNull();
    expect(
      screen.getByRole("textbox", { name: /reason for this action/i })
    ).toBeTruthy();
  });
});

describe("command palette", () => {
  function palette(role: AdminRole) {
    const onGo = vi.fn();
    const onAction = vi.fn();
    const onOpenChange = vi.fn();
    render(
      <CommandPalette
        role={role}
        open
        onOpenChange={onOpenChange}
        onGo={onGo}
        onAction={onAction}
      />
    );
    return { onGo, onAction, onOpenChange };
  }

  it("goes to a page from the keyboard", async () => {
    const user = userEvent.setup();
    const { onGo, onOpenChange } = palette("owner");
    const input = screen.getByRole("combobox", { name: "Search commands" });
    await user.type(input, "audit");
    expect(
      screen.getByRole("option", { selected: true }).textContent
    ).toContain("Audit");
    await user.keyboard("{Enter}");
    expect(onGo).toHaveBeenCalledWith("audit");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("moves the highlight with the arrow keys", async () => {
    const user = userEvent.setup();
    palette("owner");
    const input = screen.getByRole("combobox", { name: "Search commands" });
    const first = screen.getByRole("option", { selected: true });
    await user.type(input, "{ArrowDown}");
    expect(screen.getByRole("option", { selected: true })).not.toBe(first);
  });

  it("only offers pages the role can reach", async () => {
    const user = userEvent.setup();
    palette("analyst");
    await user.type(
      screen.getByRole("combobox", { name: "Search commands" }),
      "admin team"
    );
    expect(screen.queryByText("Go to Admin team")).toBeNull();
    cleanup();
    palette("admin");
    await user.type(
      screen.getByRole("combobox", { name: "Search commands" }),
      "admin team"
    );
    expect(screen.getByText("Go to Admin team")).toBeTruthy();
  });

  it("jumps to a record by numeric id only", async () => {
    const user = userEvent.setup();
    const { onGo } = palette("owner");
    const input = screen.getByRole("combobox", { name: "Search commands" });
    await user.type(input, "circle 42{Enter}");
    expect(onGo).toHaveBeenCalledWith("circles", "42");
  });

  it("does not jump to free text", async () => {
    const user = userEvent.setup();
    palette("owner");
    await user.type(
      screen.getByRole("combobox", { name: "Search commands" }),
      "circle abc"
    );
    expect(screen.queryByText(/Find .* record/)).toBeNull();
  });
});

describe("preferences", () => {
  it("applies and remembers density", async () => {
    const user = userEvent.setup();
    const view = render(
      <Harness>
        <PreferencesPanel />
      </Harness>
    );
    await user.selectOptions(screen.getByLabelText("Density"), "compact");
    await waitFor(() =>
      expect(document.documentElement.dataset.density).toBe("compact")
    );
    view.unmount();
    render(
      <Harness>
        <PreferencesPanel />
      </Harness>
    );
    await waitFor(() =>
      expect(
        (screen.getByLabelText("Density") as HTMLSelectElement).value
      ).toBe("compact")
    );
  });

  it("only offers landing pages the role can open", async () => {
    render(
      <Harness role="analyst">
        <PreferencesPanel />
      </Harness>
    );
    const landing = screen.getByLabelText("Open the console on");
    const labels = within(landing)
      .getAllByRole("option")
      .map(option => option.textContent);
    expect(labels.join(" ")).not.toMatch(/team|settings|audit|reports/i);
  });
});

describe("onboarding checklist", () => {
  it("lists role-specific steps and can be dismissed", async () => {
    const user = userEvent.setup();
    render(
      <Harness role="moderator">
        <OnboardingChecklist />
      </Harness>
    );
    expect(await screen.findByText("Getting started")).toBeTruthy();
    expect(screen.queryByText(/team/i)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    await waitFor(() =>
      expect(screen.queryByText("Getting started")).toBeNull()
    );
  });

  it("renders nothing outside the provider", () => {
    render(
      <NavigationGuard>
        <OnboardingChecklist />
      </NavigationGuard>
    );
    expect(screen.queryByText("Getting started")).toBeNull();
  });
});

describe("reviewer workload", () => {
  it("shows managers claimed counts per reviewer", async () => {
    render(
      <Harness role="admin">
        <WorkflowTeamPanels />
      </Harness>
    );
    expect(await screen.findByText("Reviewer workload")).toBeTruthy();
    const meters = await screen.findAllByRole("meter");
    expect(meters).not.toHaveLength(0);
    expect(meters[0]?.getAttribute("max")).toBe(
      String(REVIEW_HANDOFF_MAX_OPEN_CLAIMS)
    );
  });

  it("is hidden from moderators", async () => {
    render(
      <Harness role="moderator">
        <WorkflowTeamPanels />
      </Harness>
    );
    await waitFor(() =>
      expect(screen.queryByText("Reviewer workload")).toBeNull()
    );
  });
});

describe("related report grouping", () => {
  const base = { targetType: "post", reason: "Spam" };
  it("lists only targets reported more than once", async () => {
    const user = userEvent.setup();
    render(
      <ReportGroupsPanel
        now={Date.parse("2026-12-07T00:00:00Z")}
        reports={[
          { ...base, id: 1, targetId: 7, createdAt: "2026-12-05T00:00:00Z" },
          {
            ...base,
            id: 2,
            targetId: 7,
            reason: "Harassment",
            createdAt: "2026-12-06T00:00:00Z",
          },
          { ...base, id: 3, targetId: 8, createdAt: "2026-12-06T00:00:00Z" },
        ]}
      />
    );
    await user.click(
      screen.getByRole("button", { name: /related reports by target/i })
    );
    const row = screen.getByRole("row", { name: /post 7/ });
    expect(row.textContent).toContain("2");
    expect(row.textContent).toContain("2 days ago");
    expect(screen.queryByRole("row", { name: /post 8/ })).toBeNull();
  });

  it("says so when nothing repeats", async () => {
    const user = userEvent.setup();
    render(
      <ReportGroupsPanel
        reports={[
          { ...base, id: 1, targetId: 1, createdAt: "2026-12-05T00:00:00Z" },
        ]}
      />
    );
    await user.click(
      screen.getByRole("button", { name: /related reports by target/i })
    );
    expect(screen.getByRole("status").textContent).toContain(
      "No target has more than one report"
    );
  });
});

describe("getting started and landing page", () => {
  it("follows a saved landing page once", async () => {
    window.localStorage.setItem(
      DEMO_PREFERENCES_KEY,
      JSON.stringify({ landingPage: "users" })
    );
    const onGo = vi.fn();
    const view = render(
      <Harness>
        <WorkflowEffects
          page="overview"
          atRoot
          hasDeepLink={false}
          onGo={onGo}
          onSignOut={() => {}}
        />
      </Harness>
    );
    await waitFor(() => expect(onGo).toHaveBeenCalledWith("users"));
    view.rerender(
      <Harness>
        <WorkflowEffects
          page="users"
          atRoot={false}
          hasDeepLink={false}
          onGo={onGo}
          onSignOut={() => {}}
        />
      </Harness>
    );
    expect(onGo).toHaveBeenCalledTimes(1);
  });

  it("reports a failed getting-started save once per step", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        const failing = (init?.method ?? "GET") === "POST";
        return new Response(
          JSON.stringify({
            error: failing
              ? "Preferences could not be saved"
              : "Preferences are unavailable",
          }),
          { status: 500, headers: { "content-type": "application/json" } }
        );
      })
    );
    const data = createDemo();
    data.connection = { ...data.connection, mode: "live" };
    const view = render(
      <WorkflowProvider data={data}>
        <WorkflowEffects
          page="overview"
          atRoot={false}
          hasDeepLink={false}
          onGo={() => {}}
          onSignOut={() => {}}
        />
      </WorkflowProvider>
    );
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Preferences could not be saved")
    );
    expect(toast.error).toHaveBeenCalledTimes(1);
    view.rerender(
      <WorkflowProvider data={data}>
        <WorkflowEffects
          page="reports"
          atRoot={false}
          hasDeepLink={false}
          onGo={() => {}}
          onSignOut={() => {}}
        />
      </WorkflowProvider>
    );
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2));
    view.rerender(
      <WorkflowProvider data={data}>
        <WorkflowEffects
          page="overview"
          atRoot={false}
          hasDeepLink={false}
          onGo={() => {}}
          onSignOut={() => {}}
        />
      </WorkflowProvider>
    );
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2));
  });
});
