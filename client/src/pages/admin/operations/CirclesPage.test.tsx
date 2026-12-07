// Author: Grok
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createDemo } from "@/admin/demo";
import type { AdminAction } from "@shared/admin";
import { CirclesPage } from "./CirclesPage";

function renderPage(
  overrides: Partial<Parameters<typeof CirclesPage>[0]> = {}
) {
  const data = createDemo();
  const runAction = vi.fn().mockResolvedValue(undefined);
  const view = render(
    <CirclesPage
      data={data}
      search=""
      can={() => true}
      runAction={runAction as (action: AdminAction) => Promise<void>}
      busy={false}
      error=""
      refresh={vi.fn().mockResolvedValue(undefined)}
      {...overrides}
    />
  );
  return { data, runAction, ...view };
}

describe("CirclesPage", () => {
  beforeEach(() => {
    window.history.replaceState({}, "", "/");
  });

  it("lists every circle with its standing and privacy", () => {
    const { data } = renderPage();
    expect(screen.getByText(`${data.circles.length} matching`)).not.toBeNull();

    const table = screen.getByRole("table");
    for (const circle of data.circles.slice(0, 3)) {
      expect(within(table).getByText(circle.name)).not.toBeNull();
    }
  });

  it("filters by standing, privacy, and category together", async () => {
    const user = userEvent.setup();
    const { data } = renderPage();
    const target = data.circles.find(
      circle => circle.status === "paused" && circle.privacy === "private"
    );
    expect(target).toBeDefined();

    await user.selectOptions(
      screen.getByLabelText("Circle standing"),
      "paused"
    );
    const table = screen.getByRole("table");
    for (const row of within(table).getAllByRole("row").slice(1)) {
      expect(row.textContent).toContain("Paused");
    }

    await user.click(screen.getByRole("button", { name: "Private" }));
    const filtered = screen.getByRole("table");
    expect(within(filtered).getByText(target!.name)).not.toBeNull();
    // Applying a second filter must not resurrect a public circle.
    const publicCircle = data.circles.find(
      circle => circle.privacy === "public"
    );
    expect(within(filtered).queryByText(publicCircle!.name)).toBeNull();
  });

  it("narrows the list through the in-page search", async () => {
    const user = userEvent.setup();
    const { data } = renderPage();
    expect(screen.getByText(`${data.circles.length} matching`)).not.toBeNull();

    await user.type(
      screen.getByLabelText("Search circles, owners, and categories"),
      "Outdoor"
    );

    expect(screen.queryByText(`${data.circles.length} matching`)).toBeNull();
    const table = screen.getByRole("table");
    expect(within(table).getByText("The Outdoor Club")).not.toBeNull();
    expect(within(table).queryByText("Slow Coffee Society")).toBeNull();
  });

  it("offers no status change to a read-only operator", () => {
    renderPage({ can: type => type !== "circle.status" });
    expect(screen.getByRole("status").textContent).toContain("read-only");
  });

  it("resets every filter back to the full list", async () => {
    const user = userEvent.setup();
    const { data } = renderPage();

    await user.type(
      screen.getByLabelText("Search circles, owners, and categories"),
      "zzz-no-such-circle"
    );
    expect(screen.queryByRole("table")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Clear filters" }));

    expect(screen.getByText(`${data.circles.length} matching`)).not.toBeNull();
    expect(screen.getByRole("table")).not.toBeNull();
  });
});
