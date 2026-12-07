// Author: Grok
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDemo } from "@/admin/demo";
import { CirclesPage } from "./CirclesPage";

beforeEach(() => {
  window.history.replaceState({}, "", "/");
});
afterEach(cleanup);

describe("G14 Circles source pause entry point", () => {
  it("does not dispatch legacy status as a source pause even with permissive cached permissions", async () => {
    const data = createDemo();
    data.connection.mode = "live";
    const runAction = vi.fn().mockResolvedValue(undefined);
    render(
      <CirclesPage
        data={data}
        search={data.circles[0].name}
        can={() => true}
        runAction={runAction}
        busy={false}
        error=""
        refresh={vi.fn()}
      />
    );
    expect(
      screen.getByText(/For an approved source pause, use Data Workspace/)
    ).toBeTruthy();
    const user = userEvent.setup();
    await user.click(
      screen.getByRole("button", { name: new RegExp(data.circles[0].name) })
    );
    const dialog = screen.getByRole("dialog", { name: data.circles[0].name });
    const button = within(dialog).getByRole("button", {
      name: /Pause circle|Reactivate circle/,
    });
    expect(button.hasAttribute("disabled")).toBe(true);
    await user.click(button);
    expect(runAction).not.toHaveBeenCalled();
  });

  it("labels demo status changes honestly and retains the local demo action", async () => {
    const data = createDemo();
    const runAction = vi.fn().mockResolvedValue(undefined);
    render(
      <CirclesPage
        data={data}
        search={data.circles[0].name}
        can={() => true}
        runAction={runAction}
        busy={false}
        error=""
        refresh={vi.fn()}
      />
    );
    expect(
      screen.getByText("Circle status controls here change demo data only.")
    ).toBeTruthy();
    const user = userEvent.setup();
    await user.click(
      screen.getByRole("button", { name: new RegExp(data.circles[0].name) })
    );
    const detail = screen.getByRole("dialog", { name: data.circles[0].name });
    await user.click(
      within(detail).getByRole("button", {
        name: /Pause circle|Reactivate circle/,
      })
    );
    const confirmation = screen.getByRole("dialog", {
      name: /Pause circle|Reactivate circle/,
    });
    expect(within(confirmation).getByText(/demo data only/)).toBeTruthy();
    await user.type(
      within(confirmation).getByLabelText("Reason for this action"),
      "Synthetic local demo reason"
    );
    await user.click(
      within(confirmation).getByRole("button", {
        name: /Pause circle|Reactivate circle/,
      })
    );
    expect(runAction).toHaveBeenCalledWith({
      type: "circle.status",
      id: data.circles[0].id,
      value: data.circles[0].status === "active" ? "paused" : "active",
      note: "Synthetic local demo reason",
    });
  });
});
