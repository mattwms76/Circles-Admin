// Author: Grok
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDemo } from "@/admin/demo";
import { useAdmin } from "@/admin/useAdmin";
import type { AdminAction, AdminSnapshot } from "@shared/admin";
import Operations from "../Operations";
import { UsersPage } from "./UsersPage";
import { ReportsPage } from "./ReportsPage";

function DemoHarness({ page }: { page: "users" | "reports" }) {
  const admin = useAdmin();
  return (
    <>
      <output data-testid="session-expired">
        {String(admin.sessionExpired)}
      </output>
      <output data-testid="api-status">{admin.status.message}</output>
      <Operations
        page={page}
        data={admin.data}
        search=""
        onAction={admin.onAction}
        refresh={admin.refresh}
      />
    </>
  );
}
function persisted(): AdminSnapshot {
  return JSON.parse(sessionStorage.getItem("circles-admin-demo-v1")!);
}
async function finishConfirmation(
  user: ReturnType<typeof userEvent.setup>,
  title: string,
  label: string
) {
  const dialog = await screen.findByRole("dialog", { name: title });
  await user.type(
    within(dialog).getByLabelText("Reason for this action"),
    "Synthetic local moderation reason"
  );
  await user.click(within(dialog).getByRole("button", { name: label }));
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: title })).toBeNull()
  );
}

beforeEach(() => {
  window.history.replaceState({}, "", "/");
  sessionStorage.clear();
  // A deliberately synthetic residual cookie must not turn demo controls into live requests.
  document.cookie = "circles_admin_session=synthetic-residual-cookie; Path=/";
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: RequestInfo | URL) => {
      if (String(path) === "/api/admin/status")
        return {
          ok: true,
          status: 200,
          json: async () => ({
            configured: false,
            message: "Synthetic offline status settled",
          }),
        } as Response;
      return {
        ok: false,
        status: 401,
        json: async () => ({ error: "Authentication required." }),
      } as Response;
    })
  );
});
afterEach(() => {
  cleanup();
  document.cookie = "circles_admin_session=; Max-Age=0; Path=/";
  sessionStorage.clear();
  vi.unstubAllGlobals();
});
async function settled(page: "users" | "reports") {
  render(<DemoHarness page={page} />);
  await screen.findByText("Synthetic offline status settled");
  vi.mocked(fetch).mockClear(); // The public startup-status query is not a privileged demo action.
}

describe("Browser-local demo workflows", () => {
  it("suspends selected samples and reinstates a sample via the real local runner, persists outcomes, and sends no privileged traffic or expiry", async () => {
    const user = userEvent.setup();
    const samples = createDemo()
      .users.filter(row => row.role !== "admin" && row.status === "active")
      .slice(0, 2);
    await settled("users");
    for (const row of samples)
      await user.click(
        screen.getByRole("checkbox", { name: `Select ${row.name}` })
      );
    await user.click(
      screen.getByRole("button", { name: "Suspend selected (2)" })
    );
    await finishConfirmation(
      user,
      "Suspend selected accounts",
      "Confirm suspension"
    );
    expect(screen.getByText(/2 accounts updated/)).toBeTruthy();
    expect(
      samples.every(
        row =>
          persisted().users.find(item => item.id === row.id)?.status ===
          "suspended"
      )
    ).toBe(true);
    expect(
      persisted().audit.filter(
        row =>
          row.action === "user.status" &&
          samples.some(sample => sample.id === row.targetId)
      )
    ).toHaveLength(2);
    const table = screen.getByRole("table");
    await user.click(
      within(table).getByRole("button", { name: new RegExp(samples[0].name) })
    );
    const profile = await screen.findByRole("dialog", {
      name: samples[0].name,
    });
    await user.click(
      within(profile).getByRole("button", { name: "Reinstate account" })
    );
    await finishConfirmation(user, "Reinstate account", "Reinstate account");
    expect(
      persisted().users.find(row => row.id === samples[0].id)?.status
    ).toBe("active");
    expect(screen.getByTestId("session-expired").textContent).toBe("false");
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(["Dismiss selected", "Return to review"])(
    "%s persists the real demo report decision without network, reload or session expiry",
    async label => {
      const user = userEvent.setup();
      const target = createDemo().reports.find(row => row.status === "open")!;
      await settled("reports");
      await user.click(
        screen.getByRole("checkbox", { name: `Select report ${target.id}` })
      );
      await user.click(screen.getByRole("button", { name: label }));
      await screen.findByText(/1 report updated/);
      expect(
        persisted().reports.find(row => row.id === target.id)?.status
      ).toBe(label === "Dismiss selected" ? "dismissed" : "reviewing");
      expect(persisted().audit[0].action).toBe("report.resolve");
      expect(screen.getByTestId("session-expired").textContent).toBe("false");
      expect(fetch).not.toHaveBeenCalled();
    }
  );

  it("reports partial demo failure honestly and retains the failed report selection for retry", async () => {
    const user = userEvent.setup();
    const data = createDemo();
    data.reports = data.reports
      .filter(row => row.status === "open")
      .slice(0, 2);
    const failedId = data.reports[1].id;
    const runAction = vi.fn(async (action: AdminAction) => {
      if ("id" in action && action.id === failedId)
        throw new Error("Synthetic sample failure");
    });
    render(
      <ReportsPage
        data={data}
        search=""
        can={() => true}
        runAction={runAction}
        busy={false}
        error=""
        refresh={vi.fn()}
      />
    );
    for (const row of data.reports)
      await user.click(
        screen.getByRole("checkbox", { name: `Select report ${row.id}` })
      );
    await user.click(screen.getByRole("button", { name: "Dismiss selected" }));
    await screen.findByText(/1 report updated, 1 failed/);
    expect(
      screen.getByText(/First issue: Synthetic sample failure/)
    ).toBeTruthy();
    expect(
      (
        screen.getByRole("checkbox", {
          name: `Select report ${failedId}`,
        }) as HTMLInputElement
      ).checked
    ).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("does not offer report bulk selection to a read-only actor or for self-subject reports", () => {
    const data = createDemo();
    data.reports[0].subjectUserId = data.actor.id;
    const view = render(
      <ReportsPage
        data={data}
        search=""
        can={() => true}
        runAction={vi.fn()}
        busy={false}
        error=""
        refresh={vi.fn()}
      />
    );
    expect(
      screen
        .getByRole("checkbox", { name: `Select report ${data.reports[0].id}` })
        .hasAttribute("disabled")
    ).toBe(true);
    view.rerender(
      <ReportsPage
        data={data}
        search=""
        can={() => false}
        runAction={vi.fn()}
        busy={false}
        error=""
        refresh={vi.fn()}
      />
    );
    expect(
      screen.getAllByRole("checkbox").every(box => box.hasAttribute("disabled"))
    ).toBe(true);
  });

  it("keeps live reports on the source workspace instead of the local runner", () => {
    const data = createDemo();
    data.connection.mode = "live";
    const runAction = vi.fn();
    render(
      <ReportsPage
        data={data}
        search=""
        can={() => true}
        runAction={runAction}
        refresh={vi.fn()}
        busy={false}
        error=""
      />
    );
    expect(screen.getByText(/Source reports are unavailable/)).not.toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(runAction).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(["users"] as const)(
    "retains the independent authorized live %s bulk path, not the local runner",
    async page => {
      const user = userEvent.setup();
      const data = createDemo();
      data.connection.mode = "live";
      const runAction = vi.fn();
      const refresh = vi.fn().mockResolvedValue(undefined);
      const target =
        page === "users"
          ? data.users.find(
              row => row.role !== "admin" && row.status === "active"
            )!
          : data.reports.find(row => row.status === "open")!;
      vi.mocked(fetch).mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          applied: 1,
          skipped: 0,
          failed: 0,
          results: [{ id: target.id, status: "applied" }],
        }),
      } as Response);
      const props = {
        data,
        search: "",
        can: () => true,
        runAction,
        refresh,
        busy: false,
        error: "",
      };
      render(
        page === "users" ? <UsersPage {...props} /> : <ReportsPage {...props} />
      );
      const selection =
        page === "users"
          ? `Select ${data.users.find(row => row.id === target.id)!.name}`
          : `Select report ${target.id}`;
      await user.click(screen.getByRole("checkbox", { name: selection }));
      await user.click(
        screen.getByRole("button", {
          name: page === "users" ? "Suspend selected (1)" : "Dismiss selected",
        })
      );
      if (page === "users")
        await finishConfirmation(user, "Suspend account", "Confirm suspension");
      await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
      expect(fetch).toHaveBeenCalledOnce();
      expect(vi.mocked(fetch).mock.calls[0][0]).toBe(`/api/admin/bulk/${page}`);
      expect(vi.mocked(fetch).mock.calls[0][1]?.credentials).toBe("include");
      expect(runAction).not.toHaveBeenCalled();
    }
  );
});
