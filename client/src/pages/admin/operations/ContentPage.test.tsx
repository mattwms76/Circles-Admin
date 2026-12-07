// Author: Grok
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createDemo } from "@/admin/demo";
import type { AdminAction } from "@shared/admin";
import { daysLeft } from "@shared/removal-hold";
import { ContentPage } from "./ContentPage";
import { formatDate } from "./shared";

function renderPage(
  overrides: Partial<Parameters<typeof ContentPage>[0]> = {}
) {
  const data = createDemo();
  const runAction = vi.fn().mockResolvedValue(undefined);
  const view = render(
    <ContentPage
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

async function showRemoved() {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Removed" }));
  return user;
}

function cardFor(postId: string) {
  return screen.getAllByRole("article").find(card =>
    within(card).queryByRole("button", {
      name: new RegExp(`post ${postId}$`),
    })
  );
}

describe("ContentPage removal hold", () => {
  beforeEach(() => {
    window.history.replaceState({}, "", "/");
  });

  it("shows held posts with their deletion date and days left", async () => {
    const { data } = renderPage();
    await showRemoved();
    const held = data.posts.find(
      p => p.status === "removed" && !p.purgedAt && !p.appealPending
    )!;
    const left = daysLeft(held.purgeAfter!);
    expect(
      screen.getAllByText(
        `Held · deletes on ${formatDate(held.purgeAfter!)} (${left} ${left === 1 ? "day" : "days"} left)`
      ).length
    ).toBeGreaterThan(0);
    expect(cardFor(held.id)).toBeDefined();
    expect(
      within(cardFor(held.id)!).getByRole("button", {
        name: `Restore post ${held.id}`,
      })
    ).not.toBeNull();
  });

  it("shows a pending appeal as held until decided, with restore", async () => {
    const { data } = renderPage();
    await showRemoved();
    const appeal = data.posts.find(p => p.appealPending)!;
    expect(
      screen.getByText("Appeal pending · held until decided")
    ).not.toBeNull();
    expect(cardFor(appeal.id)).toBeDefined();
  });

  it("shows purged posts as permanently deleted without restore", async () => {
    const { data } = renderPage();
    await showRemoved();
    const purged = data.posts.find(p => p.purgedAt)!;
    expect(
      screen.getByText(
        `Permanently deleted on ${formatDate(purged.purgedAt!)} · record kept`
      )
    ).not.toBeNull();
    expect(
      screen.queryByRole("button", { name: `Restore post ${purged.id}` })
    ).toBeNull();
  });

  it("states the 90-day hold in the remove confirmation", async () => {
    const user = userEvent.setup();
    const { data, runAction } = renderPage();
    const post = data.posts.find(p => p.status === "published")!;
    await user.click(
      screen.getByRole("button", { name: `Remove post ${post.id}` })
    );
    const dialog = screen.getByRole("dialog");
    expect(dialog.textContent).toContain("held for 90 days");
    expect(dialog.textContent).toContain("permanently deleted");
    await user.type(within(dialog).getByRole("textbox"), "Spam content");
    await user.click(
      within(dialog).getByRole("button", { name: "Remove content" })
    );
    expect(runAction).toHaveBeenCalledWith({
      type: "post.status",
      id: post.id,
      value: "removed",
      note: "Spam content",
    });
  });

  it("restores a held post through the confirmation", async () => {
    const { data, runAction } = renderPage();
    const user = await showRemoved();
    const held = data.posts.find(
      p => p.status === "removed" && !p.purgedAt && !p.appealPending
    )!;
    await user.click(
      screen.getByRole("button", { name: `Restore post ${held.id}` })
    );
    const dialog = screen.getByRole("dialog");
    expect(dialog.textContent).toContain("visible again exactly as before");
    await user.type(within(dialog).getByRole("textbox"), "Overturned");
    await user.click(
      within(dialog).getByRole("button", { name: "Restore content" })
    );
    expect(runAction).toHaveBeenCalledWith({
      type: "post.status",
      id: held.id,
      value: "published",
      note: "Overturned",
    });
  });
});
