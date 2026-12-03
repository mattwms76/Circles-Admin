import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createDemo } from "@/admin/demo";
import type { AdminAction } from "@shared/admin";
import { SettingsPage } from "./SettingsPage";

function renderSettings() {
  return render(
    <SettingsPage
      data={createDemo()}
      can={() => true}
      runAction={
        vi.fn().mockResolvedValue(undefined) as (
          action: AdminAction
        ) => Promise<void>
      }
      busy={false}
      error=""
      refresh={vi.fn().mockResolvedValue(undefined)}
    />
  );
}

/** A real in-app link outside the page, so the navigation guard sees a genuine anchor click. */
function addLink() {
  const link = document.createElement("a");
  link.setAttribute("data-guard-probe", "");
  link.href = "/audit";
  link.textContent = "Audit log elsewhere";
  document.body.appendChild(link);
  // The guard stops propagation at the document, so a probe only sees clicks it lets through.
  let reached: boolean | null = null;
  link.addEventListener("click", event => {
    reached = !event.defaultPrevented;
    event.preventDefault();
  });
  return { link, outcome: () => reached, remove: () => link.remove() };
}

describe("Settings navigation guard", () => {
  afterEach(() => {
    cleanup();
    document
      .querySelectorAll("a[data-guard-probe]")
      .forEach(node => node.remove());
  });

  it("holds an unsaved leave behind the app dialog, not a native prompt", async () => {
    const native = vi.spyOn(window, "confirm");
    const user = userEvent.setup();
    renderSettings();
    await user.type(screen.getByLabelText("Application name"), " edited");
    const { link, outcome, remove } = addLink();

    await user.click(link);

    expect(native).not.toHaveBeenCalled();
    expect(await screen.findByText("Discard unsaved settings?")).toBeTruthy();
    expect(outcome()).toBeNull(); // held: the click never reached the link
    remove();
    native.mockRestore();
  });

  it("keeps the user on the page when they choose Keep editing", async () => {
    const user = userEvent.setup();
    renderSettings();
    await user.type(screen.getByLabelText("Application name"), " edited");
    const { link, outcome, remove } = addLink();

    await user.click(link);
    await user.click(
      await screen.findByRole("button", { name: "Keep editing" })
    );

    expect(screen.queryByText("Discard unsaved settings?")).toBeNull();
    expect(outcome()).toBeNull();
    remove();
  });

  it("lets the navigation through once the user chooses Discard and leave", async () => {
    const user = userEvent.setup();
    renderSettings();
    await user.type(screen.getByLabelText("Application name"), " edited");
    const { link, outcome, remove } = addLink();

    await user.click(link);
    await user.click(
      await screen.findByRole("button", { name: "Discard and leave" })
    );

    expect(outcome()).toBe(true); // reached the link un-prevented: the navigation goes ahead
    remove();
  });
});
