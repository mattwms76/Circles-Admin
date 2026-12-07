// Author: Grok
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createDemo } from "@/admin/demo";
import { UsersPage } from "./UsersPage";

function fixture(mode: "demo" | "live" = "demo") {
  const data = createDemo();
  data.connection.mode = mode;
  const target = data.users.find(
    row => row.id !== data.actor.id && row.role !== "admin"
  );
  if (!target) throw new Error("No synthetic target");
  target.verified = false;
  data.users = [target];
  const runAction = vi.fn().mockResolvedValue(undefined);
  render(
    <UsersPage
      data={data}
      search=""
      can={() => true}
      runAction={runAction}
      busy={false}
      error=""
      refresh={vi.fn()}
    />
  );
  return { target, runAction };
}

beforeEach(() => window.history.replaceState({}, "", "/"));
describe("G13 legacy Admin Users badge copy", () => {
  it("labels the legacy operator badge demo-only, with no KYC/auth promise", async () => {
    const user = userEvent.setup();
    const { target, runAction } = fixture();
    expect(
      screen.getByText(/not identity \(KYC\), email, age/).textContent
    ).toContain("grant no privileges");
    await user.click(
      screen.getByRole("button", { name: new RegExp(target.name) })
    );
    const dialog = screen.getByRole("dialog", { name: target.name });
    await user.click(
      within(dialog).getByRole("button", { name: "Add demo badge" })
    );
    expect(runAction).toHaveBeenCalledWith({
      type: "user.verify",
      id: target.id,
      value: true,
      note: "Demo operator-approved badge added.",
    });
  });
  it("does not render an unwired live legacy badge button even when can reports true", async () => {
    const user = userEvent.setup();
    const { target, runAction } = fixture("live");
    await user.click(
      screen.getByRole("button", { name: new RegExp(target.name) })
    );
    const dialog = screen.getByRole("dialog", { name: target.name });
    expect(
      within(dialog).queryByRole("button", {
        name: /badge|verify|verification/i,
      })
    ).toBeNull();
    expect(screen.getByText(/approved data workspace/)).not.toBeNull();
    expect(runAction).not.toHaveBeenCalled();
  });
});
