// Author: Grok
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createDemo } from "@/admin/demo";
import type { AdminAction } from "@shared/admin";
import { ReportsPage } from "./ReportsPage";

function renderReport(reportId: string) {
  window.history.replaceState({}, "", `/?record=${reportId}`);
  const data = createDemo();
  const runAction = vi.fn().mockResolvedValue(undefined);
  render(
    <ReportsPage
      data={data}
      search=""
      can={() => true}
      runAction={runAction as (action: AdminAction) => Promise<void>}
      busy={false}
      error=""
      refresh={vi.fn().mockResolvedValue(undefined)}
    />
  );
  return { data, runAction };
}

describe("ReportsPage removal hold", () => {
  afterEach(() => window.history.replaceState({}, "", "/"));

  it("shows the held post's deletion date and restores it", async () => {
    const user = userEvent.setup();
    const { data, runAction } = renderReport("1041");
    const report = data.reports.find(r => r.id === "1041")!;
    expect(data.posts.find(p => p.id === report.postId)!.status).toBe(
      "removed"
    );
    const drawer = screen.getByRole("dialog");
    expect(within(drawer).getByTestId("removal-hold").textContent).toMatch(
      /^Held · deletes on .+ \(\d+ days? left\)$/
    );
    await user.click(
      within(drawer).getByRole("button", { name: "Restore post" })
    );
    const confirm = screen
      .getAllByRole("dialog")
      .find(d => d.textContent?.includes("visible again exactly as before"))!;
    await user.type(within(confirm).getByRole("textbox"), "Overturned");
    await user.click(
      within(confirm).getByRole("button", { name: "Restore post" })
    );
    expect(runAction).toHaveBeenCalledWith({
      type: "post.status",
      id: report.postId,
      value: "published",
      note: "Overturned",
    });
  });

  it("states the 90-day hold before removing and resolving", async () => {
    const user = userEvent.setup();
    renderReport("1042");
    const drawer = screen.getByRole("dialog");
    await user.click(
      within(drawer).getByRole("button", { name: "Remove and resolve" })
    );
    const confirm = screen
      .getAllByRole("dialog")
      .find(d => d.textContent?.includes("held for 90 days"));
    expect(confirm).toBeDefined();
  });
});
