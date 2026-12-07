// Author: Grok
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createDemo } from "@/admin/demo";
import type { AdminAction } from "@shared/admin";
import { ReportsPage } from "./ReportsPage";
import type { PageProps } from "./shared";

function renderPage(overrides: Partial<PageProps> = {}) {
  const data = createDemo();
  const runAction = vi.fn().mockResolvedValue(undefined);
  const props: PageProps = {
    data,
    search: "",
    can: () => true,
    runAction: runAction as (action: AdminAction) => Promise<void>,
    busy: false,
    error: "",
    refresh: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
  const view = render(<ReportsPage {...props} />);
  return { ...view, data: props.data, runAction, props };
}

beforeEach(() => window.history.replaceState({}, "", "/reports"));

describe("Reports queue responsive filter contract", () => {
  it("keeps common statuses and desktop controls, toggles phone secondary filters, and resets every filter", async () => {
    const user = userEvent.setup();
    const { container } = renderPage();
    const statuses = screen.getByRole("group", { name: "Filter records" });
    expect(
      within(statuses).getByRole("button", { name: "Open" })
    ).not.toBeNull();
    const toggle = screen.getByRole("button", { name: /Secondary filters/ });
    const secondary = container.querySelector(".report-secondary-filters")!;
    expect(toggle.getAttribute("aria-controls")).toBe(secondary.id);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(secondary.getAttribute("data-open")).toBe("false");
    // No hidden attribute: CSS owns phone-only collapse and desktop visibility.
    expect(secondary.hasAttribute("hidden")).toBe(false);
    expect(
      within(secondary as HTMLElement).getAllByRole("combobox")
    ).toHaveLength(3);
    await user.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(secondary.getAttribute("data-open")).toBe("true");
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Priority" }),
      "high"
    );
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Assignment" }),
      "unassigned"
    );
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Sort reports" }),
      "oldest"
    );
    expect(toggle.textContent).toContain("3");
    expect(
      screen.getByText(
        "Active secondary filters: High priority · Unassigned · Oldest first"
      )
    ).not.toBeNull();
    await user.click(toggle);
    expect(secondary.getAttribute("data-open")).toBe("false");
    expect(
      screen.getByText(
        "Active secondary filters: High priority · Unassigned · Oldest first"
      )
    ).not.toBeNull();
    await user.click(within(statuses).getByRole("button", { name: "Open" }));
    await user.click(screen.getByRole("button", { name: "Reset filters" }));
    expect(
      (screen.getByRole("combobox", { name: "Priority" }) as HTMLSelectElement)
        .value
    ).toBe("all");
    expect(
      (
        screen.getByRole("combobox", {
          name: "Assignment",
        }) as HTMLSelectElement
      ).value
    ).toBe("all");
    expect(
      (
        screen.getByRole("combobox", {
          name: "Sort reports",
        }) as HTMLSelectElement
      ).value
    ).toBe("priority");
    expect(
      within(statuses)
        .getByRole("button", { name: "All" })
        .getAttribute("aria-pressed")
    ).toBe("true");
    expect(toggle.textContent).toContain("0");
    expect(screen.queryByText(/^Active secondary filters:/)).toBeNull();
  });

  it("resets pagination when assignment or sorting changes", async () => {
    const user = userEvent.setup();
    const data = createDemo();
    data.reports = Array.from({ length: 12 }, (_, i) => ({
      ...data.reports[0],
      id: String(5000 + i),
      reviewer: data.actor.name,
    }));
    renderPage({ data });
    await user.click(screen.getByRole("button", { name: "Next page" }));
    expect(screen.getByText("Page 2 of 2")).not.toBeNull();
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Assignment" }),
      "mine"
    );
    expect(screen.getByText("Page 1 of 2")).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Next page" }));
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Sort reports" }),
      "newest"
    );
    expect(screen.getByText("Page 1 of 2")).not.toBeNull();
  });

  it("offers a visible reset for filtered empty results without implying the whole queue is empty", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByRole("searchbox"), "synthetic-no-match");
    expect(screen.getByText("No reports match these filters")).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Reset filters" }));
    expect(screen.queryByText("No reports match these filters")).toBeNull();
    expect(
      screen.getAllByRole("button", { name: "Review" }).length
    ).toBeGreaterThan(0);
  });
});

describe("Reports compact review and exact decisions", () => {
  it("opens the exact deep-linked report and repeats its permitted target and decision in final confirmation", async () => {
    const user = userEvent.setup();
    window.history.replaceState({}, "", "/reports?record=1042");
    const { data, runAction } = renderPage();
    const report = data.reports.find(row => row.id === "1042")!;
    const post = data.posts.find(row => row.id === report.postId)!;
    const drawer = screen.getByRole("dialog", { name: "Report review" });
    const actions = within(drawer).getByRole("region", {
      name: "Report decision actions",
    });
    expect(actions.className).toContain("report-review-actions");
    expect(actions.textContent).toContain(`Report #${report.id}`);
    expect(actions.textContent).toContain(report.subject);
    expect(actions.textContent).toContain(`Post #${post.id}`);
    expect(actions.textContent).toContain(`${post.circle} (#${post.circleId})`);
    await user.type(
      within(actions).getByRole("textbox", { name: "Reviewer note" }),
      "Synthetic audit reason"
    );
    await user.click(
      within(actions).getByRole("button", { name: "Remove and resolve" })
    );
    const confirm = screen.getByRole("dialog", {
      name: "Remove content and resolve report",
    });
    expect(confirm.textContent).toContain(`Report #${report.id}`);
    expect(confirm.textContent).toContain(`Post #${post.id}`);
    expect(confirm.textContent).toContain(`${post.circle} (#${post.circleId})`);
    expect(confirm.textContent).toContain(
      "Selected decision: Remove and resolve"
    );
    expect(confirm.textContent).toContain("held for 90 days");
    await user.click(
      within(confirm).getByRole("button", { name: "Remove and resolve" })
    );
    expect(runAction.mock.calls.map(([action]) => action)).toEqual([
      {
        type: "post.status",
        id: post.id,
        value: "removed",
        note: "Synthetic audit reason",
      },
      {
        type: "report.resolve",
        id: report.id,
        value: "resolved",
        note: "Synthetic audit reason",
      },
    ]);
  });

  it("keeps the reviewer draft when final decision review is cancelled", async () => {
    const user = userEvent.setup();
    window.history.replaceState({}, "", "/reports?record=1042");
    const { runAction } = renderPage();
    const actions = screen.getByRole("region", {
      name: "Report decision actions",
    });
    await user.type(
      within(actions).getByRole("textbox"),
      "Keep this synthetic draft"
    );
    await user.click(within(actions).getByRole("button", { name: "Dismiss" }));
    const confirm = screen.getByRole("dialog", { name: "Dismiss report" });
    expect(confirm.textContent).toContain("Selected decision: Dismiss report");
    await user.click(within(confirm).getByRole("button", { name: "Cancel" }));
    expect(
      (within(actions).getByRole("textbox") as HTMLTextAreaElement).value
    ).toBe("Keep this synthetic draft");
    expect(runAction).not.toHaveBeenCalled();
  });

  it("preserves self-review and role restrictions with discoverable explanations", async () => {
    window.history.replaceState({}, "", "/reports?record=1042");
    const data = createDemo();
    data.reports[0].subjectUserId = data.actor.id;
    const { rerender, props } = renderPage({ data });
    let actions = screen.getByRole("region", {
      name: "Report decision actions",
    });
    expect(actions.textContent).toContain(
      "You cannot review a report concerning your own account."
    );
    expect(
      (
        within(actions).getByRole("button", {
          name: "Resolve",
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);
    data.reports[0].subjectUserId = "synthetic-other-subject";
    rerender(<ReportsPage {...props} data={{ ...data }} can={() => false} />);
    actions = screen.getByRole("region", { name: "Report decision actions" });
    expect(actions.textContent).toContain(
      "Your role cannot make report decisions."
    );
    expect(
      (
        within(actions).getByRole("button", {
          name: "Remove and resolve",
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);
  });

  it("clears selected rows, filters, target, and reviewer notes on account or role change", async () => {
    const user = userEvent.setup();
    const { props, rerender } = renderPage();
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Sort reports" }),
      "oldest"
    );
    await user.click(
      screen.getByRole("checkbox", { name: "Select report 1042" })
    );
    await user.click(screen.getAllByRole("button", { name: "Review" })[0]);
    await user.type(
      screen.getByRole("textbox", { name: "Reviewer note" }),
      "Sensitive synthetic draft"
    );
    rerender(
      <ReportsPage
        {...props}
        data={{
          ...props.data,
          actor: {
            ...props.data.actor,
            id: "synthetic-other-operator",
            role: "admin",
          },
        }}
      />
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(
      screen.queryByRole("region", { name: "Bulk report actions" })
    ).toBeNull();
    expect(
      (
        screen.getByRole("combobox", {
          name: "Sort reports",
        }) as HTMLSelectElement
      ).value
    ).toBe("priority");
    await user.click(screen.getAllByRole("button", { name: "Review" })[0]);
    expect(
      (
        screen.getByRole("textbox", {
          name: "Reviewer note",
        }) as HTMLTextAreaElement
      ).value
    ).toBe("");
  });

  it("does not render legacy rows or actions when directly given a live summary", () => {
    const data = createDemo();
    data.connection.mode = "live";
    renderPage({ data });
    expect(screen.getByText(/Source reports are unavailable/)).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Review" })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(
      screen
        .getByRole("link", { name: "Open Mobile data workspace" })
        .getAttribute("href")
    ).toBe("/data");
  });
});

describe("Reports decision payload and availability contracts", () => {
  it.each([
    { button: "Resolve", label: "Resolve report", value: "resolved" },
    { button: "Dismiss", label: "Dismiss report", value: "dismissed" },
  ] as const)(
    "submits the exact $value report decision with its audit reason",
    async ({ button, label, value }) => {
      const user = userEvent.setup();
      window.history.replaceState({}, "", "/reports?record=1042");
      const { runAction } = renderPage();
      const actions = screen.getByRole("region", {
        name: "Report decision actions",
      });
      await user.click(within(actions).getByRole("button", { name: button }));
      const confirm = screen.getByRole("dialog", { name: label });
      expect(confirm.textContent).toContain(`Selected decision: ${label}`);
      expect(confirm.textContent).toContain("Report #1042");
      await user.type(
        within(confirm).getByRole("textbox"),
        "Synthetic decision reason"
      );
      await user.click(within(confirm).getByRole("button", { name: label }));
      expect(runAction).toHaveBeenCalledExactlyOnceWith({
        type: "report.resolve",
        id: "1042",
        value,
        note: "Synthetic decision reason",
      });
    }
  );

  it("explains pending actions and preserves disabled controls", () => {
    window.history.replaceState({}, "", "/reports?record=1042");
    renderPage({ busy: true });
    const actions = screen.getByRole("region", {
      name: "Report decision actions",
    });
    expect(actions.textContent).toContain("A report action is pending.");
    for (const button of within(actions).getAllByRole("button")) {
      expect((button as HTMLButtonElement).disabled).toBe(true);
    }
  });

  it("keeps the exact report/post target but does not invent unavailable circle context", () => {
    window.history.replaceState({}, "", "/reports?record=1042");
    const data = createDemo();
    const report = data.reports.find(row => row.id === "1042")!;
    data.posts = [];
    renderPage({ data });
    const actions = screen.getByRole("region", {
      name: "Report decision actions",
    });
    expect(actions.textContent).toContain(`Report #${report.id}`);
    expect(actions.textContent).toContain(`Post #${report.postId}`);
    expect(actions.textContent).toContain(
      "Circle unavailable in this workspace"
    );
    expect(
      (
        within(actions).getByRole("button", {
          name: "Remove and resolve",
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);
  });
});

describe("Reports review target lifetime", () => {
  it("clears a vanished report’s confirmation instead of reusing its decision on another report", async () => {
    const user = userEvent.setup();
    window.history.replaceState({}, "", "/reports?record=1042");
    const { props, rerender, runAction } = renderPage();
    const actions = screen.getByRole("region", {
      name: "Report decision actions",
    });
    await user.click(within(actions).getByRole("button", { name: "Resolve" }));
    expect(
      screen.getByRole("dialog", { name: "Resolve report" })
    ).not.toBeNull();
    rerender(
      <ReportsPage
        {...props}
        data={{
          ...props.data,
          reports: props.data.reports.filter(report => report.id !== "1042"),
        }}
      />
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(screen.getAllByRole("button", { name: "Review" })[0]);
    expect(
      screen.getByRole("dialog", { name: "Report review" })
    ).not.toBeNull();
    expect(screen.queryByRole("dialog", { name: "Resolve report" })).toBeNull();
    expect(runAction).not.toHaveBeenCalled();
  });
});
