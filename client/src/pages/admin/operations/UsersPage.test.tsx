// Author: Grok
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createDemo } from "@/admin/demo";
import type { AdminAction } from "@shared/admin";
import { UsersPage } from "./UsersPage";

function renderPage(overrides: Partial<Parameters<typeof UsersPage>[0]> = {}) {
  const data = createDemo();
  const runAction = vi.fn().mockResolvedValue(undefined);
  const view = render(
    <UsersPage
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

describe("UsersPage", () => {
  beforeEach(() => {
    window.history.replaceState({}, "", "/");
  });

  it("renders member rows with their identity and counts them in the header", () => {
    const { data } = renderPage();

    expect(screen.getByRole("heading", { name: "Users" })).not.toBeNull();
    expect(screen.getByText(`${data.users.length} matching`)).not.toBeNull();
    // The first page of rows must actually show members, not an empty table.
    const table = screen.getByRole("table");
    expect(within(table).getByText(data.users[0].name)).not.toBeNull();
  });

  it("narrows the table by the search term and reports the new match count", async () => {
    const user = userEvent.setup();
    const { data } = renderPage();
    const target = data.users[0];

    await user.type(
      screen.getByLabelText("Search users by name, handle, or email"),
      target.handle
    );

    expect(screen.getByText("1 matching")).not.toBeNull();
    const table = screen.getByRole("table");
    expect(within(table).getByText(target.name)).not.toBeNull();
    // A term that matches one member must not leave another member row behind.
    const other = data.users.find(member => member.id !== target.id);
    expect(within(table).queryByText(other!.name)).toBeNull();
  });

  it("shows the empty state when nothing matches", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.type(
      screen.getByLabelText("Search users by name, handle, or email"),
      "zzz-no-such-member"
    );

    expect(screen.queryByRole("table")).toBeNull();
    const empty = screen.getByRole("status");
    expect(empty.textContent).toContain("No users match these filters");
    // A dead end must give the operator a way back to the full list.
    expect(
      screen.getByRole("button", { name: "Clear filters" })
    ).not.toBeNull();
  });

  it("filters to a single account standing", async () => {
    const user = userEvent.setup();
    const { data } = renderPage();
    const suspended = data.users.filter(user => user.status === "suspended");
    expect(suspended.length).toBeGreaterThan(0);

    await user.click(screen.getByRole("button", { name: "Suspended" }));

    expect(screen.getByText(`${suspended.length} matching`)).not.toBeNull();
    const table = screen.getByRole("table");
    for (const member of suspended) {
      expect(within(table).getByText(member.name)).not.toBeNull();
    }
  });

  it("does not offer selection when the operator is read-only", () => {
    renderPage({
      can: type => type !== "user.status" && type !== "user.verify",
    });
    const boxes = screen.getAllByRole("checkbox");
    expect(boxes.every(box => box.hasAttribute("disabled"))).toBe(true);
  });

  it.each(["request", "reload"] as const)(
    "keeps confirmation retryable after a live %s failure and retains only uncommitted selections",
    async failure => {
      const user = userEvent.setup();
      const data = createDemo();
      data.connection.mode = "live";
      const target = data.users.find(
        member => member.role !== "admin" && member.status === "active"
      )!;
      data.users = [target];
      const message = `Synthetic ${failure} failure`;
      const fetchMock = vi.spyOn(globalThis, "fetch");
      const refresh = vi.fn().mockResolvedValue(undefined);
      if (failure === "request") {
        fetchMock.mockRejectedValue(new Error(message));
      } else {
        fetchMock.mockResolvedValue({
          ok: true,
          status: 200,
          json: async () => ({
            applied: 1,
            skipped: 0,
            failed: 0,
            results: [{ id: target.id, status: "applied" }],
          }),
        } as Response);
        refresh.mockRejectedValue(new Error(message));
      }
      const { runAction } = renderPage({ data, refresh });
      const checkbox = screen.getByRole("checkbox", {
        name: `Select ${target.name}`,
      }) as HTMLInputElement;
      await user.click(checkbox);
      await user.click(
        screen.getByRole("button", { name: "Suspend selected (1)" })
      );
      const dialog = await screen.findByRole("dialog", {
        name: "Suspend account",
      });
      await user.type(
        within(dialog).getByLabelText("Reason for this action"),
        "  Synthetic moderation reason  "
      );
      const confirmButton = within(dialog).getByRole("button", {
        name: "Confirm suspension",
      });
      await user.click(confirmButton);

      await waitFor(() =>
        expect(within(dialog).getByRole("alert").textContent).toBe(message)
      );
      expect(screen.getByRole("dialog", { name: "Suspend account" })).toBe(
        dialog
      );
      expect(confirmButton.hasAttribute("disabled")).toBe(false);
      expect(
        within(dialog)
          .getByRole("button", { name: "Cancel" })
          .hasAttribute("disabled")
      ).toBe(false);
      expect(checkbox.checked).toBe(failure === "request");
      expect(fetchMock).toHaveBeenCalledOnce();
      expect(fetchMock.mock.calls[0][0]).toBe("/api/admin/bulk/users");
      expect(fetchMock.mock.calls[0][1]).toMatchObject({
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "x-circles-admin": "1",
        },
      });
      expect(JSON.parse(fetchMock.mock.calls[0][1]!.body as string)).toEqual({
        ids: [target.id],
        value: "suspended",
        note: "Synthetic moderation reason",
        batchId: expect.any(String),
      });
      expect(runAction).not.toHaveBeenCalled();
      if (failure === "request") {
        expect(refresh).not.toHaveBeenCalled();
        expect(screen.queryByText(/account(?:s)? updated/)).toBeNull();
      } else {
        expect(refresh).toHaveBeenCalledOnce();
        expect(screen.getByText(/1 account updated/)).not.toBeNull();
      }
    }
  );

  it("surfaces an action error the parent reports", () => {
    renderPage({
      error: "The connection dropped before the action completed.",
    });
    expect(
      screen.getByText("The connection dropped before the action completed.")
    ).not.toBeNull();
  });
});
