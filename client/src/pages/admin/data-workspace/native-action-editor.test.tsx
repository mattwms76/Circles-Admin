// Author: Grok
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { createDemo } from "@/admin/demo";
import type { MobileTable, NativeAction } from "@shared/parity";
import { NativeActionEditor } from "./native-action-editor";
import {
  actionAvailableForRow,
  type NativeActionType,
  type Row,
} from "./model";

const actor = {
  ...createDemo().actor,
  id: "synthetic-operator",
  role: "admin" as const,
};

function editor(
  action: NativeActionType,
  row: Row,
  table: MobileTable = "users"
) {
  const onApply = vi
    .fn<(action: NativeAction, requestId: string) => Promise<void>>()
    .mockResolvedValue(undefined);
  const onOpenChange = vi.fn();
  const props = {
    open: true,
    action,
    row,
    table,
    scope: "",
    actor,
    onApply,
    onOpenChange,
  };
  const rendered = render(<NativeActionEditor {...props} />);
  return { ...rendered, props, onApply, onOpenChange };
}

async function confirm(
  user: ReturnType<typeof userEvent.setup>,
  reason = "Synthetic operational review"
) {
  await user.click(
    screen.getByRole("button", { name: "Review source action" })
  );
  const dialog = screen.getByRole("dialog", { name: /^Confirm / });
  await user.type(
    within(dialog).getByRole("textbox", { name: "Reason for this action" }),
    reason
  );
  const apply = within(dialog)
    .getAllByRole("button")
    .find(button => !/return to edit|cancel/i.test(button.textContent ?? ""));
  if (!apply) throw new Error("Missing source confirmation button");
  await user.click(apply);
}

describe("native editor exact source identifiers", () => {
  it.each([
    { type: "user.suspend" as const, suspended: false },
    { type: "user.unsuspend" as const, suspended: true },
  ])(
    "submits the users-directory id for $type",
    async ({ type, suspended }) => {
      const user = userEvent.setup();
      const row = { id: 42, suspended };
      expect(actionAvailableForRow(type, row)).toBe(true);
      const { onApply, onOpenChange } = editor(type, row);
      await confirm(user);
      expect(onApply).toHaveBeenCalledWith(
        { type, userId: "42", note: "Synthetic operational review" },
        expect.stringMatching(/^[0-9a-f-]{36}$/)
      );
      expect(onOpenChange).toHaveBeenCalledWith(false);
    }
  );

  it.each([
    "membership.approve",
    "membership.role",
    "membership.remove",
  ] as const)(
    "targets userId rather than the membership row id for %s",
    async type => {
      const user = userEvent.setup();
      const { onApply } = editor(
        type,
        {
          id: 99,
          userId: 42,
          circleId: 3,
          role: type === "membership.approve" ? "pending" : "member",
        },
        "memberships"
      );
      await confirm(user);
      expect(onApply.mock.calls[0][0]).toEqual({
        type,
        circleId: "3",
        userId: "42",
        note: "Synthetic operational review",
        ...(type === "membership.role" ? { value: "member" } : {}),
      });
    }
  );

  it.each([null, undefined, "false"])(
    "does not offer suspension when source state is unavailable (%s)",
    suspended => {
      expect(actionAvailableForRow("user.suspend", { id: 42, suspended })).toBe(
        false
      );
      expect(
        actionAvailableForRow("user.unsuspend", { id: 42, suspended })
      ).toBe(false);
    }
  );

  it("rejects a missing directory id instead of falling back to another contract's userId", async () => {
    const user = userEvent.setup();
    const { onApply } = editor("user.suspend", {
      userId: 42,
      suspended: false,
    });
    await user.click(
      screen.getByRole("button", { name: "Review source action" })
    );
    expect(screen.getByRole("alert").textContent).toContain(
      "no valid source ID"
    );
    expect(onApply).not.toHaveBeenCalled();
  });

  it.each(["post.takedown", "post.restore"] as const)(
    "submits the source post id for %s",
    async type => {
      const user = userEvent.setup();
      const { onApply } = editor(
        type,
        { id: 43, takenDown: type === "post.restore" },
        "posts"
      );
      await confirm(user);
      expect(onApply.mock.calls[0][0]).toEqual({
        type,
        id: "43",
        note: "Synthetic operational review",
      });
    }
  );
});

describe("native editor confirmation and retry lifecycle", () => {
  it("pins retries to the unchanged payload and uses a new id when the reason changes", async () => {
    const user = userEvent.setup();
    const { onApply } = editor("user.suspend", { id: 42, suspended: false });
    onApply.mockRejectedValue(new Error("Synthetic network refusal"));
    await confirm(user);
    await screen.findByRole("alert");
    const confirmDialog = screen.getByRole("dialog", { name: /^Confirm / });
    const confirmAgain = () => {
      const apply = within(confirmDialog)
        .getAllByRole("button")
        .find(
          button => !/return to edit|cancel/i.test(button.textContent ?? "")
        );
      if (!apply) throw new Error("Missing source confirmation button");
      return user.click(apply);
    };
    await confirmAgain();
    await waitFor(() => expect(onApply).toHaveBeenCalledTimes(2));
    expect(onApply.mock.calls[1]).toEqual(onApply.mock.calls[0]);
    const reason = within(confirmDialog).getByRole("textbox", {
      name: "Reason for this action",
    });
    await user.clear(reason);
    await user.type(reason, "Changed synthetic review reason");
    await confirmAgain();
    await waitFor(() => expect(onApply).toHaveBeenCalledTimes(3));
    expect(onApply.mock.calls[2][1]).not.toBe(onApply.mock.calls[0][1]);
    expect(onApply.mock.calls[2][0].note).toBe(
      "Changed synthetic review reason"
    );
  });

  it("sends nothing when confirmation is cancelled", async () => {
    const user = userEvent.setup();
    const { onApply } = editor("user.suspend", { id: 42, suspended: false });
    await user.click(
      screen.getByRole("button", { name: "Review source action" })
    );
    const dialog = screen.getByRole("dialog", { name: /^Confirm / });
    await user.type(
      within(dialog).getByRole("textbox"),
      "Do not submit this draft"
    );
    await user.click(
      within(dialog).getByRole("button", { name: "Return to edit" })
    );
    expect(onApply).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog", { name: /^Confirm / })).toBeNull();
  });

  it("discards account-bound editable drafts when another account opens the editor", async () => {
    const user = userEvent.setup();
    const { props, rerender } = editor(
      "profile.correct",
      {
        userId: 42,
        name: "Original",
        handle: "original",
        bio: "Source biography",
      },
      "profiles"
    );
    const name = screen.getByRole("textbox", { name: "Public name" });
    await user.clear(name);
    await user.type(name, "Prior account unsaved draft");
    rerender(
      <NativeActionEditor
        {...props}
        actor={{ ...actor, id: "next-synthetic-operator" }}
        row={{
          userId: 43,
          name: "Next source",
          handle: "next",
          bio: "Next biography",
        }}
      />
    );
    expect(
      (screen.getByRole("textbox", { name: "Public name" }) as HTMLInputElement)
        .value
    ).toBe("Next source");
    expect(
      screen.queryByDisplayValue("Prior account unsaved draft")
    ).toBeNull();
  });

  it("discards row-bound confirmation drafts on account change", async () => {
    const user = userEvent.setup();
    const { props, rerender, onApply } = editor("user.suspend", {
      id: 42,
      suspended: false,
    });
    await user.click(
      screen.getByRole("button", { name: "Review source action" })
    );
    await user.type(
      screen.getByRole("textbox", { name: "Reason for this action" }),
      "Prior account reason draft"
    );
    act(() =>
      rerender(
        <NativeActionEditor
          {...props}
          actor={{ ...actor, id: "next-synthetic-operator" }}
        />
      )
    );
    expect(screen.queryByRole("dialog", { name: /^Confirm / })).toBeNull();
    expect(screen.queryByDisplayValue("Prior account reason draft")).toBeNull();
    expect(onApply).not.toHaveBeenCalled();
  });

  it("does not let a late old-account completion close the new account's confirmation draft", async () => {
    const user = userEvent.setup();
    let resolve!: () => void;
    const pending = new Promise<void>(done => {
      resolve = done;
    });
    const { props, rerender, onApply, onOpenChange } = editor(
      "post.takedown",
      { id: 43, takenDown: false },
      "posts"
    );
    onApply.mockReturnValue(pending);
    await confirm(user);
    expect(onApply).toHaveBeenCalledTimes(1);
    rerender(
      <NativeActionEditor
        {...props}
        actor={{ ...actor, id: "next-synthetic-operator" }}
        row={{ id: 44, takenDown: false }}
      />
    );
    await user.click(
      screen.getByRole("button", { name: "Review source action" })
    );
    await user.type(
      screen.getByRole("textbox", { name: "Reason for this action" }),
      "New account confirmation draft"
    );
    await act(async () => {
      resolve();
      await pending;
    });
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: /^Confirm / })).toBeTruthy();
    expect(
      screen.getByDisplayValue("New account confirmation draft")
    ).toBeTruthy();
    expect(onApply).toHaveBeenCalledTimes(1);
  });
});
